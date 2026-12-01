/**
 * Snow falling across the landing page's sky in three depth layers, drawn on
 * a 2D canvas. A nearer layer has fewer, larger and softer flakes that fall
 * faster and drift further with the wind, which gives the fall its depth.
 */

import { centeredRandom, type RandomSource, type Range, randomInRange } from "./seededRandom";

/** One depth layer of the snowfall. */
interface SnowLayer {
  /** Flakes in a viewport of {@link REFERENCE_AREA} square pixels. */
  readonly count: number;
  /** Flake diameter in pixels. */
  readonly size: Range;
  /** Falling speed in pixels per second. */
  readonly speed: Range;
  /** Flake opacity, `0` to `1`. */
  readonly opacity: Range;
  /** Share of a flake's radius that fades out; higher is fluffier. */
  readonly softness: number;
  /** How strongly the layer follows the wind and sways, `0` to `1`; the nearest layer is `1`. */
  readonly depth: number;
}

/** The depth layers, far to near. */
const SNOW_LAYERS: readonly SnowLayer[] = [
  { count: 110, size: [2.6, 4], speed: [14, 24], opacity: [0.45, 0.7], softness: 0.5, depth: 0.35 },
  { count: 55, size: [5, 8], speed: [28, 44], opacity: [0.7, 0.95], softness: 0.6, depth: 0.65 },
  { count: 12, size: [13, 22], speed: [60, 85], opacity: [0.4, 0.6], softness: 0.9, depth: 1 },
];

/** Viewport area in square pixels the layer counts are tuned for. */
const REFERENCE_AREA = 1100 * 600;

/** Most flakes per layer on a large screen, as a multiple of the layer count. */
const MAX_DENSITY_FACTOR = 2.5;

/** Distinct flake shapes drawn once per layer and reused, rotated, by every flake. */
const SPRITES_PER_LAYER = 12;

/** Edge length of a flake sprite in pixels. */
const SPRITE_PIXELS = 48;

/** Fewest overlapping soft discs that make up a flake. */
const MIN_FLAKE_LOBES = 3;

/** Additional lobes a flake may have on top of {@link MIN_FLAKE_LOBES}. */
const EXTRA_FLAKE_LOBES = 3;

/** How far a lobe's center may sit from the sprite's center, as a share of half the sprite. */
const LOBE_OFFSET_SHARE = 0.25;

/** Radius of a lobe, as a share of half the sprite. */
const LOBE_RADIUS_SHARE: Range = [0.62, 0.75];

/** Opacity of a lobe where its fade begins. */
const LOBE_SHOULDER_OPACITY = 0.75;

/** Steady wind drift in pixels per second. */
const WIND_BASE = 8;

/** Gusts of the wind: strength in pixels per second, period in seconds and phase in radians. */
const WIND_GUSTS = [
  { strength: 12, period: 6.5, phase: 0 },
  { strength: 7, period: 2.1, phase: 1.3 },
  { strength: 3, period: 0.9, phase: 0.4 },
] as const;

/** Least sideways sway of a flake in pixels. */
const MIN_SWAY = 4;

/** Additional sway of a flake in the nearest layer, in pixels. */
const DEPTH_SWAY = 10;

/** Range of a flake's sway rate, in radians per second. */
const SWAY_RATE: Range = [0.6, 1.8];

/** Spread of a flake's spin, in radians per second to either side. */
const SPIN_SPREAD = 1.6;

/** One falling flake. */
interface Flake {
  /** The layer it belongs to. */
  readonly layer: SnowLayer;
  /** The prerendered shape it draws. */
  readonly sprite: CanvasImageSource;
  /** Horizontal position in pixels, before the sway. */
  x: number;
  /** Vertical position in pixels. */
  y: number;
  /** Diameter in pixels. */
  readonly size: number;
  /** Falling speed in pixels per second. */
  readonly speed: number;
  /** Opacity, `0` to `1`. */
  readonly opacity: number;
  /** Sideways sway in pixels. */
  readonly swayAmplitude: number;
  /** Sway rate in radians per second. */
  readonly swayRate: number;
  /** Phase of the sway in radians. */
  readonly phase: number;
  /** Rotation in radians. */
  rotation: number;
  /** Spin in radians per second. */
  readonly spin: number;
}

/**
 * The wind across the whole sky: a steady drift with slow gusts.
 *
 * @param seconds - Time since the snowfall started.
 * @returns Horizontal wind in pixels per second; positive blows to the right.
 */
function windAt(seconds: number): number {
  return WIND_GUSTS.reduce(
    (wind, gust) => wind + gust.strength * Math.sin(seconds / gust.period + gust.phase),
    WIND_BASE,
  );
}

/**
 * Draws a fluffy, irregular flake: a few overlapping soft discs rather than one hard dot.
 *
 * @param random - The snowfall's random source.
 * @param softness - The layer's softness.
 * @returns A canvas holding the white flake on transparency.
 */
