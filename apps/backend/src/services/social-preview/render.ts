import { CARD_RADIUS_DEFAULT, raisedControlRadiusPx, SOCIAL_PREVIEW, sampleAccentFromRgba } from "@musiccloud/shared";
import { intToRGBA, Jimp, type JimpInstance } from "jimp";
import type opentype from "opentype.js";
import { applyRoundedCorners } from "../../lib/artwork-effects.js";
import { pathToTextCanvas } from "../../lib/artwork-text.js";

export interface PreviewContent {
  kind: "track" | "album" | "artist";
  title: string;
  artist?: string;
}

export interface RenderInput extends PreviewContent {
  artwork?: Uint8Array;
}

const { width, height, mime } = SOCIAL_PREVIEW;
const margin = 44;
const artworkSize = height - 2 * margin;
const coverRadius = Math.min(5, raisedControlRadiusPx(CARD_RADIUS_DEFAULT));
const labelRadiusRatio = 0.34;
const logoOutline = 2;
const logoWidth = 290;
const jpegQuality = 90;
const trackTitleSizes = [76, 66, 56, 46, 40];
const otherTitleSizes = [86, ...trackTitleSizes];

/** Measure the actual glyphs. Prefer whole words, breaking a long token only at the minimum size. */
export function fitText(font: opentype.Font, input: string, sizes: number[], maxLines: number, columnWidth: number) {
  const text = input.trim().replace(/\s+/gu, " ").normalize("NFC");
  for (const size of sizes) {
    const fits = (value: string) => font.getAdvanceWidth(value, size) <= columnWidth;
    const lines: string[] = [];
    let line = "";
    for (const word of text.split(" ")) {
      const candidate = line ? `${line} ${word}` : word;
      if (fits(candidate)) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = word;
      if (lines.length === maxLines || !fits(word)) break;
    }
    if (lines.length < maxLines && fits(line)) return { size, lines: [...lines, line] };
  }

  const size = sizes[sizes.length - 1];
  const lines = [""];
  const segments = new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text);
  for (const { segment } of segments) {
    const index = lines.length - 1;
    const suffix = lines.length === maxLines ? "…" : "";
    if (font.getAdvanceWidth(lines[index] + segment + suffix, size) <= columnWidth) {
      lines[index] += segment;
    } else if (suffix) {
      lines[index] = lines[index].trimEnd() + suffix;
      break;
    } else {
      lines.push(segment.trimStart());
    }
  }
  return { size, lines };
}

/** The exposed arc has a bevel, lead-in bands and a sheen across the grooves. */
function vinyl(size: number): JimpInstance {
  const disc = new Jimp({ width: size, height: size, color: 0 });
  const radius = size / 2;
  const data = disc.bitmap.data;
  disc.scan((x, y, i) => {
    const dx = x + 0.5 - radius;
    const dy = y + 0.5 - radius;
    const r = Math.hypot(dx, dy);
    const edge = radius - r;
    if (edge < 0 || r < radius * 0.03) return;
    const label = r < radius * labelRadiusRatio;
    const angle = Math.atan2(dy, dx);
    const sheen = Math.cos(2 * angle + 0.65) ** 10;
    const band = edge < 7 || edge % 36 < 2;
    const grooves = band ? 0 : (1 + Math.cos(r * 2.2)) * (4 + 8 * sheen);
    const value = edge < 1.6 ? 65 + sheen * 90 : 12 + 67 * sheen + grooves;
    data[i] = label ? 48 + dy * 0.4 : value;
    data[i + 1] = label ? 170 + dx * 0.6 : value + 2;
    data[i + 2] = label ? 212 - dy * 0.4 : value + 6;
    data[i + 3] = Math.round(255 * Math.min(edge, 1));
  });
  return disc;
}

/** Project the bottom edge onto the table. The penumbra widens as the shadow recedes to the right. */
function drawTableShadow(scene: JimpInstance, x: number, base: number, sleeveWidth: number) {
  const data = scene.bitmap.data;
  const reach = Math.min(23, sleeveWidth * 0.045);
  const back = Math.ceil(3 * reach);
  scene.scan(0, base - back, scene.width, back + 12, (px, py, i) => {
    const depth = base - py - 0.5;
    const behind = Math.max(0, depth);
    const left = x + behind * 3.5;
    const outside = Math.max(0, left - px, px - left - sleeveWidth);
    const blur = 10 + behind * 2.8;
    const fade = depth / (depth > 0 ? reach : 4);
    const light = 1 - 0.54 * Math.exp(-((outside / blur) ** 2 + fade ** 2));
    for (let channel = 0; channel < 3; channel++) data[i + channel] = Math.round(data[i + channel] * light);
  });
}

