/**
 * Geometry of the fir garland, its fairy lights and its gold stars around the
 * search pill. Everything here is pure: it takes the pill's measured size and
 * returns path data that `ChristmasPillDecoration` renders as SVG.
 *
 * The garland is thousands of short needle strokes. They are collected into
 * one path per color, so the browser draws a handful of paths, not thousands
 * of elements.
 */

import { type ContourPoint, samplePillContour } from "./pillContour";
import { centeredRandom, type RandomSource, type Range, randomInRange, seededRandom } from "./seededRandom";

/** Needle colors, from deep shade to lit fir green. */
const NEEDLE_GREENS = ["#143620", "#1b4529", "#235532", "#2c663b", "#367545", "#1f4a2c"] as const;

/** Light needle colors where the sprig catches light. */
const NEEDLE_HIGHLIGHTS = ["#4c8c55", "#5f9f64"] as const;

/** Index into {@link NEEDLE_GREENS} of the green the sprig tips use. */
const TIP_GREEN_INDEX = 3;

/** Bark brown of the sprig stems. */
const STEM_COLOR = "#4a3220";

/** Stroke width of a needle in pixels. */
export const NEEDLE_STROKE_WIDTH = 1.25;

/** Stroke width of a stem in pixels. */
export const STEM_STROKE_WIDTH = 1.3;

/** Share of needles drawn in a highlight color. */
const HIGHLIGHT_SHARE = 0.12;

/** Distance between two needle pairs along a stem, in pixels. */
const NEEDLE_SPACING = 1.9;

/** How far a needle points away from the stem, in radians: the base angle and its random spread. */
const NEEDLE_ANGLE: Range = [0.85, 1.25];

/** Needle length at the stem's base, in pixels, before the taper. */
const NEEDLE_LENGTH: Range = [6.5, 10];

/** Share of the needle length lost from the stem's base to its tip. */
const NEEDLE_TAPER = 0.55;

/** Number of short needles fanning out of a sprig's tip. */
const TIP_NEEDLE_COUNT = 3;

/** Length of a tip needle in pixels. */
const TIP_NEEDLE_LENGTH = 5;

/** Spread of the tip needles around the stem direction, in radians. */
const TIP_NEEDLE_SPREAD = 0.7;

/** Maximum sideways bend of a stem, as a share of its length. */
const STEM_BEND = 0.5;

/** Distance of the garland's center line outside the pill edge, in pixels. */
const GARLAND_OFFSET = 5;

/** Seed of the garland's random draw, so it looks the same on every visit. */
const GARLAND_SEED = 7;

/** Distance between two sprig anchors along the contour, in pixels. */
const SPRIG_ANCHOR_STEP = 6;

/** Sprigs started at every anchor. */
const SPRIGS_PER_ANCHOR = 2;

/** How far a sprig's base scatters across the contour, in pixels. */
const SPRIG_SCATTER = 7;

/** Share of the scatter that falls inside the contour; the rest falls outside. */
const SPRIG_SCATTER_INWARD = 0.35;

/** How strongly sprigs lean away from the pill: the lowest lean and its random spread. */
const SPRIG_OUTWARD_LEAN: Range = [-0.5, 0.9];

/** Share of sprigs that point against the direction of the contour. */
const SPRIG_REVERSE_SHARE = 0.15;

/** Length of a sprig's stem in pixels. */
const SPRIG_LENGTH: Range = [13, 21];

/** Seed of the fairy lights' blink timing. */
const LIGHTS_SEED = 21;

/** Distance between two samples of the fairy-light wire, in pixels. */
const WIRE_STEP = 3;

/** Length of one wave of the fairy-light wire along the contour, in pixels. */
const WIRE_WAVELENGTH = 44;

/** How far the wire waves to either side of the contour, in pixels. */
const WIRE_AMPLITUDE = 4.5;

/** Range of the blink cycle's start offset, in seconds. */
const BULB_DELAY: Range = [0, 2.6];

/** Range of one blink cycle's duration, in seconds. */
const BULB_DURATION: Range = [1.8, 3.6];

/** Range of the start offset of a bulb's daytime glint, in seconds. */
const FLARE_DELAY: Range = [0, 3.2];

