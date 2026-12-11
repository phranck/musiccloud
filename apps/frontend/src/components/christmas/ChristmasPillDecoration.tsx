import { type AnimationEvent, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { type AdventCandle, buildAdventCandles, CANDLE_BODY_OVERLAP, CANDLE_WIDTH } from "./adventCandleGeometry";
import {
  BOW_SCALE,
  buildGarland,
  type FairyBulb,
  type GarlandGeometry,
  glintPath,
  HANGING_STAR_DROP,
  HANGING_STARS,
  starPoints,
} from "./garlandGeometry";
import { ARRIVAL_CLASS } from "./seasonArrival";

/** Props of {@link ChristmasPillDecoration}. */
export interface ChristmasPillDecorationProps {
  /** Number of lit Advent candles, `1` to `4`; the season rule decides it. */
  litCandles: number;
  /** Fades the decoration out, for the compact pill. Default `false`. */
  hidden?: boolean;
  /**
   * Whether the decoration fades in as the season arrives on a page that
   * already stands, `true` for that arrival only. `false`, the default, shows
   * it at once. A hidden decoration does not fade in, so `hidden` wins.
   */
  arriving?: boolean;
  /** Called once the arrival fade has finished, so the page can end the arrival. Absent by default. */
  onArrived?: () => void;
}

/** The pill's measured size in pixels. */
interface PillSize {
  /** Width in pixels. */
  readonly width: number;
  /** Height in pixels. */
  readonly height: number;
}

/** Wait after the last resize before the garland is laid out again, in milliseconds. */
const RESIZE_SETTLE_MS = 120;

/** Radius of the warm light a flame throws onto the glass behind it, in pixels. */
const CANDLELIGHT_RADIUS = 70;

/** How far above the candle's top the center of its light sits, in pixels. */
const CANDLELIGHT_LIFT = 14;

/** Radius of the bright halo right around a flame, in pixels. */
const FLAME_HALO_RADIUS = 22;

/** How far above the candle's top the flame halo's center sits, in pixels. */
const FLAME_HALO_LIFT = 13;

/** Corner radius of a candle body, in pixels. */
const CANDLE_CORNER_RADIUS = 2.5;

/** Vertical radius of the candle's top face, in pixels. */
const CANDLE_TOP_RADIUS = 2.2;

/** How much narrower the burned hollow in a lit candle's top is than the candle, in pixels per side. */
const CANDLE_HOLLOW_INSET = 2.2;

/** Length of a wick above the candle's top, in pixels. */
const WICK_LENGTH = 6;

/** Sideways lean of a wick, in pixels. */
const WICK_LEAN = 0.6;

/** Radius of a bulb's glow, in pixels. */
const BULB_GLOW_RADIUS = 11;

/** Horizontal radius of a bulb, in pixels. */
const BULB_RADIUS_X = 2.3;

/** Vertical radius of a bulb, in pixels. */
const BULB_RADIUS_Y = 3.3;

/** Arm length of a bulb's daytime glint, in pixels. */
const BULB_GLINT_SIZE = 7;

/** Gold stars tucked into the garland on the rounded ends: horizontal inset from the end, height and radius. */
const TUCKED_STARS = [
  { inset: 6, y: 18, radius: 5 },
  { inset: 6, y: 20, radius: 5 },
] as const;

/** Distance of the top-edge stars outside the outer candles, in pixels. */
const TOP_STAR_GAP = 58;

/** Height of the top-edge stars, in pixels above the pill. */
const TOP_STAR_Y = -10;

/** Radius of the top-edge stars, in pixels. */
const TOP_STAR_RADIUS = 5.5;

/** Height of the bow's knot, in pixels above the pill. */
const BOW_Y = -9;

/** Path data of the bow's left tail, mirrored for the right one, with the origin at the knot. */
const BOW_TAIL_PATH = "M-2 3 C-9 10 -20 14 -36 16 L-31 20 L-38 25 C-22 23 -9 16 2 5 Z";

/** Path data of the bow's left loop, mirrored for the right one. */
const BOW_LOOP_PATH = "M0 0 C-5 -16 -30 -23 -33 -9 C-35 2 -21 7 0 0 Z";

/** Path data of the shadow inside the bow's left loop. */
const BOW_LOOP_SHADE_PATH = "M0 0 C-8 -7 -20 -11 -25 -7 C-19 -5 -9 -2 0 0 Z";

/** Path data of the satin sheen along the bow's left loop, drawn as a stroke. */
const BOW_LOOP_SHINE_PATH = "M-4 -5 C-10 -14 -24 -18 -29 -11";

/** Path data of a candle flame, with the origin at the middle of the candle's top. */
const FLAME_PATH = "M0 -3 C-5.5 -7 -5 -14 0 -25 C5 -14 5.5 -7 0 -3 Z";

/**
 * Turns a React id into one that is valid inside an SVG `url(#…)` reference.
 *
 * @param reactId - The id from `useId`, which may contain colons or guillemets.
 * @returns The id with only letters, digits and dashes.
 */
function svgSafeId(reactId: string): string {
  return `mc-xmas-${reactId.replace(/[^a-zA-Z0-9]/g, "")}`;
}

/**
 * Measures the element's size and follows later resizes once they settle.
 * While `frozen`, resizes are ignored, so the garland is not rebuilt while
 * the pill animates into its compact width behind a fading decoration.
 *
 * @param frozen - Whether resizes are ignored.
 * @returns A ref for the measured element and its size, `null` before the first measurement.
 */
function useSettledSize(frozen: boolean) {
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState<PillSize | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || frozen) return;
    const measure = () => {
      const width = Math.round(element.clientWidth);
      const height = Math.round(element.clientHeight);
      setSize((previous) =>
        previous && previous.width === width && previous.height === height ? previous : { width, height },
      );
    };
    measure();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(measure, RESIZE_SETTLE_MS);
    });
    observer.observe(element);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [frozen]);
  return { ref, size };
}

