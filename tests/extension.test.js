// Loads the extension in Chromium against mock shops. Uses the browser at CHROMIUM_PATH, or
// the one from `npx playwright-core install chromium`. Branded Chrome ignores --load-extension.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { chromium } from "playwright-core";
import { MockAmazon, makeReviews } from "./mock-amazon.js";
import { MockWalmart } from "./mock-walmart.js";

const EXTENSION = resolve(import.meta.dirname, "..");
const OUTPUT = join(EXTENSION, "test-output");
const PRODUCT = "https://www.amazon.com/dp/";

// Chrome derives the id of an unpacked extension from its path.
const extensionId = createHash("sha256")
  .update(EXTENSION)
  .digest("hex")
  .slice(0, 32)
  .replace(/./g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)));
const popupUrl = `chrome-extension://${extensionId}/popup/popup.html`;

// Good reviews that turn bad for the newest 40.
const declining = (i) => (i < 40 ? [1, 4, 2, 5][i % 4] : [5, 5, 4, 5][i % 4]);

let profile;
let context;
let amazon;
let walmart;
let page;

before(async () => {
  mkdirSync(OUTPUT, { recursive: true });
  profile = mkdtempSync(join(tmpdir(), "recent-reviews-"));
  context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: false,
    args: [
      "--headless=new",
      `--disable-extensions-except=${EXTENSION}`,
      `--load-extension=${EXTENSION}`,
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  await context.route(/^https?:/, (route) => {
    const shop = { "www.amazon.com": amazon, "www.walmart.com": walmart }[new URL(route.request().url()).hostname];
    return shop ? shop.handle(route) : route.abort();
  });
  page = context.pages()[0];
});

after(async () => {
  await context?.close();
  if (profile) rmSync(profile, { recursive: true, force: true });
});

// Runs `action` in an extension page, which can reach the extension's storage.
async function inExtension(action, argument) {
  const extensionPage = await context.newPage();
  await extensionPage.goto(popupUrl);
  const result = await extensionPage.evaluate(action, argument);
  await extensionPage.close();
  return result;
}

beforeEach(async () => {
  amazon = new MockAmazon();
  walmart = new MockWalmart();
  await page.goto("about:blank");
  await inExtension(() => chrome.storage.local.clear());
});

const signOf = (locator) => locator.evaluate((element) => element.className.match(/rr-(stop|check)/)?.[1]);
const badge = (state) => page.locator(`.rr-badge.rr-${state}`);

async function openPopup() {
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 420, height: 600 });
  await popup.goto(popupUrl);
  const tab = await popup.evaluate(async () => (await chrome.tabs.query({}))[0].id);
  await popup.goto(`${popupUrl}?tab=${tab}`);
  return popup;
}

for (const layout of ["stream", "json", "links"]) {
  test(`product page averages the latest 100 reviews (${layout} layout)`, async () => {
    amazon.add("B000000001", makeReviews(130, declining), { layout });
    await page.goto(`${PRODUCT}B000000001`);
    await badge("ready").waitFor();
    assert.equal(await page.locator("#top .rr-badge").count(), 1);
    // Newest 40 average 3.0, the other 60 average 4.75.
    assert.equal(await badge("ready").textContent(), "Recent 4.0 (100) ▼");
    assert.equal(amazon.requests.length, 10);
    assert.ok(amazon.requests.every((r) => r.sort === "recent"));
  });
}

test("a product with few reviews uses all of them", async () => {
  amazon.add(
    "B000000002",
    makeReviews(7, () => 4),
  );
  await page.goto(`${PRODUCT}B000000002`);
  await badge("ready").waitFor();
  assert.equal(await badge("ready").textContent(), "Recent 4.0 (7)");
});

test("a fresh cache needs no requests, and a stale one only the new page", async () => {
  amazon.add(
    "B000000003",
    makeReviews(120, () => 5),
  );
  await page.goto(`${PRODUCT}B000000003`);
  await badge("ready").waitFor();
  amazon.requests = [];
  await page.reload();
  await badge("ready").waitFor();
  assert.equal(amazon.requests.length, 0);

  await inExtension(async () => {
    const all = await chrome.storage.local.get(null);
    for (const key of Object.keys(all).filter((k) => k.startsWith("product:"))) all[key].fetchedAt -= 48 * 3600e3;
    await chrome.storage.local.set(all);
  });
  const newer = makeReviews(5, () => 1, "NEW");
  amazon.products.B000000003.reviews.unshift(...newer);
  await page.reload();
  await page.locator(".rr-ready", { hasText: "4.8" }).waitFor();
  assert.equal(amazon.requests.length, 1);
});

