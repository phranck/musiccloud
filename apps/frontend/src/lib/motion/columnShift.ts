import gsap from "gsap";
import { MotionDuration, MotionEase } from "./constants";
import { prefersReducedMotion, setupMotion } from "./setup";

/** Options for {@link animateColumnShift}. */
interface ColumnShiftOptions {
  /**
   * Horizontal distance in px from the layout before the change to the one
   * after it. The layout has already changed when the call runs, so the
   * container starts this far off and glides back to its place.
   */
  fromX: number;
  /** A column that joined the layout with this change and fades in, if any. */
  entering: Element | null;
}

/**
 * Glides a column layout from where it stood to where the latest commit put
 * it, and fades in a column that joined it.
 *
 * Only `transform` and `opacity` move, and both are cleared when the tween
 * ends, so the settled layout carries no inline residue.
 *
 * Reduced motion: returns `null` without writing styles, because the DOM
 * already shows the final layout.
 *
 * @param container - The element whose position changed.
 * @param options - The distance travelled and the entering column.
 * @returns The timeline, or `null` when the user prefers reduced motion.
 */
export function animateColumnShift(
  container: Element,
  { fromX, entering }: ColumnShiftOptions,
): gsap.core.Timeline | null {
  setupMotion();
  if (prefersReducedMotion()) return null;
  const timeline = gsap.timeline({ defaults: { duration: MotionDuration.Grid, ease: MotionEase.McOut } });
  timeline.fromTo(container, { x: fromX }, { x: 0, clearProps: "transform" }, 0);
  if (entering) timeline.fromTo(entering, { opacity: 0 }, { opacity: 1, clearProps: "opacity" }, 0);
  return timeline;
}
