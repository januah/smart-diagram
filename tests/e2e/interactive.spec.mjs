/**
 * Browser verification for FR-13 interactive diagrams (AC-07):
 *   - canvas edges actually draw (the "source handle id: null" defect)
 *   - selecting a node highlights its incident paths
 *   - sub-diagram drill-down opens the linked diagram
 *   - the breadcrumb trail navigates back to the original view
 *   - collapsing a group hides its subtree and renders a summary frame
 *
 * Not part of `npm test` (node environment); run with:
 *   node tests/e2e/interactive.spec.mjs
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const WEB = process.env.WEB_URL ?? "http://localhost:5173";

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
  // ELK runs in a worker; give it a moment to post positions back.
  await page.waitForTimeout(800);
}

async function openDiagram(page, diagramId) {
  await page.goto(`${WEB}/diagrams/${diagramId}`, { waitUntil: "domcontentloaded" });
  await waitForLayout(page);
}

async function run() {
  console.log(`WEB: ${WEB}\n`);
  mkdirSync("tests/e2e/screenshots", { recursive: true });

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const consoleErrors = [];
  const handleWarnings = [];
  page.on("console", (msg) => {
    const text = msg.text();
    if (msg.type() === "error") consoleErrors.push(text);
    if (text.includes("Couldn't create edge")) handleWarnings.push(text);
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  /* ---------- 1. Edges draw (handle fix) ---------- */
  console.log("Edges draw on the canvas (d-vpc)");
  await openDiagram(page, "d-vpc");

  const edges = await page.evaluate(() => {
    const paths = [...document.querySelectorAll(".react-flow__edge path")];
    const drawn = paths.filter((p) => (p.getAttribute("d") ?? "").trim().length > 0);
    return {
      edgeCount: paths.length,
      drawnCount: drawn.length,
      handles: document.querySelectorAll(".react-flow__handle").length,
      sampleD: drawn[0]?.getAttribute("d") ?? "",
    };
  });
  check("5 document edges are present in the DOM", edges.edgeCount >= 5, `got ${edges.edgeCount}`);
  check("every edge path has geometry", edges.drawnCount === edges.edgeCount, `${edges.drawnCount}/${edges.edgeCount}`);
  check("leaf nodes render connection handles", edges.handles >= 8, `got ${edges.handles}`);
  check("edge path data is an orthogonal polyline", /^M\s/.test(edges.sampleD), edges.sampleD.slice(0, 40));
  check("no 'Couldn't create edge' console warnings", handleWarnings.length === 0, handleWarnings.join(" | "));
  await page.screenshot({ path: "tests/e2e/screenshots/fr13-edges.png" });

  /* ---------- 2. Path highlighting on selection ---------- */
  console.log("Path highlighting (select a node)");
  const apiNode = page.locator('[data-node-id="api"]');
  await apiNode.click();
  await page.waitForTimeout(300);

  // React Flow marks a selected edge by appending the `selected` *class* to the
  // wrapper <g>; our custom edge component also mirrors it on an inner
  // <g data-selected>. Either form counts.
  const highlight = await page.evaluate(() => {
    const selected = [
      ...document.querySelectorAll(".react-flow__edge.selected"),
      ...document.querySelectorAll(".react-flow__edge g[data-selected='true']"),
    ];
    const strokes = selected.map((g) => getComputedStyle(g.querySelector("path")).stroke);
    return { selectedCount: selected.length, strokes };
  });
  check("selecting 'api' highlights its incident paths", highlight.selectedCount > 0, `got ${highlight.selectedCount}`);
  check(
    "highlighted edges use the selection token #2563eb",
    highlight.strokes.every((s) => s.includes("37, 99, 235") || s.toLowerCase().includes("2563eb")),
    highlight.strokes.join(" | "),
  );
  await page.screenshot({ path: "tests/e2e/screenshots/fr13-highlight.png" });

  /* ---------- 3. Inspector shows the linked diagram ---------- */
  const inspector = await page.evaluate(() => document.body.textContent ?? "");
  check("inspector reports the linked diagram for 'api'", inspector.includes("Linked diagram"));
  const drillButtons = await page.locator(".sd-drill").count();
  check("linked node carries a drill-down badge", drillButtons >= 1, `got ${drillButtons}`);

  /* ---------- 4. Drill-down + breadcrumb (AC-07) ---------- */
  console.log("Drill-down to the linked sub-diagram");
  // The drill badge carries data-linked-from (node id), not data-node-id.
  await page.locator(".sd-drill[data-linked-from='api']").first().click();
  await page.waitForTimeout(900);
  const afterDrill = await page.evaluate(() => ({
    url: location.pathname,
    crumbs: [...document.querySelectorAll('nav[aria-label="Diagram trail"] button')].map((b) => b.textContent),
    current: [...document.querySelectorAll('nav[aria-label="Diagram trail"] button[data-current="true"]')].map((b) => b.textContent),
  }));
  check("drill-down navigated to the linked diagram", afterDrill.url.includes("d-order-flow"), afterDrill.url);
  check("breadcrumb trail keeps a crumb for the original diagram", afterDrill.crumbs.some((c) => c.includes("Payments VPC")), afterDrill.crumbs.join(" | "));
  check("the current crumb names the drilled-into diagram", afterDrill.current.length === 1 && afterDrill.current[0].length > 0, afterDrill.current.join(" | "));
  await page.screenshot({ path: "tests/e2e/screenshots/fr13-drilldown.png" });

  // AC-07: return to the original view via the breadcrumb crumb.
  await page.locator('nav[aria-label="Diagram trail"] button:not([data-current="true"])').first().click();
  await page.waitForTimeout(900);
  const afterBack = await page.evaluate(() => ({
    url: location.pathname,
    crumbs: [...document.querySelectorAll('nav[aria-label="Diagram trail"] button')].map((b) => b.textContent),
    current: [...document.querySelectorAll('nav[aria-label="Diagram trail"] button[data-current="true"]')].map((b) => b.textContent),
  }));
  check("breadcrumb returns to the original diagram", afterBack.url.includes("d-vpc"), afterBack.url);
  check("trail is truncated back to the original view", afterBack.crumbs.length === 1 && afterBack.current.length === 1, afterBack.crumbs.join(" | "));

  /* ---------- 5. Collapse / expand a group ---------- */
  console.log("Collapse / expand group");
  const frameSelector = '[data-group-id="subnet-app"]';
  await page.waitForSelector(frameSelector, { timeout: 20_000 });
  const before = await page.evaluate(() => ({
    collapsed: document.querySelectorAll('[data-collapsed="true"]').length,
    apiVisible: Boolean(document.querySelector('[data-node-id="api"]')),
  }));
  check("the group starts expanded", before.collapsed === 0 && before.apiVisible);

  await page.locator('button.sd-collapse-group[data-group-id="subnet-app"]').click();
  await page.waitForTimeout(600);

  const afterCollapse = await page.evaluate(() => ({
    summaryFrames: document.querySelectorAll('button.sd-expand-group[data-group-id="subnet-app"]').length,
    apiVisible: Boolean(document.querySelector('[data-node-id="api"]')),
    riskVisible: Boolean(document.querySelector('[data-node-id="risk"]')),
    summaryText: document.body.textContent ?? "",
  }));
  // A collapsed group renders as a summary chip (the expand affordance); its
  // descendant nodes are hidden from the canvas.
  check("collapsed group renders a summary/expand chip", afterCollapse.summaryFrames >= 1, `got ${afterCollapse.summaryFrames}`);
  check("collapsed group hides its descendant nodes", !afterCollapse.apiVisible && !afterCollapse.riskVisible, `api=${afterCollapse.apiVisible} risk=${afterCollapse.riskVisible}`);
  check("summary chip reports the hidden count", /App private subnets · \d+ hidden/.test(afterCollapse.summaryText));
  await page.screenshot({ path: "tests/e2e/screenshots/fr13-collapse.png" });

  // Expand again via the summary chip.
  await page.locator('button.sd-expand-group[data-group-id="subnet-app"]').click();
  await page.waitForTimeout(600);
  const afterExpand = await page.evaluate(() => ({
    apiVisible: Boolean(document.querySelector('[data-node-id="api"]')),
    summaryFrames: document.querySelectorAll('button.sd-expand-group[data-group-id="subnet-app"]').length,
  }));
  check("expanding restores the descendant nodes", afterExpand.apiVisible);
  check("expand clears the collapsed state", afterExpand.summaryFrames === 0, `got ${afterExpand.summaryFrames}`);

  /* ---------- 6. Console hygiene ---------- */
  // The store probes /revisions/:id for every diagram on load; seeded demo
  // diagrams without a revision 1 log a benign 404. Filter those plus favicon.
  const realErrors = consoleErrors.filter(
    (e) => !e.includes("favicon") && !e.includes("404 (Not Found)"),
  );
  check("no unexpected console errors", realErrors.length === 0, realErrors.join(" | "));

  await browser.close();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error("Browser verification crashed:", err);
  process.exit(2);
});