test("search results load on screen only, and open products reuse what they can", async () => {
  for (let i = 0; i < 12; i++)
    amazon.add(
      `B00000010${i.toString(16).toUpperCase()}`,
      makeReviews(60, () => 4, `S${i}-`),
    );
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.goto("https://www.amazon.com/s?k=cable");
  await badge("ready").first().waitFor();
  await page.waitForTimeout(800);
  assert.equal(await page.locator(".rr-badge").count(), 12);
  assert.equal(await badge("ready").first().textContent(), "Recent 4.0 (20)");
  const loaded = new Set(amazon.requests.map((r) => r.asin));
  assert.ok(loaded.size <= 3, `loaded ${loaded.size} products`);
  assert.equal(amazon.requests.length, loaded.size * 2);

  await page.goto(`${PRODUCT}B000000100`);
  await page.locator(".rr-ready", { hasText: "(60)" }).waitFor();
});

test("explains why reviews are missing when signed out", async () => {
  amazon.add(
    "B000000004",
    makeReviews(20, () => 4),
  );
  amazon.mode = "signin";
  await page.goto(`${PRODUCT}B000000004`);
  await badge("error").waitFor();
  assert.match(await badge("error").getAttribute("title"), /Sign in/);
});

test("stops asking after Amazon blocks a request", async () => {
  amazon.add(
    "B000000005",
    makeReviews(20, () => 4),
  );
  amazon.mode = "blocked";
  await page.goto(`${PRODUCT}B000000005`);
  await badge("error").waitFor();
  amazon.mode = "ok";
  amazon.requests = [];
  await page.reload();
  await badge("error").waitFor();
  assert.equal(amazon.requests.length, 0);
});

test("keeps the newest reviews when a later page fails", async () => {
  amazon.add(
    "B000000006",
    makeReviews(100, () => 3),
  );
  amazon.failFromPage = 4;
  await page.goto(`${PRODUCT}B000000006`);
  await badge("ready").waitFor();
  assert.equal(await badge("ready").textContent(), "Recent 3.0 (30)");
});

