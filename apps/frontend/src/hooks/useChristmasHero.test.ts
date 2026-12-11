import { describe, expect, it } from "vitest";
import { nextSeasonArrival, type SeasonArrival } from "./useChristmasHero";

/** A page that rendered out of season. */
const OUT_OF_SEASON: SeasonArrival = { isSeason: false, isArriving: false };

/** A page whose season is arriving. */
const ARRIVING: SeasonArrival = { isSeason: true, isArriving: true };

/** A page that rendered in season with no arrival running. */
const SETTLED: SeasonArrival = { isSeason: true, isArriving: false };

describe("nextSeasonArrival", () => {
  it("starts the arrival when the season turns on under the full pill", () => {
    expect(nextSeasonArrival(OUT_OF_SEASON, true, false)).toEqual(ARRIVING);
  });

  it("does not start the arrival when the season turns on under the compact pill", () => {
    expect(nextSeasonArrival(OUT_OF_SEASON, true, true)).toEqual(SETTLED);
  });

  it("ends the arrival as soon as the pill turns compact", () => {
    expect(nextSeasonArrival(ARRIVING, true, true)).toEqual(SETTLED);
  });

  it("keeps the same arrival while nothing changes, so no state update follows", () => {
    expect(nextSeasonArrival(ARRIVING, true, false)).toBe(ARRIVING);
    expect(nextSeasonArrival(SETTLED, true, false)).toBe(SETTLED);
    expect(nextSeasonArrival(SETTLED, true, true)).toBe(SETTLED);
    expect(nextSeasonArrival(OUT_OF_SEASON, false, false)).toBe(OUT_OF_SEASON);
  });
});