/** Ratio of a star's inner points to its outer points. */
const STAR_INNER_RATIO = 0.45;

/** Points of a gold star. */
const STAR_POINTS = 5;

/** Ratio of a glint's waist to its arm length. */
const GLINT_WAIST_RATIO = 0.22;

/** Scale of the satin bow at the top of the garland; `1` is the size its path data is drawn at. */
export const BOW_SCALE = 1.15;

/** Half the width of the satin bow's path data at scale `1`, from its knot to the tip of a loop. */
const BOW_HALF_SPAN_UNSCALED = 38;

/** Half the width of the satin bow as drawn, in pixels. */
export const BOW_HALF_SPAN = BOW_HALF_SPAN_UNSCALED * BOW_SCALE;

/** The two stars hanging from the pill's ends: inset from the end, thread length, radius and swing offset in seconds. */
export const HANGING_STARS = [
  { inset: 22, thread: 20, radius: 9, delay: 0 },
  { inset: 22, thread: 26, radius: 8, delay: -1.3 },
] as const;

/** Share of a hanging star's radius between the thread's end and the star's center. */
export const HANGING_STAR_DROP = 0.8;

/**
 * How far the hanging stars reach below the pill's bottom edge, in pixels,
 * rounded up. The landing page keeps this much room under the pill where the
 * content below is as wide as the pill.
 */
export const HANGING_STAR_REACH = Math.ceil(
  Math.max(...HANGING_STARS.map((star) => star.thread + star.radius * (1 + HANGING_STAR_DROP))),
);

/** Digits after the decimal point in generated path data. */
const PATH_PRECISION = 1;

/** One color's share of the garland: every stroke in that color as one path. */
export interface GarlandStroke {
  /** Stroke color. */
  readonly color: string;
  /** Stroke width in pixels: {@link STEM_STROKE_WIDTH} for stems, {@link NEEDLE_STROKE_WIDTH} for needles. */
  readonly strokeWidth: number;
  /** SVG path data of all the strokes, each a `M…L…` segment. */
  readonly path: string;
}

/** One bulb of the fairy lights. */
export interface FairyBulb {
  /** Horizontal center in pixels. */
  readonly x: number;
  /** Vertical center in pixels. */
  readonly y: number;
  /** Rotation of the bulb's long axis in degrees, so it hangs away from the wire. */
  readonly rotation: number;
  /** Start offset of its blink cycle in seconds; negative, so it is already blinking on load. */
  readonly delay: number;
  /** Duration of one blink cycle in seconds. */
  readonly duration: number;
  /** Start offset of its daytime glint in seconds. */
  readonly flareDelay: number;
}

/** Everything the garland draws, for one pill size. */
export interface GarlandGeometry {
  /** The needles and stems, one entry per color. */
  readonly strokes: readonly GarlandStroke[];
  /** SVG `points` of the fairy-light wire. */
  readonly wire: string;
  /** The bulbs on the wire. */
  readonly bulbs: readonly FairyBulb[];
}

/** Formats a coordinate for path data. */
function format(value: number): string {
  return value.toFixed(PATH_PRECISION);
}

/** Collects stroke segments per color, so the garland becomes one path per color. */
class StrokeBuckets {
  /** Segments per color, in the order the colors first appear. */
  private readonly segments = new Map<string, string[]>();

  /**
   * Adds a straight stroke.
   *
   * @param color - The stroke color, which decides the bucket.
   * @param fromX - Start, horizontal.
   * @param fromY - Start, vertical.
   * @param toX - End, horizontal.
   * @param toY - End, vertical.
   */
  add(color: string, fromX: number, fromY: number, toX: number, toY: number): void {
    const bucket = this.segments.get(color) ?? [];
    bucket.push(`M${format(fromX)} ${format(fromY)}L${format(toX)} ${format(toY)}`);
    this.segments.set(color, bucket);
  }

