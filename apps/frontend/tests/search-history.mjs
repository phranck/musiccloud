/**
 * Run against a local frontend with persisted Jazz7 and Cc126 samples. From apps/frontend:
 * npm exec --package=puppeteer-core@25.12.0 -- sh -c 'NODE_PATH="${PATH%%:*}/.." node tests/search-history.mjs'
 * Set CHROME_PATH, FRONTEND_ORIGIN and SHARE_PATH to override the local defaults.
 * Set CC_SHARE_PATH to override the local Nordlicht example path.
 * Only GETs for the local frontend and the isolated CC cover pass through.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { launch } = createRequire(import.meta.url)("puppeteer-core");
const origin = process.env.FRONTEND_ORIGIN ?? "http://localhost:3011";
assert.match(origin, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const share = process.env.SHARE_PATH ?? "/Jazz7";
assert.match(share, /^\/[A-Za-z0-9]+$/);
const shell = 'astro-island[component-export="SharePageShell"]:not([ssr])';
const start = "https://start.invalid/";
const ccCover = "http://127.0.0.1:4014/cover/cc.svg";
const field = "astro-island:not([ssr]) .mc-hero-input";
const row = (id) => `[data-disambiguation-card="${id}"] button`;
const browser = await launch({
  headless: true,
  executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  defaultViewport: { width: 1280, height: 680 },
});

async function run(cc) {
  const page = await browser.newPage();
  const path = cc ? (process.env.CC_SHARE_PATH ?? "/Cc126") : share;
  assert.match(path, /^\/[A-Za-z0-9]+$/);
  if (cc) assert.notEqual(path, share);
  const title = cc ? "Nordlicht" : "Lasse redn";
  const query = cc ? "Nordlicht" : "Lasse reden";
  const artistName = cc ? "Studio Polar" : "Die Ärzte";
  const mode = cc ? "cc" : "commercial";
  const landing = origin + (cc ? "/" : "/#test");
  async function checkTrack() {
    await page.waitForFunction(
      (name) => Array.from(document.querySelectorAll("button")).some((el) => el.ariaLabel === `Share "${name}"`),
      {},
      title,
    );
    assert.equal(await page.$eval(field, (el) => el.closest("[data-resolve-mode]").dataset.resolveMode), mode);
    if (cc) {
      await page.waitForFunction(
        (src) => Array.from(document.images).some((img) => img.src === src && img.naturalWidth > 0),
        {},
        ccCover,
      );
    }
    assert.equal(page.url(), origin + path);
  }
  const cdp = await page.createCDPSession();
  const history = () => cdp.send("Page.getNavigationHistory");
  const calls = [];
  const candidates = Array.from({ length: 16 }, (_, index) => ({
    id: `${cc ? "jamendo" : "deezer"}:${901 + index}`,
    title: `${title} ${index + 1}`,
    artists: [artistName],
    albumName: cc ? "Polarnacht" : "Jazz ist anders",
  }));
  const first = candidates[14];
  first.title = title;
  if (cc) first.id = "jamendo:126401";
  const second = candidates[13];
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.href === start)
      return request.respond({ contentType: "text/html", body: `<a href="${landing}">Start</a>` });
    if (cc && url.href === ccCover && request.method() === "GET") return request.continue();
    if (url.origin !== origin) return request.abort();
    if (request.method() === "GET" && !url.pathname.startsWith("/api/")) return request.continue();
    let data = {};
    if (url.pathname.endsWith("/resolve")) {
      const body = JSON.parse(request.postData());
      calls.push([url.pathname, body]);
      const candidate = candidates.find(({ id }) => id === body.selectedCandidate);
      if (!candidate) data = { status: "disambiguation", candidates };
      else {
        const shortUrl = origin + (candidate === first ? path : "/other");
        data = cc
          ? {
              type: "cc-track",
              shortUrl,
              track: {
                jamendoId: candidate.id.split(":")[1],
                jamendoArtistId: "126402",
                albumName: candidate.albumName,
                artworkUrl: ccCover,
                downloadAllowed: false,
                artistName,
                title: candidate.title,
                streamUrl: "",
              },
            }
          : {
              type: "track",
              shortUrl,
              id: candidate.id,
              links: [],
              track: { ...candidate, artworkUrl: "", artistCredits: [{ name: "Die Ärzte", role: "main" }] },
            };
      }
    } else if (url.pathname.endsWith("artist-info")) {
      data = { artistName, topTracks: [], similarArtistTracks: [], events: [], profile: null };
    }
    return request.respond({ contentType: "application/json", body: JSON.stringify(data) });
  });
  await page.goto(start);
  await Promise.all([page.waitForNavigation(), page.click("a")]);
  await page.waitForSelector(field);
  if (cc) await page.click('[aria-label="Creative Commons"]');
  await page.type(field, query);
  await page.keyboard.press("Enter");
  await page.waitForSelector(row(candidates[0].id));
  await page.click("button::-p-text(Next)");
  await page.waitForSelector(row(first.id));
  const before = await history();
  await page.type(field, " edited draft");
  await page.focus(row(first.id));
  const scrollY = await page.evaluate(() => window.scrollY);
  await page.keyboard.press("Enter");
  await page.waitForFunction((path) => location.pathname === path, {}, path);
  await checkTrack();
  await page.click(cc ? '[aria-label="Commercial"]' : '[aria-label="Creative Commons"]');
  const selected = await history();
  assert.equal(selected.currentIndex, before.currentIndex + 1, "The share must follow the list in history");
  assert.equal(selected.entries.at(-2).url, landing);
  const endpoint = cc ? "/api/cc/resolve" : "/api/resolve";
  const forwards = 2;
  for (let cycle = 0; cycle <= forwards; cycle++) {
    await page.goBack();
    await page.waitForSelector(row(first.id));
    assert.equal(page.url(), landing);
    assert.equal(await page.$eval(field, (el) => el.value), query);
    assert.deepEqual(
      await page.$$eval("[data-disambiguation-card]", (els) => els.map((el) => el.dataset.disambiguationCard)),
      candidates.slice(8).map((c) => c.id),
    );
    await page.waitForFunction(
      (selector) => document.activeElement === document.querySelector(selector),
      {},
      row(first.id),
    );
    assert.equal((await history()).entries.length, selected.entries.length);
    assert.equal(calls.length, 2);
    assert.equal(await page.evaluate(() => window.scrollY), scrollY);
    assert.equal(await page.$eval(field, (el) => el.closest("[data-resolve-mode]").dataset.resolveMode), mode);
    if (cycle === forwards) break;
    await page.goForward();
    // The URL changes before Astro has finished replacing the old landing island.
    const hydrated = cc ? shell.replace("SharePageShell", "CcSharePageShell") : shell;
    await page.waitForSelector(hydrated);
    await checkTrack();
    if (cycle === 1) {
      await page.reload();
      await page.waitForSelector(hydrated);
      await checkTrack();
    }
    assert.equal((await history()).entries.length, selected.entries.length);
  }
  await page.keyboard.down("Shift");
  await page.keyboard.press("Tab");
  await page.keyboard.up("Shift");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => location.pathname === "/other");
  assert.equal((await history()).entries.length, selected.entries.length);
  assert.deepEqual(calls, [
    [endpoint, { query }],
    [endpoint, { selectedCandidate: first.id }],
    [endpoint, { selectedCandidate: second.id }],
  ]);
  console.log(endpoint, "Back and alternate pick passed, Forward cycles:", forwards);
  await page.close();
}

async function genreScroll() {
  const page = await browser.newPage();
  const url = "https://www.deezer.com/track/1";
  const tracks = Array.from({ length: 20 }, (_, i) => ({
    id: `track${i}`,
    title: `Song ${i}`,
    artists: ["Artist"],
    artworkUrl: "",
    webUrl: url,
  }));
  const calls = [];
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const route = new URL(request.url());
    if (route.origin !== origin) return request.abort();
    if (request.method() === "GET" && !route.pathname.startsWith("/api/")) return request.continue();
    let data = {};
    if (route.pathname === "/api/resolve") {
      const { query } = JSON.parse(request.postData());
      calls.push(query);
      data =
        query === url
          ? { type: "track", id: "track17", shortUrl: origin + share, track: tracks[17], links: [] }
          : {
              status: "genre-search",
              query: { genres: ["jazz"], vibe: "hot", tracks: 20, albums: null, artists: null },
              results: { tracks, albums: null, artists: null },
              warnings: [],
            };
    }
    return request.respond({ contentType: "application/json", body: JSON.stringify(data) });
  });
  await page.goto(origin);
  await page.waitForSelector(field);
  await page.type(field, "genre: jazz");
  await page.keyboard.press("Enter");
  const target = '[data-genre-result="track17"] button';
  await page.waitForSelector(target);
  const top = await page.$eval(target, (button) => {
    button.scrollIntoView({ block: "center", behavior: "instant" });
    const offset = button.closest(".overflow-y-auto").scrollTop;
    // Programmatic activation must work even when the button did not receive focus.
    button.click();
    return offset;
  });
  assert.ok(top > 0);
  await page.waitForFunction((path) => location.pathname === path, {}, share);
  await page.locator('[aria-label="Back to discovery results"]').click();
  await page.waitForSelector(target);
  assert.equal(await page.$eval(target, (button) => button.closest(".overflow-y-auto").scrollTop), top);
  assert.deepEqual(calls, ["genre: jazz", url]);
  console.log("Genre column restored without button focus", top);
  await page.close();
}

async function direct() {
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.href === start) return request.respond({ contentType: "text/html", body: "Start" });
    if (url.origin !== origin || request.method() !== "GET" || url.pathname.startsWith("/api/")) return request.abort();
    return request.continue();
  });
  await page.goto(start);
  await page.goto(origin + share);
  await page.waitForSelector(shell);
  const title = await page.title();
  await page.reload();
  await page.waitForSelector(shell);
  assert.equal(await page.title(), title);
  assert.equal(page.url(), origin + share);
  await page.goBack();
  assert.equal(page.url(), start);
  console.log("Direct link and reload passed", title);
}

try {
  await run(false);
  await run(true);
  await genreScroll();
  await direct();
} finally {
  await browser.close();
}
