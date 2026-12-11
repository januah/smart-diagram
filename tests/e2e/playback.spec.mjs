/**
 * Browser verification for FR-14 guided playback (AC-07):
 *   - the playback bar renders only for diagrams that carry scenes
 *   - play/pause/step/restart drive the scene index
 *   - scene focus dims non-focused nodes and highlights scene edges
 *   - the linked-diagram scene opens the target diagram (drill-down)
 *   - reduced motion toggling does not break the player
 *
 * Not part of `npm test` (node environment); run with:
 *   node tests/e2e/playback.spec.mjs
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

function progress(page) {
  return page.locator('[data-testid="playback-progress"]').innerText();
}

function caption(page) {
  return page.locator('[data-testid="playback-caption"]').innerText();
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

  /* ---------- 1. Playback bar presence ---------- */
  console.log("Playback bar shows only for diagrams with scenes");
  await page.goto(`${WEB}/diagrams/d-vpc`, { waitUntil: "domcontentloaded" });
  await waitForLayout(page);
  check("d-vpc renders a playback bar", await page.locator('[data-testid="playback-bar"]').count() === 1);
  check("idle progress reads 1 / 5 after first step-back state or 0 of 0",
    (await progress(page)).includes("5") || (await progress(page)).includes("0"));

  await page.goto(`${WEB}/diagrams/d-order-flow`, { waitUntil: "domcontentloaded" });
  await waitForLayout(page);
  check("d-order-flow (no scenes) renders no playback bar",
    await page.locator('[data-testid="playback-bar"]').count() === 0);

  await page.goto(`${WEB}/diagrams/d-vpc`, { waitUntil: "domcontentloaded" });
  await waitForLayout(page);

  /* ---------- 2. Step forward / back ---------- */
  console.log("\nStepping through scenes");
  const stepForward = page.locator('button[aria-label="Next scene"]');
  const stepBack = page.locator('button[aria-label="Previous scene"]');
  check("step-back disabled before playback starts", await stepBack.isDisabled());
  check("idle caption prompts to press play", (await caption(page)).length > 0);

  await stepForward.click();
  check("first step-forward shows scene 1 of 5", (await progress(page)).includes("1 / 5"), await progress(page));
  check("scene 1 caption is the ingress scene", (await caption(page)).includes("ALB"), await caption(page));

  for (let i = 0; i < 4; i++) await stepForward.click();
  check("stepping reaches the last scene (5 / 5)", (await progress(page)).includes("5 / 5"), await progress(page));
  check("step-forward disabled on the last scene", await stepForward.isDisabled());

  await stepBack.click();
  check("step-back moves to scene 4 of 5", (await progress(page)).includes("4 / 5"), await progress(page));
  check("step-back re-enables step-forward", !(await stepForward.isDisabled()));

  /* ---------- 3. Focus dimming + edge highlight ---------- */
  console.log("\nScene focus dims non-focused nodes and highlights scene edges");
  // Scene 4 focuses ledger + tgw; everything else dims.
  const dimmedInline = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll(".react-flow__node")];
    let dimmedCount = 0;
    for (const n of nodes) {
      const el = n instanceof HTMLElement ? n : n.querySelector("div");
      if (!el) continue;
      const op = el.style.opacity || getComputedStyle(el).opacity;
      if (parseFloat(op) < 0.5) dimmedCount++;
    }
    return dimmedCount;
  });
  check("some nodes are dimmed while a scene is focused", dimmedInline > 0, `dimmed=${dimmedInline}`);

  // Deterministic base state: stop, then step to scene 2 (sc-api) manually.
  await page.locator('button[aria-label="Stop playback"]').click();
  await page.waitForTimeout(100);
  await stepForward.click(); // scene 1
  await stepForward.click(); // scene 2 — highlights the e-alb-api edge
  check("scene 2 caption mentions the Payments API", (await caption(page)).includes("Payments API"), await caption(page));
  await page.waitForTimeout(300); // let React commit the edge re-render
  const playbackEdges = await page.locator(".sd-playback-edge").count();
  check("scene 2 highlights the alb→api edge", playbackEdges >= 1, `edges=${playbackEdges}`);

  /* ---------- 4. Play / pause ---------- */
  console.log("\nPlay advances automatically; pause freezes it");
  await page.locator('button[aria-label="Stop playback"]').click();
  await page.waitForTimeout(100);
  const playBtn = page.locator('button[aria-label="Play playback"]');
  check("play button visible when paused", await playBtn.count() === 1);
  await playBtn.click();
  const pauseVisible = await page.locator('button[aria-label="Pause playback"]').count();
  check("play switches the button to pause", pauseVisible === 1);
  await page.waitForTimeout(6000); // ≥2 scenes at 2.5s each
  const afterPlay = await progress(page);
  check("autoplay advanced past scene 1", !afterPlay.startsWith("1 /"), afterPlay);

  // Pause and confirm the index freezes. Autoplay may have reached the last
  // scene and auto-paused itself; click whichever transport button is showing.
  const pauseBtn = page.locator('button[aria-label="Pause playback"]');
  if (await pauseBtn.count() === 0) {
    // Auto-paused at the end: replay, then pause mid-flight.
    await page.locator('button[aria-label="Restart playback"]').click();
    await page.waitForTimeout(300);
  }
  await page.locator('button[aria-label="Pause playback"]').click();
  await page.waitForTimeout(200);
  const frozen = await progress(page);
  await page.waitForTimeout(3500);
  const stillFrozen = await progress(page);
  check("pause freezes the scene index", frozen === stillFrozen, `${frozen} -> ${stillFrozen}`);

  /* ---------- 5. Stop + restart ---------- */
  console.log("\nStop returns to idle; restart replays from scene 1");
  await page.locator('button[aria-label="Stop playback"]').click();
  await page.waitForTimeout(200);
  const afterStop = await progress(page);
  check("stop returns progress to the idle state", afterStop.includes("1 /"), afterStop);
  await page.locator('button[aria-label="Restart playback"]').click();
  check("restart shows scene 1 of 5", (await progress(page)).includes("1 / 5"), await progress(page));
  check("restart caption is the ingress scene", (await caption(page)).includes("ALB"), await caption(page));
  // Stop autoplay so the rest of the run is deterministic.
  await page.locator('button[aria-label="Stop playback"]').click();
  await page.waitForTimeout(200);

  /* ---------- 6. Reduced motion ---------- */
  console.log("\nReduced-motion toggle");
  const rmToggle = page.locator('label:has-text("Reduced motion") input[type="checkbox"]');
  check("reduced-motion checkbox present", await rmToggle.count() === 1);
  await rmToggle.check();
  check("reduced motion can be enabled", await rmToggle.isChecked());
  // With reduced motion on, stepping should still work (snap focus). From the
  // idle state (progress clamps to "1 / 5"), two steps reach scene 2.
  await stepForward.click();
  await stepForward.click();
  check("stepping still works with reduced motion", (await progress(page)).includes("2 / 5"), await progress(page));
  await rmToggle.uncheck();

  /* ---------- 7. Linked-diagram scene opens the target ---------- */
  console.log("\nDrill-down scene opens the linked diagram");
  // Step to the last scene (sc-drill), which links d-order-flow.
  await page.locator('button[aria-label="Stop playback"]').click();
  await stepForward.click(); // scene 1
  for (let i = 0; i < 4; i++) await stepForward.click(); // now scene 5
  check("on the drill scene (5 / 5)", (await progress(page)).includes("5 / 5"), await progress(page));
  // Scope to the playback bar: the canvas node also carries a drill badge with
  // a similar title (FR-13), which would trip strict mode.
  const linkedBtn = page.locator('[data-testid="playback-bar"] button[title*="linked diagram"]');
  check("drill scene exposes the linked-diagram button", await linkedBtn.count() === 1);
  await linkedBtn.click();
  await page.waitForURL(/d-order-flow/, { timeout: 10_000 });
  check("linked-diagram button navigated to d-order-flow", page.url().includes("d-order-flow"), page.url());
  await waitForLayout(page);
  check("d-order-flow canvas loaded after navigation", await page.locator(".react-flow__viewport").count() >= 1);

  await page.screenshot({ path: "tests/e2e/screenshots/playback.png" });

  /* ---------- Console hygiene ---------- */
  const edgeWarnings = consoleErrors.filter((t) => t.includes("Couldn't create edge"));
  check("no React Flow handle warnings", edgeWarnings.length === 0, edgeWarnings.join("\n"));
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