function placeArtwork(scene: JimpInstance, cover: JimpInstance, showRecord: boolean): number {
  const x = Math.round((height - cover.width) / 2);
  const y = Math.round((height - cover.height) / 2);
  const diameter = showRecord ? Math.round(Math.min(cover.width, cover.height) * 0.96) : 0;
  // Keep the spindle behind the sleeve and reveal the outer fifth of the label radius.
  const overhang = Math.round((diameter / 2) * (1 - 0.8 * labelRadiusRatio));
  drawTableShadow(scene, x, y + cover.height, cover.width);
  if (diameter) {
    scene.composite(vinyl(diameter), x + cover.width + overhang - diameter, Math.round((height - diameter) / 2));
  }
  applyRoundedCorners(cover, coverRadius);
  scene.composite(cover, x, y);
  return Math.max(height, x + cover.width + overhang + margin);
}

/** Dilate the wordmark alpha by two output pixels, including the inner edges of the lettering. */
export function outlineWordmark(logo: JimpInstance): JimpInstance {
  const outline = new Jimp({ width: logo.width + 2 * logoOutline, height: logo.height + 2 * logoOutline, color: 0 });
  const data = outline.bitmap.data;
  logo.scan((x, y, i) => {
    const alpha = logo.bitmap.data[i + 3];
    if (!alpha) return;
    for (let dy = -logoOutline; dy <= logoOutline; dy++) {
      for (let dx = -logoOutline; dx <= logoOutline; dx++) {
        if (dx * dx + dy * dy > logoOutline * logoOutline) continue;
        const offset = ((y + logoOutline + dy) * outline.width + x + logoOutline + dx) * 4 + 3;
        data[offset] = Math.max(data[offset], alpha);
      }
    }
  });
  outline.composite(logo, logoOutline, logoOutline);
  return outline;
}

/** Light the artwork side with the same accent the share page samples. Keep the text side dark. */
function background(art: JimpInstance): JimpInstance {
  const sample = art.clone().resize({ w: 64, h: 64 });
  const { accent, avgRgb } = sampleAccentFromRgba(sample.bitmap.data, 64 * 64);
  const { r, g, b } = accent
    ? intToRGBA(Number.parseInt(`${accent.base.slice(1)}ff`, 16))
    : { r: avgRgb[0], g: avgRgb[1], b: avgRgb[2] };
  const scene = new Jimp({ width, height, color: 0x0b0c11ff });
  const data = scene.bitmap.data;
  scene.scan((x, y, i) => {
    const dx = (x - height * 0.4) / height;
    const dy = (y - height * 0.32) / height;
    const light = 0.58 * Math.exp(-1.35 * (dx * dx + dy * dy));
    data[i] += r * light;
    data[i + 1] += g * light;
    data[i + 2] += b * light;
  });
  return scene;
}

/** Composite the full source image, preserving both its edges and its aspect ratio. */
export async function renderPreview(input: RenderInput, font: opentype.Font, wordmark: Buffer) {
  let art: JimpInstance | undefined;
  if (input.artwork) {
    try {
      const decoded = await Jimp.read(Buffer.from(input.artwork));
      decoded.scaleToFit({ w: artworkSize, h: artworkSize });
      art = decoded as JimpInstance;
    } catch {
      // The caller records the deviation and prevents caching this transient result.
    }
  }
  const cover = art ?? vinyl(artworkSize);
  const scene = background(cover);
  const textLeft = art ? placeArtwork(scene, art, input.kind !== "artist") : height;
  if (!art) scene.composite(cover, margin, margin);
  const columnWidth = width - textLeft - margin;

  const title = fitText(font, input.title, input.kind === "track" ? trackTitleSizes : otherTitleSizes, 3, columnWidth);
  const byline = input.artist ? fitText(font, input.artist, [48, 42, 36, 32], 2, columnWidth) : null;
  const titleHeight = title.size * title.lines.length;
  const artistHeight = byline ? byline.lines.length * byline.size + 20 : 0;
  let y = Math.round((height - titleHeight - artistHeight) / 2);
  const draw = (line: string, size: number, top: number, color: [number, number, number]) => {
    const text = pathToTextCanvas(font, line, size, color);
    if (text) scene.composite(text.canvas, textLeft - 4, Math.round(top + 0.82 * size - text.baselineInCanvas));
  };
  draw(input.kind.toUpperCase(), 28, margin, [192, 198, 208]);
  for (const line of title.lines) {
    draw(line, title.size, y, [255, 255, 255]);
    y += title.size;
  }
  if (byline) {
    y += 20;
    for (const line of byline.lines) {
      draw(line, byline.size, y, [211, 214, 223]);
      y += byline.size;
    }
  }

  const logo = (await Jimp.read(wordmark)) as JimpInstance;
  logo.resize({ w: logoWidth });
  scene.composite(outlineWordmark(logo), textLeft - logoOutline, height - margin - logo.height - logoOutline);
  return { jpeg: await scene.getBuffer(mime, { quality: jpegQuality }), usedArtwork: !!art };
}
