import { type ReactNode, useMemo } from "react";
import { ChristmasPillDecoration } from "@/components/christmas/ChristmasPillDecoration";
import { useChristmasSeason } from "@/hooks/useChristmasSeason";

/**
 * Class for the landing page's container in the season. The garland reaches
 * past a phone-wide pill's ends; clipping only the horizontal axis keeps it
 * from widening the page, while the candles above and the stars below stay
 * visible.
 */
const PAGE_CLIP_CLASS = "overflow-x-clip";

/** What the landing page needs to dress its search pill for Christmas. */
export interface ChristmasHero {
  /** Whether today lies in the Christmas season, the first Advent Sunday to 6 January. The page lets it snow while it does. */
  readonly isSeason: boolean;
  /** The pill decoration for `HeroInput`'s `decoration`, `undefined` out of season. */
  readonly decoration: ReactNode;
  /** Whether the page keeps room above and below the pill for the candles and the hanging stars: in season, on the full pill. */
  readonly showsRoom: boolean;
  /** Class for the page container, {@link PAGE_CLIP_CLASS} in season, `undefined` out of season. */
  readonly pageClassName: string | undefined;
}

/**
 * The landing page's Christmas dress for the search pill, on the visitor's
 * own calendar.
 *
 * The decoration fades out on the compact pill and stays mounted, so it fades
 * back in when the field returns. The decoration element keeps its identity
 * until the season, the candle count or the compact state changes, so
 * `HeroInput` does not render it anew on every keystroke.
 *
 * @param showCompact - Whether the page shows the compact pill.
 * @returns The season, the decoration and the layout the page needs for it.
 */
export function useChristmasHero(showCompact: boolean): ChristmasHero {
  const litCandles = useChristmasSeason();
  const isSeason = litCandles > 0;
  const decoration = useMemo(
    () => (isSeason ? <ChristmasPillDecoration litCandles={litCandles} hidden={showCompact} /> : undefined),
    [isSeason, litCandles, showCompact],
  );
  return {
    isSeason,
    decoration,
    showsRoom: isSeason && !showCompact,
    pageClassName: isSeason ? PAGE_CLIP_CLASS : undefined,
  };
}
