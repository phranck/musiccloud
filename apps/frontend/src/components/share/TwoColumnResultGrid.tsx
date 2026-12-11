import { useGSAP } from "@gsap/react";
import { type ReactNode, useRef } from "react";
import { COLUMN_SHIFT_W, MEDIA_W, TWO_COLUMN_TOTAL_W } from "@/components/share/twoColumnGeometry";
import { animateColumnShift } from "@/lib/motion/columnShift";
import { cn } from "@/lib/utils";

interface TwoColumnResultGridProps {
  /** Left column, the cover/player media block. */
  left: ReactNode;
  /**
   * Right column, the artist-info column (commercial) or the track list (CC).
   * `null` leaves the left column alone and centered.
   */
  right: ReactNode | null;
  /** Extra classes merged onto the grid container. */
  className?: string;
}

/**
 * The desktop result grid: two fixed 512px tracks with a 24px gap, top-aligned
 * and centered, activated at the `min-[1080px]` width breakpoint. Below it the
 * container is hidden and each caller renders its own single-column fallback.
 * Without a right column the grid holds the left one alone, centered. It owns
 * only the grid geometry. The column contents are passed in, so the commercial
 * and CC result pages share one layout definition.
 *
 * When the right column joins or leaves after the first render, the grid
 * glides from its previous place to the new one and a joining column fades in.
 * The first render plays nothing, because SSR markup is hydrated in place.
 *
 * @param left - The left (media) column node.
 * @param right - The right (artist-info / track-list) column node, or `null`.
 * @param className - Optional extra classes for the grid container.
 */
export function TwoColumnResultGrid({ left, right, className }: TwoColumnResultGridProps) {
  const hasRight = right !== null;
  const gridRef = useRef<HTMLDivElement>(null);
  const hasMountedRef = useRef(false);

  useGSAP(
    () => {
      const grid = gridRef.current;
      if (!grid) return;
      if (!hasMountedRef.current) {
        hasMountedRef.current = true;
        return;
      }
      // Two columns sit further left than one centered column, so a joining
      // column means the grid comes from the right, a leaving one from the left.
      animateColumnShift(grid, {
        fromX: hasRight ? COLUMN_SHIFT_W : -COLUMN_SHIFT_W,
        entering: hasRight ? grid.lastElementChild : null,
      });
    },
    { dependencies: [hasRight] },
  );

  return (
    <div
      ref={gridRef}
      className={cn(
        "hidden min-[1080px]:grid items-start gap-6 mx-auto",
        hasRight ? "grid-cols-[512px_512px]" : "grid-cols-[512px]",
        className,
      )}
      style={{ width: `${hasRight ? TWO_COLUMN_TOTAL_W : MEDIA_W}px` }}
    >
      {left}
      {right}
    </div>
  );
}
