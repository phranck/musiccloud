import { useSyncExternalStore } from "react";
import { litAdventCandles } from "@/lib/season/christmasSeason";

/**
 * Subscribes to nothing: the season changes at most once a day, and a page
 * left open across midnight picks the new count up on its next load.
 *
 * @returns A no-op unsubscribe.
 */
const subscribeNever = () => () => {};

/**
 * Reads today's number of lit Advent candles in the browser.
 *
 * @returns `0` outside the season (7 January until the day before the first Advent Sunday), else `1` to `4`.
 */
const readLitCandles = () => litAdventCandles(new Date());

/**
 * The server knows nothing of the visitor's date and time zone, so it renders without the Christmas decoration.
 *
 * @returns Always `0`.
 */
const readNoCandles = () => 0;

/**
 * The number of Advent candles that burn today, on the visitor's own calendar.
 *
 * The server render and the hydration render return `0`, so the markup always
 * matches; right after hydration React re-renders with the browser's date.
 * The decoration and the snow appear in that render.
 *
 * @returns `0` outside the Christmas season, else `1` to `4`.
 */
export function useChristmasSeason(): number {
  return useSyncExternalStore(subscribeNever, readLitCandles, readNoCandles);
}
