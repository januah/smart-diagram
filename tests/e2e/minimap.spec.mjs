/**
 * Browser verification for FR-04 minimap (P0 residual gap):
 *   - the editor canvas renders a React Flow MiniMap by default
 *   - the toolbar toggle hides/shows it
 *   - the minimap reflects the document (node rects present)
 *   - present mode does not render the minimap (clean fullscreen)
 *
 * Not part of `npm test`; run with: node tests/e2e/minimap.spec.mjs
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
  await page.waitForTimeout(800);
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

  /* ---------- 1. Open a diagram; minimap present ---------- */
  console.log("Editor canvas renders a minimap");
  await page.goto(`${WEB}/dashboard`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('a[href^="/diagrams/"]', { timeout: 20_000 });
  const first = page.locator('a[href^="/diagrams/"]').first();
  await first.click();
  await waitForLayout(page);
  check("minimap renders by default", (await page.locator(".react-flow__minimap").count()) === 1);
  const minimapRects = await page.locator(".react-flow__minimap-node").count();
  check("minimap shows node rectangles", minimapRects > 0, `rects=${minimapRects}`);

  /* ---------- 2. Toolbar toggle hides/shows ---------- */
  console.log("\nToolbar toggle hides/shows the minimap");
  const toggle = page.locator('button[title="Hide minimap"]');
  check("minimap toggle button present", (await toggle.count()) === 1);
  await toggle.click();
  await page.waitForTimeout(300);
  check("minimap hidden after toggle", (await page.locator(".react-flow__minimap").count()) === 0);
  await page.locator('button[title="Show minimap"]').click();
  await page.waitForTimeout(300);
  check("minimap restored after second toggle", (await page.locator(".react-flow__minimap").count()) === 1);

  /* ---------- 3. Present mode has no minimap ---------- */
  // The fullscreen overlay sits above the still-mounted editor canvas, so the
  // check must be scoped to the overlay itself, not the whole DOM.
  console.log("\nPresent mode renders no minimap");
  await page.locator('button:has-text("Present")').first().click();
  await page.waitForTimeout(1000);
  const presentOverlay = page.locator("div.fixed.inset-0.z-50");
  const minimapInPresent = await presentOverlay.locator(".react-flow__minimap").count();
  check("present mode hides the minimap", minimapInPresent === 0, `count=${minimapInPresent}`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  check("minimap returns after exiting present mode", (await page.locator(".react-flow__minimap").count()) === 1);

  await page.screenshot({ path: "tests/e2e/screenshots/minimap.png" });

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
