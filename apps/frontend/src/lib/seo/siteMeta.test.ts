import { describe, expect, it } from "vitest";
import { siteShareImage } from "./siteMeta";

/** The plain picture's file name. */
const PLAIN_FILE = "/og/musiccloud.jpg";

/** The winter picture's file name. */
const WINTER_FILE = "/og/musiccloud-winter.jpg";

describe("siteShareImage", () => {
  it("shows the plain picture the day before the first Advent Sunday", () => {
    const image = siteShareImage(new Date(2026, 10, 28, 23, 59));
    expect(image.url.endsWith(PLAIN_FILE)).toBe(true);
    expect([image.width, image.height]).toEqual([1024, 512]);
  });

  it("shows the winter picture from the first Advent Sunday", () => {
    const image = siteShareImage(new Date(2026, 10, 29, 0, 0));
    expect(image.url.endsWith(WINTER_FILE)).toBe(true);
    expect([image.width, image.height]).toEqual([1200, 630]);
  });

  it("keeps the winter picture until 6 January", () => {
    expect(siteShareImage(new Date(2027, 0, 6, 23, 59)).url.endsWith(WINTER_FILE)).toBe(true);
  });

  it("returns to the plain picture on 7 January", () => {
    expect(siteShareImage(new Date(2027, 0, 7, 0, 0)).url.endsWith(PLAIN_FILE)).toBe(true);
  });
});
