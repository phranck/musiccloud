/**
 * The Christmas season of the landing page's decoration, as a pure date rule.
 *
 * The season runs from the first Sunday of Advent until January 6. Within it,
 * one Advent candle is lit per Advent Sunday that has begun, and all of them
 * from the fourth Advent until the season ends. Everything here works in the
 * viewer's local time, because a candle lights on the viewer's Sunday.
 */

/** Number of candles on the Advent wreath, and the count lit from the fourth Advent on. */
export const ADVENT_CANDLE_COUNT = 4;

/** Zero-based month index of December in `Date`. */
const DECEMBER = 11;

/** Zero-based month index of January in `Date`. */
const JANUARY = 0;

/** Day of the month of Christmas Day in December. */
const CHRISTMAS_DAY = 25;

/** The last day of January that still belongs to the season (Epiphany, January 6). */
const LAST_SEASON_DAY_IN_JANUARY = 6;

/** Days between two Advent Sundays. */
const DAYS_PER_WEEK = 7;

/** `Date.getDay()` value of a Sunday. */
const SUNDAY = 0;

/**
 * Returns the fourth Sunday of Advent of a year: the last Sunday before
 * Christmas Day, which is December 24 when Christmas falls on a Monday.
 *
 * @param year - The full year, such as `2026`.
 * @returns Local midnight of that Sunday.
 */
export function fourthAdventSunday(year: number): Date {
  const weekday = new Date(year, DECEMBER, CHRISTMAS_DAY).getDay();
  const daysBack = weekday === SUNDAY ? DAYS_PER_WEEK : weekday;
  return new Date(year, DECEMBER, CHRISTMAS_DAY - daysBack);
}

/**
 * Counts the Advent candles lit on a date.
 *
 * Returns `0` outside the season, which is the signal that no decoration
 * shows at all. From the first Advent Sunday each begun Advent Sunday lights
 * one more candle, and from the fourth Advent until January 6 all
 * {@link ADVENT_CANDLE_COUNT} candles burn.
 *
 * @param date - The moment to evaluate, in the viewer's local time.
 * @returns `0` outside the season, otherwise `1` to {@link ADVENT_CANDLE_COUNT}.
 */
export function litAdventCandles(date: Date): number {
  if (date.getMonth() === JANUARY) {
    return date.getDate() <= LAST_SEASON_DAY_IN_JANUARY ? ADVENT_CANDLE_COUNT : 0;
  }
  const fourthAdvent = fourthAdventSunday(date.getFullYear());
  let lit = 0;
  for (let weeksBefore = ADVENT_CANDLE_COUNT - 1; weeksBefore >= 0; weeksBefore--) {
    const sunday = new Date(
      fourthAdvent.getFullYear(),
      fourthAdvent.getMonth(),
      fourthAdvent.getDate() - DAYS_PER_WEEK * weeksBefore,
    );
    if (date >= sunday) lit++;
  }
  return lit;
}
