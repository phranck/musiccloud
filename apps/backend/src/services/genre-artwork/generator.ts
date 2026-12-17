/**
 * Genre artwork composition, in the visual spirit of Spotify's
 * "Genres & Moods" grid:
 *   - flat tile in the cover's average color
 *   - large genre name in the upper-left, Roboto Condensed;
 *     black-on-light / white-on-dark via luminance of the tile,
 *     with a subtle counter-coloured drop shadow for safety margin.
 *     Word-wraps to 2 lines and auto-shrinks for long names.
 *   - rotated album cover with a subtle drop shadow, tucked into the
 *     lower-right, partially clipped
 *
 * Deterministic: same (displayName, coverBuffer, tileColor) always yields
 * identical bytes. We cache by `genreKey` alone, so regeneration for the
 * same genre produces byte-identical output.
 */

import { Jimp, type JimpInstance, rgbaToInt } from "jimp";
import type opentype from "opentype.js";
import { applyRoundedCorners, buildShadow } from "../../lib/artwork-effects.js";
import { getFont, pathToTextCanvas } from "../../lib/artwork-text.js";
import { log } from "../../lib/infra/logger.js";

const SIZE = 512;
const JPEG_QUALITY = 82;
// Lower-right cover thumbnail size (pre-rotation), shared by ALL genre tiles
// (commercial + CC). Larger than the tile's flat area so the rotated cover
// overhangs and is partially clipped at the corner.
const COVER_SIZE = 400;
const COVER_CORNER_RADIUS = 24;
const COVER_ROTATION_DEG = -18;
const COVER_CENTER_X = 380;
const COVER_CENTER_Y = 380;
const TEXT_X = 32;
const TEXT_TOP_Y = 32;
const TEXT_MAX_WIDTH = SIZE - TEXT_X * 2; // 448px for a 512px tile
const TEXT_MAX_LINES = 2;
const TEXT_SIZE_STEPS = [56, 50, 44, 40, 36];
const TEXT_LINE_HEIGHT_FACTOR = 1.0; // tight, matches the condensed aesthetic
const COVER_SHADOW_OFFSET_X = 4;
const COVER_SHADOW_OFFSET_Y = 8;
const COVER_SHADOW_ALPHA = 0.45;
const COVER_SHADOW_BLUR = 8;
const TEXT_SHADOW_OFFSET_X = 2;
const TEXT_SHADOW_OFFSET_Y = 3;
const TEXT_SHADOW_ALPHA = 0.55;
const TEXT_SHADOW_BLUR = 3;

/**
 * Pick the best split point for a two-line layout. We prefer the split
 * that fits both lines AND minimises the width imbalance — that gives
 * the most visually balanced block.
 *
 * Returns `null` if no split can make both lines fit `maxWidth`.
 */
function pickSplit(font: opentype.Font, words: string[], maxWidth: number, size: number): [string, string] | null {
  if (words.length < 2) return null;
  let best: { line1: string; line2: string; imbalance: number } | null = null;
  for (let i = 1; i < words.length; i++) {
    const line1 = words.slice(0, i).join(" ");
    const line2 = words.slice(i).join(" ");
    const w1 = font.getAdvanceWidth(line1, size);
    const w2 = font.getAdvanceWidth(line2, size);
    if (w1 > maxWidth || w2 > maxWidth) continue;
    const imbalance = Math.abs(w1 - w2);
    if (!best || imbalance < best.imbalance) best = { line1, line2, imbalance };
  }
  return best ? [best.line1, best.line2] : null;
}

/**
 * Lay out the genre name: try to fit in one line at the largest size,
 * then two-line word-wrap, then step fontSize down. If even the smallest
 * size with a two-line wrap doesn't fit, we accept the overflow at the
 * smallest size rather than truncate — the frontend's `object-cover` in
 * the grid tile will soft-clip whatever runs past the edge.
 */
function layoutText(font: opentype.Font, text: string): { lines: string[]; fontSize: number } {
  const words = text.split(/\s+/).filter(Boolean);
  for (const size of TEXT_SIZE_STEPS) {
    const oneLine = font.getAdvanceWidth(text, size);
    if (oneLine <= TEXT_MAX_WIDTH) return { lines: [text], fontSize: size };
    if (TEXT_MAX_LINES >= 2) {
      const split = pickSplit(font, words, TEXT_MAX_WIDTH, size);
      if (split) return { lines: split, fontSize: size };
    }
  }
  const minSize = TEXT_SIZE_STEPS[TEXT_SIZE_STEPS.length - 1];
  if (TEXT_MAX_LINES >= 2 && words.length >= 2) {
    const mid = Math.ceil(words.length / 2);
    return { lines: [words.slice(0, mid).join(" "), words.slice(mid).join(" ")], fontSize: minSize };
  }
  return { lines: [text], fontSize: minSize };
}

/**
 * Render the genre name at TEXT_X/TEXT_TOP_Y onto `target`. Word-wraps
 * to TEXT_MAX_LINES, auto-shrinks for long names, colours by tile
 * luminance contrast, and drops a counter-coloured shadow underneath.
 */
