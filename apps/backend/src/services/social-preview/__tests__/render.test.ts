import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { intToRGBA, Jimp } from "jimp";
import { describe, expect, it } from "vitest";
import { fitText, outlineWordmark, renderPreview } from "../render.js";

// Load the CommonJS module directly. Its read-only exports conflict with Vite’s ESM wrapper.
const opentype: typeof import("opentype.js") = createRequire(__filename)("opentype.js");
const font = opentype.loadSync("assets/fonts/RobotoCondensed-Preview.woff");
const wordmark = readFileSync("assets/social-wordmark.png");
const track = { kind: "track", title: "Hounds of Kuenring", artist: "Küenring" } as const;

describe("social image", () => {
  it.each([
    [100, 100],
    [100, 200],
    [200, 100],
  ])("retains all edges of %i × %i artwork in a landscape JPEG", async (w, h) => {
    const source = new Jimp({ width: w, height: h, color: 0x008800ff });
    const corner = new Jimp({ width: 20, height: 20, color: 0xff0000ff });
    source.composite(corner, 0, 0).composite(corner, w - 20, h - 20);
    const artwork = await source.getBuffer("image/png");
    const result = await renderPreview({ ...track, artwork }, font, wordmark);
    expect(result.usedArtwork).toBe(true);
    const card = await Jimp.read(result.jpeg);
    expect([card.mime, card.width, card.height]).toEqual(["image/jpeg", 1200, 630]);
    const scale = 542 / Math.max(w, h);
    for (const direction of [-1, 1]) {
      const px = card.getPixelColor(315 + direction * (w / 2 - 10) * scale, 315 + direction * (h / 2 - 10) * scale);
      expect(intToRGBA(px).r).toBeGreaterThan(220);
    }
    expect(intToRGBA(card.getPixelColor(315, 315)).g).toBeGreaterThan(110);
  });

  it("barely rounds the sleeve and casts a tabletop shadow only at its foot, behind the right corner", async () => {
    const artwork = await new Jimp({ width: 200, height: 200, color: 0xff6010ff }).getBuffer("image/png");
    const result = await renderPreview({ ...track, artwork }, font, wordmark);
    const card = await Jimp.read(result.jpeg);
    const red = (x: number, y: number) => intToRGBA(card.getPixelColor(x, y)).r;
    // The background stays bright up to both sides of the sleeve.
    expect.soft(red(38, 315)).toBeGreaterThanOrEqual(red(16, 315) - 3);
    expect.soft(red(594, 55)).toBeGreaterThanOrEqual(red(615, 55) - 3);
    // Keep some of the tabletop color at the foot and fade toward the back right.
    expect.soft(red(315, 586)).toBeGreaterThan(red(315, 596) * 0.35);
    expect.soft(red(315, 586)).toBeLessThan(red(315, 596) - 25);
    expect.soft(red(315, 596)).toBeGreaterThanOrEqual(red(315, 620) - 5);
    expect.soft(red(607, 577)).toBeLessThan(red(607, 566) - 10);
    expect.soft(red(607, 577)).toBeLessThan(red(607, 590) - 10);
    expect.soft(red(645, 564)).toBeLessThan(red(645, 548) - 10);
    expect(red(44, 44)).toBeLessThan(180);
    expect(red(47, 47)).toBeGreaterThan(220);
    expect(red(50, 315)).toBeGreaterThan(220);
    // A sliver of the label peeks out before the black grooves begin.
    const blue = (x: number) => intToRGBA(card.getPixelColor(x, 315)).b;
    expect(blue(580)).toBeLessThan(50);
    expect(blue(595)).toBeGreaterThan(170);
    expect(blue(612)).toBeLessThan(60);
    expect(red(768, 315)).toBeLessThan(red(784, 315) - 20);
    expect(red(747, 235)).toBeGreaterThan(red(747, 350) + 40);
  });

  it("outlines the wordmark in black for exactly two pixels without covering the original color", () => {
    const mark = new Jimp({ width: 7, height: 7, color: 0 });
    mark.setPixelColor(0xff00aaff, 3, 3);
    const outlined = outlineWordmark(mark);
    expect(outlined.getPixelColor(5, 5)).toBe(0xff00aaff);
    for (const delta of [-2, -1, 1, 2]) {
      expect(outlined.getPixelColor(5 + delta, 5)).toBe(0x000000ff);
      expect(outlined.getPixelColor(5, 5 + delta)).toBe(0x000000ff);
    }
    expect(outlined.getPixelColor(2, 5)).toBe(0);
    expect(outlined.getPixelColor(8, 5)).toBe(0);
    expect(outlined.getPixelColor(7, 7)).toBe(0);
  });

  it("uses the same branded record for a missing and a corrupt cover", async () => {
    const empty = await renderPreview(track, font, wordmark);
    const broken = await renderPreview({ ...track, artwork: Buffer.from("broken") }, font, wordmark);
    expect(empty.usedArtwork).toBe(false);
    expect(broken.usedArtwork).toBe(false);
    expect(empty.jpeg.equals(broken.jpeg)).toBe(true);
    const card = await Jimp.read(empty.jpeg);
    expect([card.width, card.height]).toEqual([1200, 630]);
    expect(intToRGBA(card.getPixelColor(344, 315)).b).toBeGreaterThan(170);
  });

  it("draws extended Latin, Greek, Cyrillic and Vietnamese names with real glyphs", () => {
    for (const letter of "Küenring Łódź Μουσική Київ Hà Nội") expect(font.charToGlyphIndex(letter)).toBeGreaterThan(0);
  });

  it("preserves composed names, fits long titles and truncates oversized words", () => {
    const columnWidth = 337;
    expect(fitText(font, "Ku\u0308enring", [48], 2, columnWidth).lines).toEqual(["Küenring"]);
    const title = "Peace On Earth / Little Drummer Boy (Official)";
    expect(fitText(font, title, [76, 66, 56, 46, 40], 3, columnWidth).lines.join(" ")).toBe(title);
    const long = fitText(font, "Über".repeat(90), [76, 40], 3, columnWidth);
    expect(long.lines).toHaveLength(3);
    expect(long.lines[2]).toMatch(/…$/);
    for (const line of long.lines) expect(font.getAdvanceWidth(line, long.size)).toBeLessThanOrEqual(columnWidth);
  });
});
