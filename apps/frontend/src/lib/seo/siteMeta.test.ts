import { describe, expect, it } from "vitest";
import { siteShareImage } from "./siteMeta";

/** The plain picture's file name. */
const PLAIN_FILE = "/og/musiccloud.jpg";

/**
 * The file name of the winter picture with a number of burning candles.
 *
 * @param litCandles - The number of burning Advent candles.
 * @returns The picture's path below the site origin.
 */
const winterFile = (litCandles: number) => `/og/musiccloud-winter-${litCandles}.jpg`;

describe("siteShareImage", () => {
  it("shows the plain picture the day before the first Advent Sunday", () => {
    const image = siteShareImage(new Date(2026, 10, 28, 23, 59));
    expect(image.url.endsWith(PLAIN_FILE)).toBe(true);
    expect([image.width, image.height]).toEqual([1024, 512]);
  });

  it.each([
    { week: "the first Advent Sunday", date: new Date(2026, 10, 29, 0, 0), litCandles: 1 },
    { week: "the last day of the first Advent week", date: new Date(2026, 11, 5, 23, 59), litCandles: 1 },
    { week: "the second Advent Sunday", date: new Date(2026, 11, 6, 0, 0), litCandles: 2 },
    { week: "the third Advent Sunday", date: new Date(2026, 11, 13, 0, 0), litCandles: 3 },
    { week: "the fourth Advent Sunday", date: new Date(2026, 11, 20, 0, 0), litCandles: 4 },
    { week: "6 January", date: new Date(2027, 0, 6, 23, 59), litCandles: 4 },
  ])("shows $litCandles burning candles on $week", ({ date, litCandles }) => {
    const image = siteShareImage(date);
    expect(image.url.endsWith(winterFile(litCandles))).toBe(true);
    expect([image.width, image.height]).toEqual([1200, 630]);
    expect(image.alt).toContain(`${litCandles} of 4 Advent candles burning`);
  });

  it("returns to the plain picture on 7 January", () => {
    expect(siteShareImage(new Date(2027, 0, 7, 0, 0)).url.endsWith(PLAIN_FILE)).toBe(true);
  });
});
