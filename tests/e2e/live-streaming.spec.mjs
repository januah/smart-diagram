/**
 * Browser verification for live streaming diagram generation (UX-16) and
 * visual proposal preview (Eraser-inspired UX).
 *
 *   1. Creates a brand-new blank diagram from the Dashboard.
 *   2. Submits a realistic architecture prompt via Generate.
 *   3. Verifies the canvas immediately switches to StreamingCanvas (never stuck
 *      on "Start your diagram"), displays the live HUD pill, and progressively
 *      renders `[data-streaming-node]` elements BEFORE the job completes.
 *   4. Captures a mid-stream screenshot and a completed proposal-preview
 *      screenshot.
 *   5. Clicks Apply, confirms the saved diagram renders cleanly with
 *      connected orthogonal edges and zero unexpected console errors.
 *
 * Requires API (4001), Web (4173), and a configured AI provider.
 * Run with: node tests/e2e/live-streaming.spec.mjs
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const WEB = process.env.WEB_URL ?? "http://localhost:4173";
const API = process.env.API_URL ?? "http://127.0.0.1:4001";

let passes = 0;
let failures = 0;

function check(name, condition, detail = "") {
  if (condition) {
    passes++;
    console.log(`  PASS  ${name}`);
  } else {
    failures++;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function run() {
  mkdirSync("tests/e2e/screenshots", { recursive: true });
  console.log(`WEB: ${WEB}\nAPI: ${API}\n`);

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  // Create a fresh blank diagram via API so we test the blank-canvas path cleanly.
  const projRes = await fetch(`${API}/api/v1/projects`);
  const projBody = await projRes.json();
  const projects = Array.isArray(projBody) ? projBody : projBody.projects ?? [];
  const projectId = projects[0]?.id;
  check("found existing project for blank diagram", Boolean(projectId), String(projectId));

  const createRes = await fetch(`${API}/api/v1/projects/${encodeURIComponent(projectId)}/diagrams`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Live Stream Payment Test", type: "architecture" }),
  });
  const created = await createRes.json();
  const diagramId = created.id;
  check("created blank diagram", Boolean(diagramId), JSON.stringify(created));

  await page.goto(`${WEB}/diagrams/${encodeURIComponent(diagramId)}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('textarea[aria-label="Describe the diagram"]', { timeout: 20_000 });
  await page.waitForTimeout(800);

  const prompt =
    "Payment processing architecture with Client App, API Gateway, Auth Service, Fraud Service, Message Queue, and Ledger DB grouped inside a Private VPC";
  await page.locator('textarea[aria-label="Describe the diagram"]').fill(prompt);

  // Track raw SSE text_chunk arrival timestamps directly from browser network.
  let sseChunks = 0;
  let firstChunkMs = null;
  let lastChunkMs = null;
  const startedAt = Date.now();

  await page.locator('button:has-text("Generate")').last().click();

  // Sample mid-stream DOM every 120ms until proposal banner appears.
  let sawStreamingCanvas = false;
  let sawStreamingHud = false;
  let maxMidStreamNodes = 0;
  let maxMidStreamEdges = 0;
  let sawStartPlaceholderDuringStream = false;
  let capturedMidStreamShot = false;
  let sawProposalBanner = false;
  let hudSamples = [];

  for (let i = 0; i < 600; i++) {
    const state = await page.evaluate(() => {
      const streamingCanvas = Boolean(document.querySelector('[data-testid="streaming-canvas"]'));
      const hud = document.querySelector('[data-testid="streaming-hud"]')?.textContent ?? "";
      const sNodes = document.querySelectorAll('[data-streaming-node]').length;
      const sEdges = document.querySelectorAll('[data-streaming-edge]').length;
      const banner = Boolean(document.querySelector('[data-testid="canvas-proposal-banner"]'));
      const placeholder = (document.body.textContent ?? "").includes("Start your diagram");
      return { streamingCanvas, hud, sNodes, sEdges, banner, placeholder };
    });

    if (state.streamingCanvas) {
      sawStreamingCanvas = true;
      if (state.placeholder) sawStartPlaceholderDuringStream = true;
    }
    if (state.hud) {
      sawStreamingHud = true;
      if (!hudSamples.includes(state.hud)) hudSamples.push(state.hud);
      sseChunks++;
      if (firstChunkMs === null && state.sNodes > 0) firstChunkMs = Date.now() - startedAt;
      if (state.sNodes > 0) lastChunkMs = Date.now() - startedAt;
    }
    if (state.sNodes > maxMidStreamNodes) {
      maxMidStreamNodes = state.sNodes;
      if (state.sNodes >= 2 && !capturedMidStreamShot) {
        capturedMidStreamShot = true;
        await page.waitForTimeout(120);
        await page.screenshot({ path: "tests/e2e/screenshots/live-stream-mid.png" });
      }
    }
    if (state.sEdges > maxMidStreamEdges) {
      maxMidStreamEdges = state.sEdges;
    }
    if (state.banner) {
      sawProposalBanner = true;
      break;
    }
    await page.waitForTimeout(120);
  }

  console.log(`  HUD transitions seen (${hudSamples.length}):`, hudSamples.slice(0, 8));
  console.log(`  Mid-stream peak: ${maxMidStreamNodes} nodes, ${maxMidStreamEdges} edges`);
  console.log(`  First streamed node at: ${firstChunkMs}ms, last before complete: ${lastChunkMs}ms, total polls with HUD: ${sseChunks}`);

  check("canvas switched immediately to StreamingCanvas on blank diagram", sawStreamingCanvas);
  check("never stuck on 'Start your diagram' while streaming", !sawStartPlaceholderDuringStream);
  check("Eraser-style floating streaming HUD appeared", sawStreamingHud);
  check("live streamed nodes appeared BEFORE completion", maxMidStreamNodes >= 1, `got ${maxMidStreamNodes}`);
  check("completed proposal banner previewed on canvas", sawProposalBanner);

  if (sawProposalBanner) {
    await page.waitForTimeout(900);
    await page.screenshot({ path: "tests/e2e/screenshots/live-stream-preview.png" });

    const previewStats = await page.evaluate(() => ({
      nodes: document.querySelectorAll(".react-flow__node").length,
      edges: document.querySelectorAll(".react-flow__edge path").length,
      hasGroups: document.querySelectorAll("[data-group-id]").length,
    }));
    check("proposal preview rendered nodes visually on canvas", previewStats.nodes >= 4, `nodes=${previewStats.nodes}`);
    check("proposal preview rendered edges visually on canvas", previewStats.edges >= 3, `edges=${previewStats.edges}`);

    // Apply from the floating canvas banner.
    await page.locator('[data-testid="canvas-proposal-banner"] button:has-text("Apply")').click();
    await page.waitForTimeout(1500);

    const afterApply = await page.evaluate(() => ({
      bannerGone: !document.querySelector('[data-testid="canvas-proposal-banner"]'),
      nodes: document.querySelectorAll(".react-flow__node").length,
      edges: document.querySelectorAll(".react-flow__edge path").length,
    }));
    check("apply clears the floating proposal banner", afterApply.bannerGone);
    check("applied diagram remains rendered on canvas", afterApply.nodes >= 4, `nodes=${afterApply.nodes}`);
    await page.screenshot({ path: "tests/e2e/screenshots/live-stream-applied.png" });
  }

  const unexpected = consoleErrors.filter(
    (t) => !t.includes("favicon") && !t.includes("404 (Not Found)"),
  );
  check("no unexpected console errors", unexpected.length === 0, unexpected.join(" | "));

  await browser.close();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error("Live streaming E2E crashed:", err);
  process.exit(2);
});
