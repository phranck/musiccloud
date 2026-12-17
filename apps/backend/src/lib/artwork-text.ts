/** Shared OpenType rasterizer for genre artwork and social previews. */
import path from "node:path";
import { Jimp, type JimpInstance } from "jimp";
import type opentype from "opentype.js";

// `__dirname` after tsup bundling is `apps/backend/dist/`; the
// `copy-jimp-fonts.mjs` build step writes the WOFF into
// `apps/backend/dist/fonts/` so this path resolves at runtime in both
// dev (tsup --watch) and Zerops production.
type ArtworkFont = "RobotoCondensed-Bold.woff" | "RobotoCondensed-Preview.woff";
const fonts = new Map<ArtworkFont, Promise<opentype.Font>>();

/** Load on first use. The worker uses extended lettering, while genre tiles keep their original font. */
export function getFont(name: ArtworkFont = "RobotoCondensed-Bold.woff"): Promise<opentype.Font> {
  const cached = fonts.get(name);
  if (cached) return cached;
  const font = import("opentype.js").then((mod) => (mod.default ?? mod).load(path.join(__dirname, "fonts", name)));
  fonts.set(name, font);
  return font;
}

// ─── Path → edge-list → scanline fill ────────────────────────────────────

interface Edge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const CURVE_STEPS = 12;

function flattenCommands(commands: opentype.PathCommand[]): Edge[] {
  const edges: Edge[] = [];
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;

  for (const cmd of commands) {
    if (cmd.type === "M") {
      cx = cmd.x;
      cy = cmd.y;
      sx = cmd.x;
      sy = cmd.y;
    } else if (cmd.type === "L") {
      edges.push({ x1: cx, y1: cy, x2: cmd.x, y2: cmd.y });
      cx = cmd.x;
      cy = cmd.y;
    } else if (cmd.type === "Q") {
      let px = cx;
      let py = cy;
      for (let i = 1; i <= CURVE_STEPS; i++) {
        const t = i / CURVE_STEPS;
        const u = 1 - t;
        const nx = u * u * cx + 2 * u * t * cmd.x1 + t * t * cmd.x;
        const ny = u * u * cy + 2 * u * t * cmd.y1 + t * t * cmd.y;
        edges.push({ x1: px, y1: py, x2: nx, y2: ny });
        px = nx;
        py = ny;
      }
      cx = cmd.x;
      cy = cmd.y;
    } else if (cmd.type === "C") {
      let px = cx;
      let py = cy;
      for (let i = 1; i <= CURVE_STEPS; i++) {
        const t = i / CURVE_STEPS;
        const u = 1 - t;
        const nx = u * u * u * cx + 3 * u * u * t * cmd.x1 + 3 * u * t * t * cmd.x2 + t * t * t * cmd.x;
        const ny = u * u * u * cy + 3 * u * u * t * cmd.y1 + 3 * u * t * t * cmd.y2 + t * t * t * cmd.y;
        edges.push({ x1: px, y1: py, x2: nx, y2: ny });
        px = nx;
        py = ny;
      }
      cx = cmd.x;
      cy = cmd.y;
    } else if (cmd.type === "Z") {
      if (cx !== sx || cy !== sy) edges.push({ x1: cx, y1: cy, x2: sx, y2: sy });
      cx = sx;
      cy = sy;
    }
  }
  return edges;
}

/**
 * Supersampled scanline polygon fill.
 *
 * For each pixel row, sample at `SAMPLES_PER_PIXEL` sub-rows and count how
 * many are inside the path. The resulting 0-1 coverage value drives the
 * alpha channel of a white pixel — that's the anti-aliasing.
 *
 * Fast enough for one artwork per genre: ~512 rows × ~200 edges × 4
 * samples is well under 10 ms on modern hardware.
 */
const SAMPLES_PER_PIXEL = 4;

function fillPath(img: JimpInstance, edges: Edge[], color: [number, number, number]): void {
  const w = img.bitmap.width;
  const h = img.bitmap.height;

  let minY = h;
  let maxY = 0;
  for (const e of edges) {
    const loY = Math.min(e.y1, e.y2);
    const hiY = Math.max(e.y1, e.y2);
    if (loY < minY) minY = loY;
    if (hiY > maxY) maxY = hiY;
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(h - 1, Math.ceil(maxY));

  for (let y = y0; y <= y1; y++) {
    // For each column x, count samples inside the path.
    const coverage = new Float32Array(w);

    for (let s = 0; s < SAMPLES_PER_PIXEL; s++) {
      const yRow = y + (s + 0.5) / SAMPLES_PER_PIXEL;
      const xs: number[] = [];
      for (const e of edges) {
        if (e.y1 === e.y2) continue;
        const below1 = e.y1 > yRow;
        const below2 = e.y2 > yRow;
        if (below1 === below2) continue;
        const x = e.x1 + ((yRow - e.y1) / (e.y2 - e.y1)) * (e.x2 - e.x1);
        xs.push(x);
      }
      xs.sort((a, b) => a - b);

      for (let i = 0; i + 1 < xs.length; i += 2) {
        const xStart = Math.max(0, xs[i]);
        const xEnd = Math.min(w, xs[i + 1]);
        const startCol = Math.floor(xStart);
        const endCol = Math.min(w - 1, Math.floor(xEnd));
        if (startCol > endCol) continue;
        // Partial coverage for the start and end columns, full for the rest.
        coverage[startCol] += (Math.min(startCol + 1, xEnd) - xStart) / SAMPLES_PER_PIXEL;
        if (endCol > startCol) {
          for (let col = startCol + 1; col < endCol; col++) coverage[col] += 1 / SAMPLES_PER_PIXEL;
          coverage[endCol] += (xEnd - endCol) / SAMPLES_PER_PIXEL;
        }
      }
    }

    for (let x = 0; x < w; x++) {
      const c = coverage[x];
      if (c <= 0) continue;
      const a = Math.min(255, Math.round(c * 255));
      const idx = (y * w + x) * 4;
      const prevA = img.bitmap.data[idx + 3];
      if (a <= prevA) continue;
      img.bitmap.data[idx] = color[0];
      img.bitmap.data[idx + 1] = color[1];
      img.bitmap.data[idx + 2] = color[2];
      img.bitmap.data[idx + 3] = a;
    }
  }
}

export function pathToTextCanvas(
  font: opentype.Font,
  text: string,
  fontSize: number,
  color: [number, number, number],
): { canvas: JimpInstance; baselineInCanvas: number } | null {
  const otPath = font.getPath(text, 0, 0, fontSize);
  const edges = flattenCommands(otPath.commands);
  if (edges.length === 0) return null;

  const bb = otPath.getBoundingBox();
  const padding = 4;
  const canvasW = Math.max(1, Math.ceil(bb.x2 - bb.x1) + padding * 2);
  const canvasH = Math.max(1, Math.ceil(bb.y2 - bb.y1) + padding * 2);

  const dx = padding - bb.x1;
  const dy = padding - bb.y1;
  for (const e of edges) {
    e.x1 += dx;
    e.y1 += dy;
    e.x2 += dx;
    e.y2 += dy;
  }

  const canvas = new Jimp({ width: canvasW, height: canvasH, color: 0 }) as JimpInstance;
  fillPath(canvas, edges, color);
  return { canvas, baselineInCanvas: dy };
}
