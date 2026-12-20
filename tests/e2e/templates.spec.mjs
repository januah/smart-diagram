/**
 * Browser verification for FR-15 templates + icon library (P1):
 *   - the dashboard template gallery renders the catalog with search + filter
 *   - searching narrows the list; category tabs filter
 *   - "Use template" creates a diagram seeded from the template skeleton
 *   - the created diagram renders on the canvas with its icons
 *   - the inspector icon picker assigns an icon to a node (FR-05)
 *
 * Not part of `npm test` (node environment); run with:
 *   node tests/e2e/templates.spec.mjs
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

  // Accept window.prompt dialogs with the first option (project 1).
  page.on("dialog", async (dialog) => {
    await dialog.accept("1");
  });

  /* ---------- 1. Gallery renders ---------- */
  console.log("Dashboard template gallery");
  await page.goto(`${WEB}/dashboard`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="template-gallery"]', { timeout: 20_000 });
  await page.waitForSelector('[data-testid^="template-card-"]', { timeout: 20_000 });
  const cards = await page.locator('[data-testid^="template-card-"]').count();
  check("gallery renders at least the 7 PRD template families", cards >= 7, `cards=${cards}`);

  /* ---------- 2. Search narrows the list ---------- */
  console.log("\nSearch + category filter");
  const search = page.locator('[data-testid="template-search"]');
  await search.fill("aws");
  await page.waitForTimeout(400);
  const awsCards = await page.locator('[data-testid^="template-card-"]').count();
  check("searching 'aws' narrows the catalog", awsCards >= 1 && awsCards < cards, `aws=${awsCards} of ${cards}`);
  await search.fill("");
  await page.waitForTimeout(400);
  const restored = await page.locator('[data-testid^="template-card-"]').count();
  check("clearing the search restores the catalog", restored >= cards, `restored=${restored}`);

  // Category tab filter: click the "Database" tab.
  const dbTab = page.locator('[data-testid="template-gallery"] button:has-text("Database")');
  await dbTab.click();
  await page.waitForTimeout(400);
  const dbCards = await page.locator('[data-testid^="template-card-"]').count();
  check("category tab filters to database templates", dbCards >= 1 && dbCards < restored, `db=${dbCards}`);
  await page.locator('[data-testid="template-gallery"] button:has-text("All")').click();
  await page.waitForTimeout(400);

  /* ---------- 3. Use template creates a diagram ---------- */
  console.log("\nUse template creates a diagram");
  // Use the generic three-tier template (opens the UX-08 creation dialog).
  await page.locator('[data-testid="template-use-generic-three-tier"]').click();
  await page.waitForSelector('dialog[open] button:has-text("Create")', { timeout: 10_000 });
  await page.locator('dialog[open] button:has-text("Create")').click();
  try {
    await page.waitForURL(/\/diagrams\//, { timeout: 15_000 });
  } catch {
    console.error("  DEBUG console errors:", consoleErrors.slice(-10).join("\n"));
    const galleryText = await page.locator('[data-testid="template-gallery"]').innerText().catch(() => "(gone)");
    console.error("  DEBUG gallery text:", galleryText.slice(0, 400));
    throw new Error("navigation did not happen");
  }
  await waitForLayout(page);
  check("using a template navigates to the new diagram editor", page.url().includes("/diagrams/"), page.url());
  const flowNodes = await page.locator(".react-flow__node").count();
  check("the template skeleton rendered nodes on the canvas", flowNodes >= 5, `nodes=${flowNodes}`);
  // Service cards with icons show the IconGlyph svg.
  const iconSvgs = await page.locator(".react-flow__node svg[data-icon-id]").count();
  check("icon-bearing nodes render their glyph", iconSvgs >= 1, `icons=${iconSvgs}`);

  /* ---------- 4. Inspector icon picker ---------- */
  console.log("\nInspector icon picker (FR-05)");
  // Select a service card node (group frames sit behind their children and
  // would intercept the click).
  const serviceNode = page.locator(".react-flow__node-serviceCard").first();
  await serviceNode.click();
  await page.waitForSelector('[data-testid="open-icon-picker"]', { timeout: 10_000 });
  await page.locator('[data-testid="open-icon-picker"]').click();
  await page.waitForSelector('[data-testid="icon-search"]', { timeout: 10_000 });
  const iconOptions = await page.locator('[data-testid^="icon-option-"]').count();
  check("icon picker opens with the library", iconOptions >= 10, `options=${iconOptions}`);
  // Search within the picker.
  await page.locator('[data-testid="icon-search"]').fill("database");
  await page.waitForTimeout(300);
  const filtered = await page.locator('[data-testid^="icon-option-"]').count();
  check("picker search narrows the icon grid", filtered >= 1 && filtered < iconOptions, `filtered=${filtered}`);
  // Pick the database icon.
  await page.locator('[data-testid="icon-option-data:database"]').click();
  await page.waitForTimeout(400);
  // The inspector should now show the chosen icon id.
  const showsIcon = await page.locator("aside").getByText("data:database").count();
  check("inspector reflects the assigned icon", showsIcon >= 1);

  /* ---------- 5. Persistence: reload keeps the diagram ---------- */
  console.log("\nTemplate diagram persists across reload");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForLayout(page);
  const afterReload = await page.locator(".react-flow__node").count();
  check("diagram survives reload", afterReload >= 5, `nodes=${afterReload}`);
  // Back to dashboard: the new diagram appears in recent lists.
  await page.goto(`${WEB}/dashboard`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="template-gallery"]', { timeout: 20_000 });
  check("dashboard still loads after template flow", (await page.locator('[data-testid^="template-card-"]').count()) >= 7);

  await page.screenshot({ path: "tests/e2e/screenshots/fr15-templates.png" });

  /* ---------- Console hygiene ---------- */
  const unexpected = consoleErrors.filter((t) => !t.includes("Failed to load resource"));
  check("no unexpected console errors", unexpected.length === 0, unexpected.join("\n"));

  await browser.close();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