async function drawGenreText(
  target: JimpInstance,
  text: string,
  color: [number, number, number],
  shadowColor: [number, number, number],
): Promise<void> {
  const font = await getFont();
  const { lines, fontSize } = layoutText(font, text);
  const lineHeight = Math.round(fontSize * TEXT_LINE_HEIGHT_FACTOR);

  // Ascender tells us how far above the baseline the glyphs reach. Using
  // the font metric means the very top of capital letters lands exactly
  // on TEXT_TOP_Y regardless of the chosen font size.
  const ascenderPx = (font.ascender / font.unitsPerEm) * fontSize;

  for (let i = 0; i < lines.length; i++) {
    const rendered = pathToTextCanvas(font, lines[i], fontSize, color);
    if (!rendered) continue;
    const baselineY = TEXT_TOP_Y + ascenderPx + i * lineHeight;
    const canvasTop = baselineY - rendered.baselineInCanvas;

    const shadow = buildShadow(rendered.canvas, shadowColor, TEXT_SHADOW_ALPHA, TEXT_SHADOW_BLUR);
    target.composite(
      shadow,
      Math.round(TEXT_X - 4 + TEXT_SHADOW_OFFSET_X),
      Math.round(canvasTop + TEXT_SHADOW_OFFSET_Y),
    );
    target.composite(rendered.canvas, Math.round(TEXT_X - 4), Math.round(canvasTop));
  }
}

// ─── Composition ────────────────────────────────────────────────────────

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/**
 * Composes a Spotify-style genre tile: a flat fill in the cover's average
 * colour, the genre name baked into the upper-left, and a rotated cover
 * thumbnail (sized {@link COVER_SIZE}) tucked into the lower-right (partially
 * clipped). Deterministic for a given input.
 *
 * @param displayName - Human genre label, e.g. `"Hip Hop"`.
 * @param coverBuffer - Representative cover, or `null` for a name-only tile.
 * @param tileColorHex - Flat-fill colour (the cover's average).
 * @returns A 512×512 JPEG buffer.
 */
export async function generateArtwork(
  displayName: string,
  coverBuffer: Buffer | null,
  tileColorHex: string,
): Promise<Buffer> {
  const [r, g, b] = hexToRgb(tileColorHex);

  // 1. Base: flat fill in the cover's average color.
  const img = new Jimp({ width: SIZE, height: SIZE, color: rgbaToInt(r, g, b, 255) }) as JimpInstance;

  // 2. Cover thumbnail: rotated, tucked into the lower-right with a
  //    deliberate off-canvas crop and a subtle drop shadow. Skipped if
  //    no cover was available for this genre. Rounded corners are applied
  //    before rotation — that also gives the thumb a real alpha channel,
  //    so `rotate()` fills the grown bounding box with transparency
  //    instead of edge-colour pixels.
  if (coverBuffer) {
    try {
      const thumb = (await Jimp.read(coverBuffer)) as JimpInstance;
      thumb.resize({ w: COVER_SIZE, h: COVER_SIZE });
      applyRoundedCorners(thumb, COVER_CORNER_RADIUS);
      thumb.rotate(COVER_ROTATION_DEG);

      // Drop shadow for the cover: solid-black version at reduced alpha,
      // gaussian-blurred, composited before the real cover goes on top.
      const coverShadow = buildShadow(thumb, [0, 0, 0], COVER_SHADOW_ALPHA, COVER_SHADOW_BLUR);
      const px = COVER_CENTER_X - thumb.bitmap.width / 2;
      const py = COVER_CENTER_Y - thumb.bitmap.height / 2;
      img.composite(coverShadow, Math.round(px) + COVER_SHADOW_OFFSET_X, Math.round(py) + COVER_SHADOW_OFFSET_Y);
      img.composite(thumb, Math.round(px), Math.round(py));
    } catch (error) {
      // Decode failure → keep tile without the thumb; not a fatal error.
      log.deviation(
        {
          component: "GenreArtwork",
          errorCode: "MC-SYS-0001",
          operation: "decode_cover_thumbnail",
          outcome: "tile_without_thumbnail",
        },
        error,
      );
    }
  }

  // 3. Genre name, upper-left. Colour decided by tile luminance so the
  //    text stays legible on both light and dark fills; a counter-coloured
  //    drop shadow adds safety margin around the luminance cut-off.
  //    Word-wraps to TEXT_MAX_LINES and auto-shrinks for long names.
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const textColor: [number, number, number] = luminance > 0.6 ? [0, 0, 0] : [255, 255, 255];
  const shadowColor: [number, number, number] = luminance > 0.6 ? [255, 255, 255] : [0, 0, 0];
  await drawGenreText(img, displayName.toUpperCase(), textColor, shadowColor);

  // 4. Encode.
  return img.getBuffer("image/jpeg", { quality: JPEG_QUALITY });
}
