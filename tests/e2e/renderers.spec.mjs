/**
 * Browser verification for the FR-11 type-specific renderers (AC-06).
 *
 * Runs the full live path: seeded Postgres -> API -> Vite dev server ->
 * Chromium. For each diagram type (erd, sequence, bpmn + a generic fallback)
 * it opens the editor, waits for the ELK layout, and asserts the DOM produced
 * by the new node components (entity tables with PK/FK rows, BPMN event
 * circles / gateway diamonds, service-card fallback, sequence edges).
 *
 * Not part of `npm test` (node environment); run with:
 *   node tests/e2e/renderers.spec.mjs
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const API = process.env.API_URL ?? "http://127.0.0.1:4001";
// Vite binds ::1 (IPv6 localhost) by default on this machine; 127.0.0.1 refuses.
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

/** Wait until the ELK worker has produced positions for every node. */
async function waitForLayout(page, expectedNodeCount) {
  await page.waitForFunction(
    (count) => {
      const nodes = document.querySelectorAll(".react-flow__node");
      // React Flow renders group frames too; leaf nodes carry data-* type attrs
      // or the default service card. Just wait for the expected leaf count.
      return nodes.length >= count;
    },
    expectedNodeCount,
    { timeout: 20_000 },
  );
}

async function openDiagram(page, diagramId) {
  await page.goto(`${WEB}/diagrams/${diagramId}`, { waitUntil: "domcontentloaded" });
  // The store fetches documents from the API after mount; wait for the canvas.
  await page.waitForSelector(".react-flow__viewport", { timeout: 20_000 });
  await page.waitForTimeout(500); // let the ELK worker settle
}

async function run() {
  console.log(`API: ${API}\nWEB: ${WEB}\n`);
  mkdirSync("tests/e2e/screenshots", { recursive: true });

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  /* ---------------- ERD ---------------- */
  console.log("ERD (d-wh-erd)");
  await openDiagram(page, "d-wh-erd");
  await waitForLayout(page, 5);

  const erd = await page.evaluate(() => {
    const entities = [...document.querySelectorAll('[data-type="erd-entity"]')];
    // Query by the stable part hook, not by child index: leaf nodes also render
    // React Flow connection handles as their first children.
    const headers = entities.map((el) => el.querySelector('[data-part="erd-header"]')?.textContent ?? "");
    const body = document.body.textContent ?? "";
    return {
      entityCount: entities.length,
      headers,
      hasPkId: body.includes("PK id"),
      hasFkCustomerId: body.includes("FK customer_id"),
      hasFkProductId: body.includes("FK product_id"),
      hasCardinality: body.includes("1:N"),
    };
  });
  check("5 entity tables rendered", erd.entityCount === 5, `got ${erd.entityCount}`);
  check("headers carry PK field markers", erd.headers.some((h) => h.includes("PK id")), erd.headers.join(" | "));
  check("body shows PK id", erd.hasPkId);
  check("body shows FK customer_id", erd.hasFkCustomerId);
  check("body shows FK product_id", erd.hasFkProductId);
  check("edge cardinality labels present", erd.hasCardinality);
  await page.screenshot({ path: "tests/e2e/screenshots/erd.png" });

  /* ---------------- BPMN ---------------- */
  console.log("BPMN (d-approval-bpmn)");
  await openDiagram(page, "d-approval-bpmn");
  await waitForLayout(page, 6);

  const bpmn = await page.evaluate(() => {
    const events = [...document.querySelectorAll('[data-type="bpmn-event"]')];
    const gateways = [...document.querySelectorAll('[data-type="bpmn-gateway"]')];
    const body = document.body.textContent ?? "";
    // BpmnEventNode renders its circle on the node element itself.
    const eventBg = events.map((el) => getComputedStyle(el).borderRadius);
    return {
      eventCount: events.length,
      gatewayCount: gateways.length,
      eventCircular: eventBg.every((r) => r === "50%" || r.includes("%")),
      hasXorMark: body.includes("✕"),
      hasLane: body.includes("Support"),
      hasStart: body.includes("Refund requested"),
      hasEnd: body.includes("Refund issued"),
    };
  });
  check("2 event circles rendered", bpmn.eventCount === 2, `got ${bpmn.eventCount}`);
  check("1 gateway diamond rendered", bpmn.gatewayCount === 1, `got ${bpmn.gatewayCount}`);
  check("events are circular", bpmn.eventCircular);
  check("xor gateway marker ✕ present", bpmn.hasXorMark);
  check("lane label present", bpmn.hasLane);
  check("start/end event labels present", bpmn.hasStart && bpmn.hasEnd);
  await page.screenshot({ path: "tests/e2e/screenshots/bpmn.png" });

  /* ---------------- Sequence (dedicated lifeline renderer) ---------------- */
  console.log("Sequence (d-checkout-seq)");
  await openDiagram(page, "d-checkout-seq");
  await waitForLayout(page, 4);
  await page.waitForFunction(
    () => document.querySelectorAll(".react-flow__edge").length >= 5,
    null,
    { timeout: 10_000 },
  );
  await page.waitForTimeout(200);

  const seq = await page.evaluate(() => {
    const body = document.body.textContent ?? "";
    const nodes = [...document.querySelectorAll(".react-flow__node")];
    const edgeEls = [...document.querySelectorAll(".react-flow__edge")];
    // Sequence participants are leaf nodes (no group frames in this fixture).
    return {
      participantCount: nodes.length,
      renderedEdgeCount: edgeEls.length,
      hasClient: body.includes("Client"),
      hasPaymentGateway: body.includes("Payment Gateway"),
      hasMessageLabels: edgeEls.some((el) => (el.textContent ?? "").includes("1. POST /checkout")) &&
        edgeEls.some((el) => (el.textContent ?? "").includes("5. 201 order created")),
    };
  });
  check("4 participants rendered", seq.participantCount === 4, `got ${seq.participantCount}`);
  check("5 message arrows rendered", seq.renderedEdgeCount === 5, `got ${seq.renderedEdgeCount}`);
  check("participant labels present", seq.hasClient && seq.hasPaymentGateway);
  check("message labels present (first and last)", seq.hasMessageLabels);
  await page.screenshot({ path: "tests/e2e/screenshots/sequence.png" });

  /* ---------------- Generic fallback (architecture) ---------------- */
  console.log("Architecture (d-vpc, generic fallback)");
  await openDiagram(page, "d-vpc");
  await waitForLayout(page, 4);

  const arch = await page.evaluate(() => {
    const body = document.body.textContent ?? "";
    return {
      nodeCount: document.querySelectorAll(".react-flow__node").length,
      hasPaymentsApi: body.includes("Payments API"),
    };
  });
  check("4 nodes rendered", arch.nodeCount >= 4, `got ${arch.nodeCount}`);
  check("Payments API label present", arch.hasPaymentsApi);
  await page.screenshot({ path: "tests/e2e/screenshots/architecture.png" });

  /* ---------------- Console hygiene ---------------- */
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