/**
 * Defines the shared gradients of one decoration layer.
 *
 * @param props.id - Prefix that keeps the ids unique on the page.
 */
function Gradients({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={`${id}-ribbon`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f0485e" />
        <stop offset="0.45" stopColor="#c0152f" />
        <stop offset="1" stopColor="#6e0a1a" />
      </linearGradient>
      <linearGradient id={`${id}-gold`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#fff4b0" />
        <stop offset="0.4" stopColor="#f5c242" />
        <stop offset="1" stopColor="#a86a0c" />
      </linearGradient>
      <radialGradient id={`${id}-warm`}>
        <stop offset="0" stopColor="#ffd98a" stopOpacity="0.9" />
        <stop offset="0.35" stopColor="#ffb347" stopOpacity="0.45" />
        <stop offset="1" stopColor="#ff9a2e" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`${id}-candlelight`}>
        <stop offset="0" stopColor="#ffcf7a" stopOpacity="0.55" />
        <stop offset="0.5" stopColor="#ff9f3a" stopOpacity="0.16" />
        <stop offset="1" stopColor="#ff8a1e" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`${id}-flame`} cx="0.5" cy="0.75" r="0.7">
        <stop offset="0" stopColor="#fffbe6" />
        <stop offset="0.35" stopColor="#ffe27a" />
        <stop offset="0.75" stopColor="#ff9b2a" />
        <stop offset="1" stopColor="#ff5a10" stopOpacity="0" />
      </radialGradient>
      <linearGradient id={`${id}-candleshade`} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
        <stop offset="0.25" stopColor="#fff" stopOpacity="0.15" />
        <stop offset="0.7" stopColor="#000" stopOpacity="0" />
        <stop offset="1" stopColor="#000" stopOpacity="0.35" />
      </linearGradient>
    </defs>
  );
}

/**
 * A candle's body, wax drips, top face and wick. The flame is drawn on the
 * lively layer, so its flicker does not repaint the garland.
 *
 * @param props.candle - The candle to draw.
 * @param props.id - The layer's gradient prefix.
 */
