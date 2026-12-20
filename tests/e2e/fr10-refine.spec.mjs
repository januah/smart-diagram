/**
 * Browser verification for FR-10 (AC-04): chat refine with preview/apply/reject.
 *
 *   - the chat tab sends an instruction and produces a PROPOSAL PREVIEW
 *     (not an auto-apply — that was the old behaviour)
 *   - the preview shows a semantic diff summary
 *   - reject discards the proposal and leaves the document untouched
 *   - apply commits it as a new revision (revision count grows)
 *   - selection scoping: selecting nodes shows the scope chip and sends
 *     selectedIds with the refine request
 *
 * Requires a working local model (activeModel set via PATCH /settings).
 * Not part of `npm test`; run with: node tests/e2e/fr10-refine.spec.mjs
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const WEB = process.env.WEB_URL ?? "http://localhost:4173";
const API = process.env.API_URL ?? "http://127.0.0.1:4001";

let failures = 0;
let passes = 0;

function check(name, condition, detail = "") {
  if (condition) {
    passes++;
    console.log(`  PASS  ${name}`);
  } else {
    failures++;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function waitForLayout(page) {
  await page.waitForSelector(".react-flow__viewport", { timeout: 20_000 });
  await page.waitForTimeout(800);
}

async function revisionCount(page, diagramId) {
  const res = await fetch(`${API}/api/v1/diagrams/${diagramId}/revisions`);
  const body = await res.json();
  const list = Array.isArray(body) ? body : body.revisions ?? [];
  return list.length;
}

async function run() {
  console.log(`WEB: ${WEB}\nAPI: ${API}\n`);
  mkdirSync("tests/e2e/screenshots", { recursive: true });

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  // Capture refine request bodies to verify selection scoping.
  const refineRequests = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().includes("/refine")) {
      try {
        refineRequests.push(JSON.parse(req.postData() ?? "{}"));
      } catch {
        refineRequests.push({});
      }
    }
  });

  /* ---------- Setup: open the d-vpc diagram ---------- */
  console.log("Open d-vpc editor");
  await page.goto(`${WEB}/dashboard`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('a[href^="/diagrams/"]', { timeout: 20_000 });
  // Find the d-vpc diagram link. The dashboard lists diagrams; click the one
  // whose project/diagram name matches, falling back to the first architecture.
  const links = page.locator('a[href^="/diagrams/"]');
  const count = await links.count();
  let target = null;
  for (let i = 0; i < count; i++) {
    const href = await links.nth(i).getAttribute("href");
    const text = (await links.nth(i).innerText()).toLowerCase();
    if (text.includes("vpc") || text.includes("aws")) {
      target = href;
      break;
    }
  }
  if (!target) target = await links.first().getAttribute("href");
  check("a diagram link exists to open", Boolean(target), `count=${count}`);
  await page.goto(`${WEB}${target}`, { waitUntil: "domcontentloaded" });
  await waitForLayout(page);
  const editorUrl = page.url();
  const diagramId = editorUrl.split("/diagrams/")[1].split(/[?#]/)[0];
  check("editor loaded a diagram", Boolean(diagramId), editorUrl);

  const revsBefore = await revisionCount(page, diagramId);
  const nodesBefore = await page.locator(".react-flow__node-serviceCard").count();
  console.log(`  diagram ${diagramId}: ${revsBefore} revisions, ${nodesBefore} service nodes`);

  /* ---------- 1. Chat tab sends an instruction, produces a preview ---------- */
  console.log("\nChat refine produces a proposal preview (no auto-apply)");
  // Switch to the Chat tab.
  await page.locator('button:has-text("Chat")').first().click();
  await page.waitForSelector('[aria-label="Refinement instruction"]', { timeout: 10_000 });
  const instructionBox = page.locator('[aria-label="Refinement instruction"]');
  await instructionBox.fill("Rename the database node to 'Primary Ledger'");
  await page.locator('button:has-text("Send instruction")').click();

  // Wait for the job to complete and the preview to appear (model inference
  // can take a while; allow up to 180s).
  let previewAppeared = false;
  try {
    await page.waitForSelector('[data-testid="proposal-preview"]', { timeout: 180_000 });
    previewAppeared = true;
  } catch {
    // Check for an error banner instead.
    const errText = await page.locator(".text-red-700").allInnerTexts().catch(() => []);
    console.error("  preview did not appear; console errors:", errText.join(" | ").slice(0, 300));
  }
  check("proposal preview appears after refine completes", previewAppeared);

  if (previewAppeared) {
    const summary = await page.locator('[data-testid="proposal-preview"] p').first().innerText();
    check("preview shows a semantic diff summary", /node|edge|group|pin|scene|no semantic changes/i.test(summary), summary);
    const diffItems = await page.locator('[data-testid="proposal-diff"] li').count();
    console.log(`  diff entries listed: ${diffItems}`);

    /* ---------- 2. Reject leaves the document untouched ---------- */
    console.log("\nReject restores the original");
    const revsMid = await revisionCount(page, diagramId);
    await page.locator('[data-testid="proposal-reject"]').click();
    await page.waitForTimeout(500);
    const previewGone = (await page.locator('[data-testid="proposal-preview"]').count()) === 0;
    check("reject discards the preview", previewGone);
    const revsAfterReject = await revisionCount(page, diagramId);
    check("reject does not create a revision", revsAfterReject === revsMid, `${revsMid} -> ${revsAfterReject}`);
    const nodesAfterReject = await page.locator(".react-flow__node-serviceCard").count();
    check("reject leaves the canvas unchanged", nodesAfterReject === nodesBefore, `${nodesBefore} -> ${nodesAfterReject}`);

    /* ---------- 3. Apply commits a new revision ---------- */
    console.log("\nApply commits the proposal");
    // Re-run the refine to get a fresh preview (the reject cleared it).
    await instructionBox.fill("Rename the database node to 'Primary Ledger'");
    await page.locator('button:has-text("Send instruction")').click();
    let preview2 = false;
    try {
      await page.waitForSelector('[data-testid="proposal-preview"]', { timeout: 180_000 });
      preview2 = true;
    } catch {
      /* handled below */
    }
    check("second refine produces a preview", preview2);
    if (preview2) {
      const revsBeforeApply = await revisionCount(page, diagramId);
      await page.locator('[data-testid="proposal-apply"]').click();
      await page.waitForTimeout(1500);
      const revsAfterApply = await revisionCount(page, diagramId);
      check("apply creates a new revision", revsAfterApply === revsBeforeApply + 1, `${revsBeforeApply} -> ${revsAfterApply}`);
      const previewCleared = (await page.locator('[data-testid="proposal-preview"]').count()) === 0;
      check("apply clears the preview", previewCleared);
    }
  }

  /* ---------- 4. Selection scoping ---------- */
  console.log("\nSelection scoping");
  // Select a node on the canvas, then check the scope chip appears.
  const serviceNode = page.locator(".react-flow__node-serviceCard").first();
  if ((await serviceNode.count()) > 0) {
    await serviceNode.click();
    await page.waitForTimeout(300);
    // The scope chip renders in the chat tab when selectedIds is non-empty.
    const scopeChip = page.locator('[data-testid="refine-scope"]');
    const scopeVisible = (await scopeChip.count()) > 0;
    check("selection scope chip reflects selected nodes", scopeVisible);
    if (scopeVisible) {
      const chipText = await scopeChip.innerText();
      check("scope chip names the selection", /Scoping to \d+ selected node/i.test(chipText), chipText);
    }
    // Send a THIRD refine while the node is selected and verify the request
    // carries selectedIds (the first two requests predate the selection).
    const refineCountBefore = refineRequests.length;
    await page.locator('[aria-label="Refinement instruction"]').fill("Add a note to the selected node");
    await page.locator('button:has-text("Send instruction")').click();
    // Wait for the request to be captured (the job may still be running).
    let scopedRequest = null;
    for (let i = 0; i < 40; i++) {
      if (refineRequests.length > refineCountBefore) {
        scopedRequest = refineRequests[refineRequests.length - 1];
        break;
      }
      await page.waitForTimeout(250);
    }
    check("a refine request was sent after selection", scopedRequest !== null);
    if (scopedRequest) {
      check("refine request includes selectedIds when nodes are selected",
        Array.isArray(scopedRequest.selectedIds) && scopedRequest.selectedIds.length > 0,
        JSON.stringify(scopedRequest).slice(0, 200));
    }
  } else {
    check("service node present for selection test", false, "no service nodes");
  }

  await page.screenshot({ path: "tests/e2e/screenshots/fr10-refine.png" });

  /* ---------- Console hygiene ---------- */
  const unexpected = consoleErrors.filter(
    (t) => !t.includes("Failed to load resource") && !t.includes("favicon"),
  );
  check("no unexpected console errors", unexpected.length === 0, unexpected.join("\n").slice(0, 400));

  await browser.close();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
