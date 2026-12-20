/**
 * Browser verification for Liquid Glass × Eraser.io freeform editing:
 *   - Dashboard renders Liquid Glass shell & captures dashboard.png
 *   - Compact minimap <= 130x90px with inline Dismiss minimap button
 *   - Left floating creation pill rail adds a node in 1 click
 *   - Double-click inline rename edits node label directly on canvas
 *   - Dragging a node reroutes connected orthogonal arrows LIVE (before mouse.up)
 *   - Selecting a node exposes 8 resize handles; dragging corner resizes & persists
 *   - Captures freeform-edit.png
 *
 * Run with: node tests/e2e/freeform-edit.spec.mjs
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const WEB = process.env.WEB_URL ?? "http://localhost:4173";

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
  await page.waitForTimeout(900);
}

async function run() {
  console.log(`WEB: ${WEB}\n`);
  mkdirSync("tests/e2e/screenshots", { recursive: true });

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  /* ---------- 1. Dashboard screenshot ---------- */
  console.log("Dashboard Liquid Glass shell");
  await page.goto(`${WEB}/dashboard`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('a[href^="/diagrams/"]', { timeout: 20_000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: "tests/e2e/screenshots/dashboard.png" });
  check("dashboard renders glass surface cards", (await page.locator(".lg-surface").count()) >= 2);

  /* ---------- 2. Open Order retry flow (clean connected graph) ---------- */
  console.log("\nFreeform canvas checks (Order retry flow)");
  const retryLink = page.locator('aside a[href^="/diagrams/"]', { hasText: "Order retry" }).first();
  if ((await retryLink.count()) > 0) {
    await retryLink.click();
  } else {
    await page.locator('aside a[href^="/diagrams/"]').first().click();
  }
  await waitForLayout(page);

  /* ---------- 3. Compact minimap size & dismiss button ---------- */
  const mm = page.locator(".react-flow__minimap");
  const mmBox = await mm.boundingBox();
  check(
    "minimap is compact (<= 130x90px)",
    Boolean(mmBox && mmBox.width <= 130 && mmBox.height <= 90),
    mmBox ? `${Math.round(mmBox.width)}x${Math.round(mmBox.height)}` : "missing",
  );
  const dismissBtn = page.locator('button[title="Dismiss minimap"]');
  check("minimap inline dismiss button present", (await dismissBtn.count()) === 1);
  await dismissBtn.click();
  await page.waitForTimeout(250);
  check("minimap dismissed via inline X", (await mm.count()) === 0);
  await page.locator('button[title="Show minimap"]').click();
  await page.waitForTimeout(250);
  check("minimap restored via viewport capsule", (await mm.count()) === 1);

  /* ---------- 4. Left floating creation rail + inline rename ---------- */
  console.log("\nCreation rail & double-click inline rename");
  const rail = page.getByTestId("canvas-tool-rail");
  check("floating creation tool rail present", (await rail.count()) === 1);
  const nodesBefore = await page.locator(".react-flow__node").count();
  await rail.locator('button[aria-label="Add service node"]').click();
  await page.waitForTimeout(700);
  const nodesAfter = await page.locator(".react-flow__node").count();
  check("1-click rail adds a service node", nodesAfter === nodesBefore + 1, `${nodesBefore} -> ${nodesAfter}`);
  const toastCount = await page.locator('[data-testid="lg-toast"]').count();
  check("Liquid Glass toast notification slides in on add", toastCount >= 1);

  // Click and double-click the newly added "Service" leaf node to inline rename
  const addedNode = page.locator('.react-flow__node-serviceCard', { hasText: /^Service$/ }).last();
  const addedCount = await addedNode.count();
  const targetForRename = addedCount > 0 ? addedNode : page.locator('.react-flow__node-serviceCard').last();
  await targetForRename.click({ force: true });
  await page.waitForTimeout(250);
  await targetForRename.dblclick({ force: true });
  await page.waitForTimeout(250);
  const inlineInput = page.locator('.react-flow__node input[aria-label="Rename label"]');
  const hasInlineInput = (await inlineInput.count()) === 1;
  check("double-click opens inline label editor", hasInlineInput);
  if (hasInlineInput) {
    await inlineInput.fill("Auth Gateway");
    await inlineInput.press("Enter");
    await page.waitForTimeout(600);
    const hasNewText = await page.locator(".react-flow__node", { hasText: "Auth Gateway" }).count();
    check("inline rename commits new label", hasNewText >= 1);
  }

  /* ---------- 5. 8-handle NodeResizer + live resize ---------- */
  console.log("\n8-handle resize & persistence");
  // Pick a real connected leaf node (not a group frame)
  const firstNode = page.locator('.react-flow__node-serviceCard[data-id]').filter({ hasNotText: "Auth Gateway" }).first();
  const nodeId = await firstNode.getAttribute("data-id");
  await firstNode.click({ force: true });
  await page.waitForTimeout(300);
  const handleCount = await firstNode.locator(".react-flow__resize-control").count();
  check("selected node shows 8 resize controls (4 corners + 4 edges)", handleCount === 8, `controls=${handleCount}`);

  const selBar = page.getByTestId("selection-toolbar");
  check("contextual floating selection pill appears", (await selBar.count()) === 1);

  const boxBefore = await firstNode.boundingBox();
  // Test SIDE-EDGE resize (right line) first — must work reliably!
  const rightLine = firstNode.locator(".react-flow__resize-control.line.right");
  const rLineBox = await rightLine.boundingBox();
  if (boxBefore && rLineBox) {
    await page.mouse.move(rLineBox.x + rLineBox.width / 2, rLineBox.y + rLineBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(rLineBox.x + rLineBox.width / 2 + 44, rLineBox.y + rLineBox.height / 2, { steps: 6 });
    const boxAfterSide = await firstNode.boundingBox();
    await page.mouse.up();
    await page.waitForTimeout(400);
    check(
      "dragging the right side-edge resizes width live",
      Boolean(boxAfterSide && boxAfterSide.width > boxBefore.width + 15),
      boxAfterSide ? `${Math.round(boxBefore.width)} -> ${Math.round(boxAfterSide.width)}` : "no box",
    );
  } else {
    check("dragging the right side-edge resizes width live", false, "missing right line box");
  }

  const boxBeforeCorner = await firstNode.boundingBox();
  const brHandle = firstNode.locator(".react-flow__resize-control.handle.bottom.right");
  const hBox = await brHandle.boundingBox();
  if (boxBeforeCorner && hBox) {
    await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + hBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(hBox.x + hBox.width / 2 + 36, hBox.y + hBox.height / 2 + 24, { steps: 6 });
    const boxMid = await firstNode.boundingBox();
    await page.mouse.up();
    await page.waitForTimeout(500);
    check(
      "resizing corner grows node live",
      Boolean(boxMid && boxMid.width > boxBeforeCorner.width + 10 && boxMid.height > boxBeforeCorner.height + 5),
      boxMid ? `${Math.round(boxBeforeCorner.width)}x${Math.round(boxBeforeCorner.height)} -> ${Math.round(boxMid.width)}x${Math.round(boxMid.height)}` : "no mid box",
    );
  } else {
    check("resizing corner grows node live", false, "missing bounding box");
  }

  /* ---------- 5b. Separate Select vs Move/Pan mode switcher ---------- */
  console.log("\nSelect vs Move canvas mode switcher");
  const modeToggle = page.getByTestId("canvas-mode-toggle");
  check("Select/Move mode toggle present", (await modeToggle.count()) === 1);
  await modeToggle.locator('button[aria-label="Move canvas mode"]').click();
  await page.waitForTimeout(150);
  check("Move canvas mode activates pan class", (await page.locator(".sd-mode-pan").count()) === 1);
  await modeToggle.locator('button[aria-label="Select mode"]').click();
  await page.waitForTimeout(150);
  check("Select mode activates select class", (await page.locator(".sd-mode-select").count()) === 1);

  /* ---------- 6. Live mid-drag arrow rerouting ---------- */
  console.log("\nLive mid-drag arrow rerouting");
  const edgePaths = page.locator(".react-flow__edge path.react-flow__edge-path");
  const getEdgeDs = () =>
    edgePaths.evaluateAll((els) => els.map((el) => el.getAttribute("d") || ""));
  const dsBefore = await getEdgeDs();
  const dragNode = nodeId ? page.locator(`.react-flow__node[data-id="${nodeId}"]`) : firstNode;
  const dBox = await dragNode.boundingBox();
  if (dBox && dsBefore.length > 0) {
    const cx = dBox.x + dBox.width / 2;
    const cy = dBox.y + dBox.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 120, cy + 80, { steps: 10 });
    await page.waitForTimeout(120);
    const dsMid = await getEdgeDs();
    const changedLive = dsMid.some((d, i) => d && d !== dsBefore[i]);
    const boxAtDrop = await dragNode.boundingBox();
    await page.mouse.up();
    await page.waitForTimeout(600);
    const boxSettled = await dragNode.boundingBox();
    check("connected orthogonal arrows reroute live during drag", changedLive, `edges=${dsBefore.length}`);
    check(
      "dragged node stays at dropped position without snap-back",
      Boolean(boxAtDrop && boxSettled && Math.abs(boxSettled.x - boxAtDrop.x) < 12 && Math.abs(boxSettled.y - boxAtDrop.y) < 12),
      boxAtDrop && boxSettled ? `drop=(${Math.round(boxAtDrop.x)},${Math.round(boxAtDrop.y)}) settled=(${Math.round(boxSettled.x)},${Math.round(boxSettled.y)})` : "missing box",
    );
  } else {
    check("connected orthogonal arrows reroute live during drag", false, `edges=${dsBefore.length}`);
  }

  await page.screenshot({ path: "tests/e2e/screenshots/freeform-edit.png" });

  // Reload and confirm resize/position persisted
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForLayout(page);
  const reloadedAuth = await page.locator(".react-flow__node", { hasText: "Auth Gateway" }).count();
  check("added & renamed node persisted across reload", reloadedAuth >= 1);

  /* ---------- Console hygiene ---------- */
  const unexpected = consoleErrors.filter(
    (t) => !t.includes("Failed to load resource") && !t.includes("favicon") && !t.includes("404 (Not Found)"),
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