function drawFlakeSprite(random: RandomSource, softness: number): HTMLCanvasElement {
  const sprite = document.createElement("canvas");
  sprite.width = SPRITE_PIXELS;
  sprite.height = SPRITE_PIXELS;
  const context = sprite.getContext("2d");
  if (!context) return sprite;
  const center = SPRITE_PIXELS / 2;
  const lobes = MIN_FLAKE_LOBES + Math.floor(random() * EXTRA_FLAKE_LOBES);
  for (let lobe = 0; lobe < lobes; lobe++) {
    const angle = random() * 2 * Math.PI;
    const offset = random() * center * LOBE_OFFSET_SHARE;
    const x = center + Math.cos(angle) * offset;
    const y = center + Math.sin(angle) * offset;
    const radius = center * randomInRange(random, LOBE_RADIUS_SHARE);
    const disc = context.createRadialGradient(x, y, 0, x, y, radius);
    disc.addColorStop(0, "rgb(255 255 255 / 1)");
    disc.addColorStop(1 - softness, `rgb(255 255 255 / ${LOBE_SHOULDER_OPACITY})`);
    disc.addColorStop(1, "rgb(255 255 255 / 0)");
    context.fillStyle = disc;
    context.beginPath();
    context.arc(x, y, radius, 0, 2 * Math.PI);
    context.fill();
  }
  return sprite;
}

/**
 * The falling snow: owns the flakes, advances them and draws them.
 * The caller owns the canvas, its size and the frame clock.
 */
export class Snowfall {
  /** Every flake of every layer, far layers first, so near flakes draw on top. */
  private readonly flakes: Flake[] = [];

  /** Width of the sky in CSS pixels. */
  private width = 0;

  /** Height of the sky in CSS pixels. */
  private height = 0;

  /**
   * Creates the flakes for a sky of the given size. The flake count follows
   * the sky's area, so a phone gets fewer flakes than a large monitor.
   *
   * @param random - The source of every flake's shape, place and motion.
   * @param width - Sky width in CSS pixels.
   * @param height - Sky height in CSS pixels.
   */
  constructor(
    private readonly random: RandomSource,
    width: number,
    height: number,
  ) {
    this.width = width;
    this.height = height;
    const density = Math.min(MAX_DENSITY_FACTOR, (width * height) / REFERENCE_AREA);
    for (const layer of SNOW_LAYERS) {
      const sprites = Array.from({ length: SPRITES_PER_LAYER }, () => drawFlakeSprite(random, layer.softness));
      const count = Math.round(layer.count * density);
      for (let index = 0; index < count; index++) {
        this.flakes.push({
          layer,
          sprite: sprites[Math.floor(random() * sprites.length)],
          x: random() * width,
          y: random() * height,
          size: randomInRange(random, layer.size),
          speed: randomInRange(random, layer.speed),
          opacity: randomInRange(random, layer.opacity),
          swayAmplitude: MIN_SWAY + random() * DEPTH_SWAY * layer.depth,
          swayRate: randomInRange(random, SWAY_RATE),
          phase: random() * 2 * Math.PI,
          rotation: random() * 2 * Math.PI,
          spin: centeredRandom(random) * SPIN_SPREAD,
        });
      }
    }
  }

  /**
   * Follows a resized sky. Flakes keep falling where they are and wrap at the new edges.
   *
   * @param width - Sky width in CSS pixels.
   * @param height - Sky height in CSS pixels.
   */
  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  /**
   * Advances every flake and draws the frame.
   *
   * @param context - The sky's 2D context, scaled to CSS pixels.
   * @param seconds - Time since the snowfall started, which drives wind and sway.
   * @param stepSeconds - Time since the last frame; the caller caps it, so a backgrounded tab does not jump.
   */
  render(context: CanvasRenderingContext2D, seconds: number, stepSeconds: number): void {
    const wind = windAt(seconds);
    for (const flake of this.flakes) {
      flake.y += flake.speed * stepSeconds;
      flake.x += wind * flake.layer.depth * stepSeconds;
      flake.rotation += flake.spin * stepSeconds;
      const margin = flake.size + flake.swayAmplitude;
      if (flake.y > this.height + margin) {
        flake.y = -margin;
        flake.x = this.random() * this.width;
      }
      if (flake.x > this.width + margin) flake.x -= this.width + 2 * margin;
      if (flake.x < -margin) flake.x += this.width + 2 * margin;
      const sway = Math.sin(seconds * flake.swayRate + flake.phase) * flake.swayAmplitude;
      context.save();
      context.globalAlpha = flake.opacity;
      context.translate(flake.x + sway, flake.y);
      context.rotate(flake.rotation);
      context.drawImage(flake.sprite, -flake.size / 2, -flake.size / 2, flake.size, flake.size);
      context.restore();
    }
  }
}