function CandleBody({ candle, id }: { candle: AdventCandle; id: string }) {
  const left = candle.x - CANDLE_WIDTH / 2;
  const bodyHeight = candle.height + CANDLE_BODY_OVERLAP;
  return (
    <g className="mc-xmas-candle">
      <rect
        x={left}
        y={candle.top}
        width={CANDLE_WIDTH}
        height={bodyHeight}
        rx={CANDLE_CORNER_RADIUS}
        fill={candle.color}
      />
      <rect
        x={left}
        y={candle.top}
        width={CANDLE_WIDTH}
        height={bodyHeight}
        rx={CANDLE_CORNER_RADIUS}
        fill={`url(#${id}-candleshade)`}
      />
      {candle.drips.map((drip) => (
        <g key={drip.path}>
          <path d={drip.path} fill={candle.color} />
          <path d={drip.path} fill="rgba(255,255,255,.18)" stroke="rgba(0,0,0,.22)" strokeWidth={0.5} />
          <line
            x1={drip.highlightX}
            y1={drip.highlightTop}
            x2={drip.highlightX}
            y2={drip.highlightBottom}
            stroke="rgba(255,255,255,.55)"
            strokeWidth={0.6}
            strokeLinecap="round"
          />
        </g>
      ))}
      <ellipse
        cx={candle.x}
        cy={candle.top + 1}
        rx={CANDLE_WIDTH / 2}
        ry={CANDLE_TOP_RADIUS}
        fill={candle.color}
        stroke="rgba(255,255,255,.45)"
        strokeWidth={0.8}
      />
      {candle.lit && (
        <ellipse
          cx={candle.x}
          cy={candle.top + 1.2}
          rx={CANDLE_WIDTH / 2 - CANDLE_HOLLOW_INSET}
          ry={1.3}
          fill="rgba(0,0,0,.2)"
        />
      )}
      <line
        x1={candle.x}
        y1={candle.top}
        x2={candle.x + WICK_LEAN}
        y2={candle.top - WICK_LENGTH}
        stroke={candle.lit ? "#2a1a10" : "#3a2a1e"}
        strokeWidth={1.3}
        strokeLinecap="round"
      />
    </g>
  );
}

/**
 * A burning candle's flame with its halo and blue core.
 *
 * @param props.candle - A lit candle.
 * @param props.id - The layer's gradient prefix.
 */
function CandleFlame({ candle, id }: { candle: AdventCandle; id: string }) {
  const timing = { animationDelay: `${candle.flameDelay.toFixed(2)}s` };
  return (
    <g>
      <circle
        className="mc-xmas-glow"
        cx={candle.x}
        cy={candle.top - FLAME_HALO_LIFT}
        r={FLAME_HALO_RADIUS}
        fill={`url(#${id}-warm)`}
        style={timing}
      />
      <g transform={`translate(${candle.x} ${candle.top})`}>
        <path
          className="mc-xmas-flame"
          d={FLAME_PATH}
          fill={`url(#${id}-flame)`}
          style={{ ...timing, animationDuration: `${candle.flameDuration.toFixed(2)}s` }}
        />
        <ellipse cx={0} cy={-6} rx={1.6} ry={2.6} fill="#7fb0ff" opacity={0.55} />
      </g>
    </g>
  );
}

/**
 * One fairy-light bulb: a warm glow for the night, an opaque halo and golden
 * rim for the day, and a glint that flashes by day. The stylesheet blends
 * between night and day with `--g-dayness`.
 *
 * @param props.bulb - The bulb to draw.
 * @param props.id - The layer's gradient prefix.
 */
function Bulb({ bulb, id }: { bulb: FairyBulb; id: string }) {
  return (
    <>
      <g
        className="mc-xmas-bulb"
        style={{ animationDelay: `${bulb.delay.toFixed(2)}s`, animationDuration: `${bulb.duration.toFixed(2)}s` }}
      >
        <circle
          className="mc-xmas-glow mc-xmas-night"
          cx={bulb.x}
          cy={bulb.y}
          r={BULB_GLOW_RADIUS}
          fill={`url(#${id}-warm)`}
        />
        <circle
          className="mc-xmas-glow mc-xmas-day-halo"
          cx={bulb.x}
          cy={bulb.y}
          r={BULB_GLOW_RADIUS}
          fill={`url(#${id}-warm)`}
        />
        <ellipse
          className="mc-xmas-bulb-glass"
          cx={bulb.x}
          cy={bulb.y}
          rx={BULB_RADIUS_X}
          ry={BULB_RADIUS_Y}
          transform={`rotate(${bulb.rotation.toFixed(1)} ${bulb.x.toFixed(1)} ${bulb.y.toFixed(1)})`}
        />
      </g>
      <path
        className="mc-xmas-flare"
        d={glintPath(bulb.x, bulb.y, BULB_GLINT_SIZE)}
        fill="#fff"
        style={{ animationDelay: `${bulb.flareDelay.toFixed(2)}s` }}
      />
    </>
  );
}