test("popup shows the product's numbers, trend and plot", async () => {
  amazon.add("B000000007", makeReviews(130, declining));
  await page.goto(`${PRODUCT}B000000007`);
  await badge("ready").waitFor();
  const popup = await openPopup();
  await popup.locator("#chart svg").waitFor();
  assert.equal(await popup.locator("#recent").textContent(), "4.0");
  assert.equal(await popup.locator("#recent-label").textContent(), "Latest 100 reviews");
  assert.equal(await popup.locator("#store").textContent(), "4.6");
  assert.match(await popup.locator("#store-label").textContent(), /^Amazon \(11,722\)$/);
  assert.equal(await popup.locator("#verdict.stop svg").getAttribute("aria-label"), "Stop");
  assert.match(await popup.locator("#verdict-text").textContent(), /0\.6 under Amazon's rating/);
  assert.match(await popup.locator("#trend").textContent(), /^▼ 1\.\d$/);
  assert.equal(await popup.locator("#chart circle[fill-opacity]").count(), 100);
  await popup.locator("#chart svg").hover({ position: { x: 300, y: 90 } });
  await popup.locator(".tooltip:not([hidden])").waitFor();
  // Browsers cap popups at 600px and add scrollbars beyond that.
  assert.ok((await popup.evaluate(() => document.body.scrollHeight)) <= 600);
  await popup.screenshot({ path: join(OUTPUT, "popup.png") });
  await popup.emulateMedia({ colorScheme: "dark" });
  await popup.locator("summary").click();
  assert.ok((await popup.locator("#rows tr").count()) > 3);
  await popup.screenshot({ path: join(OUTPUT, "popup-dark.png"), fullPage: true });

  await popup.locator("#reviews").fill("50");
  await popup.locator("#reviews").press("Enter");
  await popup.locator("#recent-label", { hasText: "Latest 50" }).waitFor();
  await page.locator(".rr-ready", { hasText: "(50)" }).waitFor();
  await popup.close();
});

test("popup lists search results and opens one", async () => {
  for (let i = 0; i < 4; i++)
    amazon.add(
      `B00000020${i}`,
      makeReviews(40, () => 5 - i, `L${i}-`),
    );
  await page.goto("https://www.amazon.com/s?k=cable");
  await badge("ready").first().waitFor();
  const popup = await openPopup();
  assert.equal(await popup.locator("#products li").count(), 4);
  await popup.locator("#products svg").first().waitFor();
  await popup.screenshot({ path: join(OUTPUT, "popup-list.png") });
  await popup.locator("#products button").nth(1).click();
  await popup.locator("#recent-label", { hasText: "Latest 40" }).waitFor();
  await popup.locator("#back").click();
  await popup.locator("#products li").first().waitFor();
  await popup.close();
});

test("Walmart product page averages the latest 100 reviews", async () => {
  walmart.add("834290732", makeReviews(130, declining), { count: 1234 });
  await page.goto("https://www.walmart.com/ip/Some-Product/834290732?classType=REGULAR");
  await badge("ready").waitFor();
  assert.equal(await badge("ready").textContent(), "Recent 4.0 (100) ▼");
  assert.equal(walmart.requests.length, 10);
  assert.ok(walmart.requests.every((r) => r.sort === "submission-desc"));

  const popup = await openPopup();
  await popup.locator("#chart svg").waitFor();
  assert.equal(await popup.locator("#title").textContent(), "Walmart product 834290732");
  assert.equal(await popup.locator("#store").textContent(), "4.7");
  assert.equal(await popup.locator("#store-label").textContent(), "Walmart (1,234)");
  assert.equal(await popup.locator("#chart circle[fill-opacity]").count(), 100);
  await popup.close();
});

test("Walmart reviews stop at the last page", async () => {
  walmart.add(
    "834290733",
    makeReviews(20, () => 5),
  );
  await page.goto("https://www.walmart.com/ip/834290733");
  await badge("ready").waitFor();
  assert.equal(await badge("ready").textContent(), "Recent 5.0 (20)");
  assert.equal(walmart.requests.length, 2);
});

test("Walmart search results use the product number from the link", async () => {
  walmart.add(
    "834290734",
    makeReviews(40, () => 4, "A"),
    { sponsored: true, rating: 4.4 },
  );
  walmart.add(
    "834290735",
    makeReviews(40, () => 2, "B"),
  );
  await page.goto("https://www.walmart.com/search?q=cable");
  await badge("ready").nth(1).waitFor();
  assert.deepEqual(await badge("ready").allTextContents(), ["Recent 4.0 (20)", "Recent 2.0 (20)"]);
  assert.equal(await signOf(badge("ready").first()), "check");
  assert.equal(await signOf(badge("ready").nth(1)), "stop");
  assert.deepEqual([...new Set(walmart.requests.map((r) => r.id))].sort(), ["834290734", "834290735"]);
});

test("a search card reused for another product gets a new badge", async () => {
  walmart.add(
    "834290736",
    makeReviews(20, () => 5, "C"),
  );
  walmart.add(
    "834290737",
    makeReviews(20, () => 1, "D"),
  );
  await page.goto("https://www.walmart.com/search?q=cable");
  await badge("ready").nth(1).waitFor();
  await page.evaluate(() => {
    const [first, second] = document.querySelectorAll("[data-item-id]");
    first.querySelector("a").href = second.querySelector("a").href;
    second.remove();
  });
  await page.locator(".rr-ready", { hasText: "1.0" }).waitFor();
  assert.equal(await page.locator(".rr-badge").count(), 1);
});

test("a Walmart bot check pauses Walmart only", async () => {
  walmart.add(
    "834290738",
    makeReviews(20, () => 5),
  );
  walmart.blocked = true;
  await page.goto("https://www.walmart.com/ip/834290738");
  await badge("error").waitFor();
  assert.match(await badge("error").getAttribute("title"), /Walmart is limiting/);

  amazon.add(
    "B000000010",
    makeReviews(10, () => 5),
  );
  await page.goto(`${PRODUCT}B000000010`);
  await badge("ready").waitFor();
});
