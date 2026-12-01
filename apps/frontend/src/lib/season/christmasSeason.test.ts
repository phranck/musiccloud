import { describe, expect, it } from "vitest";
import { ADVENT_CANDLE_COUNT, fourthAdventSunday, litAdventCandles } from "./christmasSeason";

/** Local date at a given hour, so the tests do not depend on the machine's time zone. */
function localDate(year: number, month: number, day: number, hour = 12): Date {
  return new Date(year, month - 1, day, hour);
}

describe("fourthAdventSunday", () => {
  it("is the Sunday before Christmas", () => {
    expect(fourthAdventSunday(2026)).toEqual(new Date(2026, 11, 20));
  });

  it("is December 24 when Christmas falls on a Monday", () => {
    expect(fourthAdventSunday(2023)).toEqual(new Date(2023, 11, 24));
  });

  it("is December 18 when Christmas falls on a Sunday", () => {
    expect(fourthAdventSunday(2022)).toEqual(new Date(2022, 11, 18));
  });
});

describe("litAdventCandles", () => {
  it("lights nothing on the Saturday before the first Advent", () => {
    expect(litAdventCandles(localDate(2026, 11, 28, 23))).toBe(0);
  });

  it("lights one candle from midnight of the first Advent", () => {
    expect(litAdventCandles(localDate(2026, 11, 29, 0))).toBe(1);
    expect(litAdventCandles(localDate(2026, 12, 1))).toBe(1);
  });

  it("lights one more candle on each Advent Sunday", () => {
    expect(litAdventCandles(localDate(2026, 12, 6))).toBe(2);
    expect(litAdventCandles(localDate(2026, 12, 13))).toBe(3);
    expect(litAdventCandles(localDate(2026, 12, 20))).toBe(ADVENT_CANDLE_COUNT);
  });

  it("keeps all candles lit over Christmas and New Year until January 6", () => {
    expect(litAdventCandles(localDate(2026, 12, 25))).toBe(ADVENT_CANDLE_COUNT);
    expect(litAdventCandles(localDate(2026, 12, 31))).toBe(ADVENT_CANDLE_COUNT);
    expect(litAdventCandles(localDate(2027, 1, 6, 23))).toBe(ADVENT_CANDLE_COUNT);
  });

  it("ends the season on January 7", () => {
    expect(litAdventCandles(localDate(2027, 1, 7, 0))).toBe(0);
  });

  it("is outside the season in summer", () => {
    expect(litAdventCandles(localDate(2026, 7, 15))).toBe(0);
  });
});