/**
 * A five-pointed gold star.
 *
 * @param props.x - Horizontal center.
 * @param props.y - Vertical center.
 * @param props.radius - Radius of the outer points.
 * @param props.id - The layer's gradient prefix.
 */
function GoldStar({ x, y, radius, id }: { x: number; y: number; radius: number; id: string }) {
  return (
    <polygon
      className="mc-xmas-star"
      points={starPoints(x, y, radius)}
      fill={`url(#${id}-gold)`}
      stroke="#8a560a"
      strokeWidth={0.6}
      strokeLinejoin="round"
    />
  );
}

/**
 * The red satin bow: two loops, two tails and a knot.
 *
 * @param props.x - Horizontal position of the knot.
 * @param props.y - Vertical position of the knot.
 * @param props.id - The layer's gradient prefix.
 */
function SatinBow({ x, y, id }: { x: number; y: number; id: string }) {
  const ribbon = `url(#${id}-ribbon)`;
  return (
    <g className="mc-xmas-bow" transform={`translate(${x} ${y}) scale(${BOW_SCALE})`}>
      {[1, -1].map((mirror) => (
        <g key={mirror} transform={`scale(${mirror} 1)`}>
          <path d={BOW_TAIL_PATH} fill={ribbon} />
          <path d={BOW_LOOP_PATH} fill={ribbon} />
          <path d={BOW_LOOP_SHADE_PATH} fill="rgba(60,0,10,.45)" />
          <path
            d={BOW_LOOP_SHINE_PATH}
            stroke="rgba(255,255,255,.35)"
            strokeWidth={1.4}
            fill="none"
            strokeLinecap="round"
          />
        </g>
      ))}
      <ellipse cx={0} cy={1} rx={6.5} ry={6} fill={ribbon} />
      <ellipse cx={-1.5} cy={-1} rx={2.5} ry={1.6} fill="rgba(255,255,255,.35)" />
    </g>
  );
}

/**
 * A gold star on a thread, swinging around its hook.
 *
 * @param props.x - Horizontal position of the hook.
 * @param props.y - Vertical position of the hook.
 * @param props.thread - Thread length in pixels.
 * @param props.radius - Star radius in pixels.
 * @param props.delay - Offset of the swing in seconds.
 * @param props.id - The layer's gradient prefix.
 */
function HangingStar({
  x,
  y,
  thread,
  radius,
  delay,
  id,
}: {
  x: number;
  y: number;
  thread: number;
  radius: number;
  delay: number;
  id: string;
}) {
  return (
    <g className="mc-xmas-swing" style={{ transformOrigin: `${x}px ${y}px`, animationDelay: `${delay}s` }}>
      <line x1={x} y1={y} x2={x} y2={y + thread} stroke="#d9b45a" strokeWidth={0.8} opacity={0.8} />
      <GoldStar x={x} y={y + thread + radius * HANGING_STAR_DROP} radius={radius} id={id} />
    </g>
  );
}

/**
 * The Christmas decoration of the landing page's search pill: a fir garland
 * with fairy lights, gold stars and a satin bow, and four Advent candles of
 * which `litCandles` burn.
 *
 * It renders three absolutely positioned SVG layers over the pill's box and
 * must sit in the pill's positioned wrapper BEFORE the pill itself:
 * - the candlelight layer has no z-index, so it paints under the pill's glass
 *   and the light falls onto it from behind;
 * - the still layer holds the candles and the garland's thousands of needles,
 *   promoted to its own compositor layer so it is painted once;
 * - the lively layer holds everything that moves (flames, bulbs, glints,
 *   swinging stars) together with the bow and the stars.
 *
 * Every layer ignores the pointer and is hidden from assistive technology,
 * so the field, the mode switch and the submit button stay fully usable.
 * The garland is rebuilt only when the pill's size settles, and not at all
 * while `hidden` fades it out. While `arriving`, every layer fades in, and the
 * candlelight layer reports the end of its own fade through `onArrived`.
 */