  /**
   * Returns one stroke per color.
   *
   * @returns The strokes, stems with {@link STEM_STROKE_WIDTH} and needles with {@link NEEDLE_STROKE_WIDTH}.
   */
  toStrokes(): GarlandStroke[] {
    return [...this.segments].map(([color, segments]) => ({
      color,
      strokeWidth: color === STEM_COLOR ? STEM_STROKE_WIDTH : NEEDLE_STROKE_WIDTH,
      path: segments.join(""),
    }));
  }
}

/**
 * Draws one fir sprig: a slightly bent stem with tapering needles on both sides
 * and a small fan of needles at the tip.
 *
 * @param buckets - Where the strokes go.
 * @param random - The garland's random source.
 * @param originX - Base of the stem, horizontal.
 * @param originY - Base of the stem, vertical.
 * @param angle - Direction the stem grows in, in radians.
 * @param length - Stem length in pixels.
 */
function drawSprig(
  buckets: StrokeBuckets,
  random: RandomSource,
  originX: number,
  originY: number,
  angle: number,
  length: number,
): void {
  const directionX = Math.cos(angle);
  const directionY = Math.sin(angle);
  const bend = centeredRandom(random) * STEM_BEND;
  const stemPoint = (progress: number): [number, number] => {
    const sideways = (bend * length * progress * progress) / 2;
    return [
      originX + directionX * length * progress - directionY * sideways,
      originY + directionY * length * progress + directionX * sideways,
    ];
  };
  const [tipX, tipY] = stemPoint(1);
  buckets.add(STEM_COLOR, originX, originY, tipX, tipY);
  const needlePairs = Math.round(length / NEEDLE_SPACING);
  for (let pair = 0; pair <= needlePairs; pair++) {
    const progress = pair / needlePairs;
    const [pointX, pointY] = stemPoint(progress);
    const taper = 1 - NEEDLE_TAPER * progress;
    for (const side of [-1, 1]) {
      const needleAngle = angle + side * randomInRange(random, NEEDLE_ANGLE);
      const needleLength = randomInRange(random, NEEDLE_LENGTH) * taper;
      const palette: readonly string[] = random() < HIGHLIGHT_SHARE ? NEEDLE_HIGHLIGHTS : NEEDLE_GREENS;
      const color = palette[Math.floor(random() * palette.length)];
      buckets.add(
        color,
        pointX,
        pointY,
        pointX + Math.cos(needleAngle) * needleLength,
        pointY + Math.sin(needleAngle) * needleLength,
      );
    }
  }
  for (let needle = 0; needle < TIP_NEEDLE_COUNT; needle++) {
    const needleAngle = angle + centeredRandom(random) * TIP_NEEDLE_SPREAD;
    buckets.add(
      NEEDLE_GREENS[TIP_GREEN_INDEX],
      tipX,
      tipY,
      tipX + Math.cos(needleAngle) * TIP_NEEDLE_LENGTH,
      tipY + Math.sin(needleAngle) * TIP_NEEDLE_LENGTH,
    );
  }
}

/**
 * Lays fir sprigs along the contour. Each sprig points along the contour with
 * an outward lean, and a few point backwards, so the garland looks bound
 * rather than combed.
 *
 * @param anchors - Contour samples {@link SPRIG_ANCHOR_STEP} pixels apart.
 * @returns The garland's strokes.
 */
function drawGreens(anchors: readonly ContourPoint[]): GarlandStroke[] {
  const random = seededRandom(GARLAND_SEED);
  const buckets = new StrokeBuckets();
  for (const anchor of anchors) {
    for (let sprig = 0; sprig < SPRIGS_PER_ANCHOR; sprig++) {
      const lift = (random() - SPRIG_SCATTER_INWARD) * SPRIG_SCATTER;
      const baseX = anchor.x + anchor.normalX * lift;
      const baseY = anchor.y + anchor.normalY * lift;
      const lean = SPRIG_OUTWARD_LEAN[0] + random() * (SPRIG_OUTWARD_LEAN[1] - SPRIG_OUTWARD_LEAN[0]);
      const heading = anchor.angle + (random() < SPRIG_REVERSE_SHARE ? Math.PI : 0);
      const angle = Math.atan2(Math.sin(heading) + anchor.normalY * lean, Math.cos(heading) + anchor.normalX * lean);
      drawSprig(buckets, random, baseX, baseY, angle, randomInRange(random, SPRIG_LENGTH));
    }
  }
  return buckets.toStrokes();
}

