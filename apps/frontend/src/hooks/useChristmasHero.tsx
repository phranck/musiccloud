import { type ReactNode, useCallback, useMemo, useState } from "react";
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
  /**
   * Whether the season is arriving on a page that already stands, so the room
   * above and below the pill opens instead of appearing at its full height.
   * `false` on a page that renders in season from its first render.
   */
  readonly isArriving: boolean;
  /** Class for the page container, {@link PAGE_CLIP_CLASS} in season, `undefined` out of season. */
  readonly pageClassName: string | undefined;
}

/** The season as the page last rendered it, and whether its arrival still plays. */
export interface SeasonArrival {
  /** Whether the page last rendered in season. */
  readonly isSeason: boolean;
  /** Whether the room is opening and the decoration fading in. */
  readonly isArriving: boolean;
}

/**
 * Works out the arrival for the page's next render.
 *
 * The arrival starts when the season turns on after the page's first render,
 * which on the landing page is the render right after hydration, because the
 * server renders out of season. It ends when the decoration reports its fade
 * finished, or as soon as the pill turns compact: the compact pill hides the
 * decoration, and a room that returns with the full pill must not open again
 * under the field's return flip.
 *
 * @param arrival - The arrival as the page last rendered it.
 * @param isSeason - Whether today lies in the season.
 * @param showCompact - Whether the page shows the compact pill.
 * @returns `arrival` itself when nothing changes, so the caller can skip the state update, else the new arrival.
 */
export function nextSeasonArrival(arrival: SeasonArrival, isSeason: boolean, showCompact: boolean): SeasonArrival {
  if (arrival.isSeason !== isSeason) return { isSeason, isArriving: isSeason && !showCompact };
  if (arrival.isArriving && showCompact) return { isSeason, isArriving: false };
  return arrival;
}

/**
 * Ends a running arrival.
 *
 * @param arrival - The current arrival.
 * @returns `arrival` itself when it has already ended, else the ended arrival.
 */
function endSeasonArrival(arrival: SeasonArrival): SeasonArrival {
  return arrival.isArriving ? { ...arrival, isArriving: false } : arrival;
}

/**
 * The landing page's Christmas dress for the search pill, on the visitor's
 * own calendar.
 *
 * The decoration fades out on the compact pill and stays mounted, so it fades
 * back in when the field returns. When the season turns on after the first
 * render, the page is arriving: the room around the pill opens and the
 * decoration fades in, instead of both appearing at once. The decoration
 * element keeps its identity until the season, the candle count, the compact
 * state or the arrival changes, so `HeroInput` does not render it anew on
 * every keystroke.
 *
 * @param showCompact - Whether the page shows the compact pill.
 * @returns The season, the decoration and the layout the page needs for it.
 */
export function useChristmasHero(showCompact: boolean): ChristmasHero {
  const litCandles = useChristmasSeason();
  const isSeason = litCandles > 0;
  const [arrival, setArrival] = useState<SeasonArrival>({ isSeason, isArriving: false });
  // Adjusted during render, so the first frame in season already carries the
  // arrival classes; an effect would let one full-height frame through first.
  const nextArrival = nextSeasonArrival(arrival, isSeason, showCompact);
  if (nextArrival !== arrival) setArrival(nextArrival);
  const { isArriving } = nextArrival;
  const finishArrival = useCallback(() => setArrival(endSeasonArrival), []);
  const decoration = useMemo(
    () =>
      isSeason ? (
        <ChristmasPillDecoration
          litCandles={litCandles}
          hidden={showCompact}
          arriving={isArriving}
          onArrived={finishArrival}
        />
      ) : undefined,
    [isSeason, litCandles, showCompact, isArriving, finishArrival],
  );
  return {
    isSeason,
    decoration,
    showsRoom: isSeason && !showCompact,
    isArriving,
    pageClassName: isSeason ? PAGE_CLIP_CLASS : undefined,
  };
}