export function ChristmasPillDecoration({
  litCandles,
  hidden = false,
  arriving = false,
  onArrived,
}: ChristmasPillDecorationProps) {
  const id = svgSafeId(useId());
  const { ref, size } = useSettledSize(hidden);
  const garland = useMemo(() => (size ? buildGarland(size.width, size.height) : null), [size]);
  const candles = useMemo(() => (size ? buildAdventCandles(size.width, litCandles) : []), [size, litCandles]);
  const layerClassName = cn(
    "mc-xmas-layer pointer-events-none absolute inset-0 h-full w-full overflow-visible",
    hidden && "mc-xmas-hidden",
    arriving && !hidden && ARRIVAL_CLASS,
  );
  // The glows inside the layer pulse forever and never end, so an ended
  // animation on the layer itself is the arrival fade.
  const handleAnimationEnd = (event: AnimationEvent<SVGSVGElement>) => {
    if (event.target === event.currentTarget) onArrived?.();
  };

  return (
    <>
      <svg ref={ref} aria-hidden="true" className={layerClassName} onAnimationEnd={handleAnimationEnd}>
        <Gradients id={`${id}-back`} />
        {candles.map(
          (candle) =>
            candle.lit && (
              <circle
                key={candle.x}
                className="mc-xmas-glow"
                cx={candle.x}
                cy={candle.top - CANDLELIGHT_LIFT}
                r={CANDLELIGHT_RADIUS}
                fill={`url(#${id}-back-candlelight)`}
                style={{ animationDelay: `${candle.flameDelay.toFixed(2)}s` }}
              />
            ),
        )}
      </svg>
      <svg aria-hidden="true" className={cn(layerClassName, "mc-xmas-still z-[1]")}>
        <Gradients id={`${id}-still`} />
        {candles.map((candle) => (
          <CandleBody key={candle.x} candle={candle} id={`${id}-still`} />
        ))}
        <g className="mc-xmas-greens">
          {garland?.strokes.map((stroke) => (
            <path
              key={stroke.color}
              d={stroke.path}
              stroke={stroke.color}
              strokeWidth={stroke.strokeWidth}
              strokeLinecap="round"
              fill="none"
            />
          ))}
        </g>
      </svg>
      <svg aria-hidden="true" className={cn(layerClassName, "z-[1]")}>
        <Gradients id={`${id}-lively`} />
        {size && garland && <LivelyTrimmings size={size} garland={garland} candles={candles} id={`${id}-lively`} />}
      </svg>
    </>
  );
}

/**
 * Everything on the lively layer: the flames, the fairy lights, the stars and
 * the bow, placed for the measured pill.
 *
 * @param props.size - The measured pill size.
 * @param props.garland - The garland built for that size.
 * @param props.candles - The candles built for that size.
 * @param props.id - The layer's gradient prefix.
 */
function LivelyTrimmings({
  size: { width, height },
  garland,
  candles,
  id,
}: {
  size: PillSize;
  garland: GarlandGeometry;
  candles: readonly AdventCandle[];
  id: string;
}) {
  const [leftTuckedStar, rightTuckedStar] = TUCKED_STARS;
  const [leftHangingStar, rightHangingStar] = HANGING_STARS;
  const topStars = [candles[0].x - TOP_STAR_GAP, candles[candles.length - 1].x + TOP_STAR_GAP].filter(
    (x) => x >= height / 2 && x <= width - height / 2,
  );
  return (
    <>
      {candles.map((candle) => candle.lit && <CandleFlame key={candle.x} candle={candle} id={id} />)}
      <polyline points={garland.wire} fill="none" stroke="#1a1a14" strokeWidth={1} opacity={0.8} />
      {garland.bulbs.map((bulb) => (
        <Bulb key={`${bulb.x},${bulb.y}`} bulb={bulb} id={id} />
      ))}
      {topStars.map((x) => (
        <GoldStar key={x} x={x} y={TOP_STAR_Y} radius={TOP_STAR_RADIUS} id={id} />
      ))}
      <GoldStar x={leftTuckedStar.inset} y={leftTuckedStar.y} radius={leftTuckedStar.radius} id={id} />
      <GoldStar x={width - rightTuckedStar.inset} y={rightTuckedStar.y} radius={rightTuckedStar.radius} id={id} />
      <SatinBow x={width / 2} y={BOW_Y} id={id} />
      <HangingStar
        x={leftHangingStar.inset}
        y={height}
        thread={leftHangingStar.thread}
        radius={leftHangingStar.radius}
        delay={leftHangingStar.delay}
        id={id}
      />
      <HangingStar
        x={width - rightHangingStar.inset}
        y={height}
        thread={rightHangingStar.thread}
        radius={rightHangingStar.radius}
        delay={rightHangingStar.delay}
        id={id}
      />
    </>
  );
}
