import { chromium } from "playwright";

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto("http://[::1]:5173/diagrams/d-vpc", { waitUntil: "domcontentloaded" });
await page.waitForSelector(".react-flow__viewport", { timeout: 20000 });
await page.waitForTimeout(800);

const frameState = () =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-group-id]")].map((e) => ({
      tag: e.tagName,
      id: e.getAttribute("data-group-id"),
      collapsed: e.getAttribute("data-collapsed"),
      label: e.textContent?.slice(0, 60),
    })),
  );

console.log("BEFORE:", JSON.stringify(await frameState(), null, 1));
await page.locator('button.sd-collapse-group[data-group-id="subnet-app"]').click();
await page.waitForTimeout(600);
console.log("AFTER:", JSON.stringify(await frameState(), null, 1));
const body = await page.evaluate(() => document.body.textContent ?? "");
console.log("summary chip present:", /App private subnets · \d+ hidden/.test(body));
await browser.close();
