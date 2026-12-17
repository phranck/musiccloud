/**
 * From apps/frontend, with the two existing local shares:
 * npm exec --package=playwright@1.65.0 -- sh -c 'NODE_PATH="${PATH%%:*}/.." node tests/metadata-selection.mjs'
 * No resolution or writes. The browser uses its native clipboard and touch selection.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
const origin = process.env.FRONTEND_ORIGIN ?? "http://localhost:3001";
assert.match(origin, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const browser = await chromium.launch({ channel: "chrome", headless: true });

async function run(path, touch, cases, reduced = false) {
  const page = await browser.newPage({
    viewport: touch ? { width: 390, height: 844 } : { width: 1280, height: 940 },
    hasTouch: touch,
    isMobile: touch,
    reducedMotion: reduced ? "reduce" : "no-preference",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const session = await page.context().newCDPSession(page);
  await page.route("**/*", (route) => (route.request().method() === "GET" ? route.continue() : route.abort()));
  await page.goto(origin + path, { waitUntil: "domcontentloaded" });
  const display = page.locator('astro-island:not([ssr]) .mc-vfd[aria-label^="Track information:"]').first();
  const canvas = display.locator("canvas");
  const cover = page.locator('[data-media-stage="cover"] img').first();
  await cover.evaluate((img) => img.decode());
  // Artist data opens the second column via GSAP after hydration. The cover
  // can finish decoding while the card is still moving horizontally.
  await page.waitForFunction(() =>
    document.querySelector('.mc-vfd[aria-label^="Track information:"]')?.ariaLabel.endsWith("ARTIST DATA READY"),
  );
  await display.scrollIntoViewIfNeeded();
  await canvas.evaluate(async (el) => {
    let previous = el.getBoundingClientRect();
    let stable = 0;
    while (stable < 5) {
      await new Promise(requestAnimationFrame);
      const rect = el.getBoundingClientRect();
      stable = rect.x === previous.x && rect.y === previous.y && rect.width === previous.width ? stable + 1 : 0;
      previous = rect;
    }
  });
  await page.evaluate(() => {
    window.actions = [];
    for (const type of ["click", "play"]) {
      document.addEventListener(
        type,
        (event) => {
          if (type === "play" || event.target.closest("a,button")) window.actions.push(type);
        },
        true,
      );
    }
  });
  for (const [index, value, part = value] of cases) {
    const row = display.locator(`[data-vfd-row="${index}"]`);
    assert.equal(await row.textContent(), value);
    const start = value.indexOf(part);
    assert.ok(start >= 0);
    if (path === "/NjQAX") {
      // The four cells of " · E" must scroll with the album but never copy.
      assert.equal(await row.evaluate((el) => el.scrollWidth), (value.length + 4) * 12);
      await page.waitForFunction(() => {
        const row = document.querySelector('[data-vfd-row="2"]');
        return row.scrollLeft > 0 && row.scrollLeft === row.scrollWidth - row.clientWidth;
      });
    }
    const { x, y } = await canvas.boundingBox();
    // Hit the actual matrix (5+1 columns at 2px pitch, 13px band and 11px gap).
    const offset = await row.evaluate((el) => el.scrollLeft);
    const left = x + start * 12 - offset;
    const middle = y + index * 24 + 6;
    if (touch) {
      await session.send("Input.synthesizeTapGesture", {
        x: left + 6,
        y: middle,
        duration: 900,
        gestureSourceType: "touch",
      });
    } else {
      await page.mouse.move(left + 1, middle);
      await page.mouse.down();
      await page.mouse.move(left + part.length * 12 - 1, middle, { steps: 12 });
      await page.mouse.up();
    }
    assert.equal(await page.evaluate(() => getSelection().toString()), part);
    await page.keyboard.press("ControlOrMeta+c");
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), part);
    assert.deepEqual(await page.evaluate(() => window.actions), []);
    assert.equal(page.url(), origin + path);
    console.log(path, touch ? "long press" : "drag", part);
  }
  if (reduced) {
    const row = display.locator('[data-vfd-row="1"]');
    const rect = await row.boundingBox();
    const pixels = () =>
      canvas.evaluate((el) => Array.from(el.getContext("2d").getImageData(0, 24, el.width, 13).data));
    const before = await pixels();
    await page.mouse.move(rect.x + 157, rect.y + 12);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.width + 5, rect.y + 12, { steps: 12 });
    await page.waitForFunction(() => {
      const row = document.querySelector('[data-vfd-row="1"]');
      return row.scrollLeft > 0 && row.scrollLeft === row.scrollWidth - row.clientWidth;
    });
    // Place the endpoint on the now-visible last character after auto-scroll.
    await page.mouse.move(rect.x + rect.width - 1, rect.y + 12);
    await page.mouse.up();
    assert.equal(await page.evaluate(() => getSelection().toString()), "Wim den Herder, Robin Zielhorst");
    assert.notDeepEqual(await pixels(), before);
    await page.mouse.click(rect.x + 150, rect.y + 12);
    await page.waitForFunction(() => document.querySelector('[data-vfd-row="1"]').scrollLeft === 0);
    assert.deepEqual(await pixels(), before);
    console.log(path, "reduced motion drag, scroll and reset");
  }
  const toggle = page.locator("[data-media-view-toggle]");
  if (touch) await toggle.tap();
  else await toggle.click();
  await page.waitForSelector(".mc-share-media-stage--cover-exit");
  await page.close();
}

try {
  const title = "Schrei nach Liebe";
  await run("/ZEK5_", false, [
    [0, title],
    [1, "Die Ärzte"],
    [2, "Bäst Of"],
    [0, title, "nach Liebe"],
  ]);
  await run("/ZEK5_", true, [
    [0, title, "Schrei"],
    [1, "Die Ärzte", "Ärzte"],
    [2, "Bäst Of", "Bäst"],
  ]);
  await run("/gsU2P", false, [
    [1, "Koen Herfst, Wim den Herder, Robin Zielhorst", "Wim den Herder"],
    [2, "Back to Balance, Pt. 2"],
  ]);
  await run("/gsU2P", false, [], true);
  await run("/NjQAX", false, [[2, "If You See Someone Stealing Food... No, You Didn't.", "You Didn't."]]);
} finally {
  await browser.close();
}
