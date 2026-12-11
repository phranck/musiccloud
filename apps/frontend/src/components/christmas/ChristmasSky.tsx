import gsap from "gsap";
import { useEffect, useRef } from "react";
import { usePrefersReducedMotion } from "@/components/ui/usePrefersReducedMotion";
import { cn } from "@/lib/utils";
import { ARRIVAL_CLASS } from "./seasonArrival";
import { ShootingStars } from "./shootingStars";
import { Snowfall } from "./snowfall";

/** Class of the canvas: fixed over the whole viewport behind the content, fading in as the season arrives. */
const CANVAS_CLASS = cn("pointer-events-none fixed inset-0 -z-[1] h-full w-full", ARRIVAL_CLASS);

/** Highest device pixel ratio the sky is drawn at; finer adds cost without a visible gain on soft flakes. */
const MAX_PIXEL_RATIO = 2;

/** Longest frame step in seconds, so the snow does not jump after a stalled frame. */
const MAX_STEP_SECONDS = 0.05;

/** Milliseconds per second, to turn the ticker's frame time into seconds. */
const MS_PER_SECOND = 1000;

/** The custom property on the root element in which the night sky publishes its daylight, `0` night to `1` day. */
const DAYNESS_PROPERTY = "--g-dayness";

/** Daylight below which the sky counts as night, so shooting stars may cross it. */
const NIGHT_THRESHOLD = 0.5;

/**
 * Whether the night sky currently shows night. An empty property means the
 * sky has not published its daylight yet, which the stylesheet reads as night.
 *
 * @returns `true` at night.
 */
function isNightSky(): boolean {
  const dayness = Number.parseFloat(document.documentElement.style.getPropertyValue(DAYNESS_PROPERTY));
  return !(dayness >= NIGHT_THRESHOLD);
}

/**
 * Falling snow and, by night, an occasional shooting star across the whole
 * landing page, on a fixed canvas between the night sky and the content.
 *
 * The canvas ignores the pointer and, like the night sky's canvas, carries no
 * fallback content, so assistive technology has nothing to announce. It
 * draws on GSAP's ticker, the page's one animation clock, and is left empty
 * under reduced motion. Resizing the window resizes the canvas; the snow keeps
 * its flakes and wraps them at the new edges. The canvas mounts with the
 * season and fades in together with the pill's decoration.
 */
export function ChristmasSky() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (reducedMotion || !canvas || !context) return;
    let width = window.innerWidth;
    let height = window.innerHeight;
    const fitCanvas = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      const pixelRatio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    };
    fitCanvas();
    const snowfall = new Snowfall(Math.random, width, height);
    const shootingStars = new ShootingStars(Math.random, gsap.ticker.time);
    const handleResize = () => {
      fitCanvas();
      snowfall.resize(width, height);
    };
    const drawFrame = (seconds: number, deltaMs: number) => {
      context.clearRect(0, 0, width, height);
      snowfall.render(context, seconds, Math.min(MAX_STEP_SECONDS, deltaMs / MS_PER_SECOND));
      shootingStars.render(context, seconds, width, height, isNightSky());
    };
    window.addEventListener("resize", handleResize);
    gsap.ticker.add(drawFrame);
    return () => {
      gsap.ticker.remove(drawFrame);
      window.removeEventListener("resize", handleResize);
      context.clearRect(0, 0, width, height);
    };
  }, [reducedMotion]);

  return <canvas ref={canvasRef} className={CANVAS_CLASS} />;
}