/**
 * Strings the fairy lights along the contour: a thin wire that waves across
 * the garland, with a bulb at every crest.
 *
 * @param wirePoints - Contour samples {@link WIRE_STEP} pixels apart.
 * @param length - The contour's full length.
 * @returns The wire's points and the bulbs.
 */
function drawLights(wirePoints: readonly ContourPoint[], length: number): Pick<GarlandGeometry, "wire" | "bulbs"> {
  const random = seededRandom(LIGHTS_SEED);
  const wire = wirePoints
    .map((point) => {
      const wave = Math.sin((point.distance / WIRE_WAVELENGTH) * 2 * Math.PI) * WIRE_AMPLITUDE;
      return `${format(point.x + point.normalX * wave)},${format(point.y + point.normalY * wave)}`;
    })
    .join(" ");
  const bulbs: FairyBulb[] = [];
  const firstCrest = WIRE_WAVELENGTH / 4;
  const crestSpacing = WIRE_WAVELENGTH / 2;
  for (let distance = firstCrest, crest = 0; distance < length; distance += crestSpacing, crest++) {
    const point = wirePoints[Math.min(wirePoints.length - 1, Math.round(distance / WIRE_STEP))];
    const side = crest % 2 === 0 ? 1 : -1;
    bulbs.push({
      x: point.x + point.normalX * WIRE_AMPLITUDE * side,
      y: point.y + point.normalY * WIRE_AMPLITUDE * side,
      rotation: (Math.atan2(point.normalY * side, point.normalX * side) * 180) / Math.PI + 90,
      delay: -randomInRange(random, BULB_DELAY),
      duration: randomInRange(random, BULB_DURATION),
      flareDelay: randomInRange(random, FLARE_DELAY),
    });
  }
  return { wire, bulbs };
}

/**
 * Builds the garland and its fairy lights for a pill of the given size.
 *
 * @param width - Pill width in pixels.
 * @param height - Pill height in pixels.
 * @returns The garland's strokes, the wire and the bulbs.
 */
export function buildGarland(width: number, height: number): GarlandGeometry {
  const anchors = samplePillContour(width, height, GARLAND_OFFSET, SPRIG_ANCHOR_STEP);
  const wire = samplePillContour(width, height, GARLAND_OFFSET, WIRE_STEP);
  return { strokes: drawGreens(anchors.points), ...drawLights(wire.points, wire.length) };
}

/**
 * The outline of a five-pointed star with its top point up.
 *
 * @param centerX - Horizontal center.
 * @param centerY - Vertical center.
 * @param radius - Distance of the outer points from the center.
 * @returns SVG `points` of the star polygon.
 */
export function starPoints(centerX: number, centerY: number, radius: number): string {
  const corners: string[] = [];
  for (let corner = 0; corner < STAR_POINTS * 2; corner++) {
    const cornerRadius = corner % 2 === 0 ? radius : radius * STAR_INNER_RATIO;
    const angle = -Math.PI / 2 + (corner * Math.PI) / STAR_POINTS;
    corners.push(
      `${format(centerX + Math.cos(angle) * cornerRadius)},${format(centerY + Math.sin(angle) * cornerRadius)}`,
    );
  }
  return corners.join(" ");
}

/**
 * A four-pointed glint, as light catches a bulb by day.
 *
 * @param centerX - Horizontal center.
 * @param centerY - Vertical center.
 * @param size - Length of each arm in pixels.
 * @returns SVG path data of the glint.
 */
export function glintPath(centerX: number, centerY: number, size: number): string {
  const waist = size * GLINT_WAIST_RATIO;
  const corners: [number, number][] = [
    [0, -size],
    [waist, -waist],
    [size, 0],
    [waist, waist],
    [0, size],
    [-waist, waist],
    [-size, 0],
    [-waist, -waist],
  ];
  return `${corners.map(([offsetX, offsetY], index) => `${index === 0 ? "M" : "L"}${format(centerX + offsetX)} ${format(centerY + offsetY)}`).join("")}Z`;
}
