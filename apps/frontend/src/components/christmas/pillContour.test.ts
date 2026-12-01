import { describe, expect, it } from "vitest";
import { samplePillContour } from "./pillContour";

/** The landing pill's size on a wide screen. */
const WIDTH = 640;
const HEIGHT = 74;
const OFFSET = 5;

describe("samplePillContour", () => {
  const { points, length } = samplePillContour(WIDTH, HEIGHT, OFFSET, 1);
  const radius = HEIGHT / 2 + OFFSET;

  it("is two half circles and the top edge long", () => {
    expect(length).toBeCloseTo(2 * Math.PI * radius + WIDTH - HEIGHT, 6);
  });

  it("starts below the left end and runs up around it", () => {
    expect(points[0].x).toBeCloseTo(HEIGHT / 2, 6);
    expect(points[0].y).toBeCloseTo(HEIGHT / 2 + radius, 6);
    expect(points[0].angle).toBeCloseTo(Math.PI, 6);
  });

  it("reaches the leftmost point a quarter turn in, with the normal pointing left", () => {
    const leftmost = points[Math.round((Math.PI * radius) / 2)];
    expect(leftmost.x).toBeCloseTo(HEIGHT / 2 - radius, 0);
    expect(leftmost.normalX).toBeCloseTo(-1, 2);
  });

  it("runs along the top edge to the right, with the normal pointing up", () => {
    const top = points[Math.round(Math.PI * radius + (WIDTH - HEIGHT) / 2)];
    expect(top.y).toBe(-OFFSET);
    expect(top.angle).toBe(0);
    expect(top.normalY).toBe(-1);
  });

  it("ends within one step of the point below the right end", () => {
    const last = points[points.length - 1];
    const gap = Math.hypot(last.x - (WIDTH - HEIGHT / 2), last.y - (HEIGHT / 2 + radius));
    expect(gap).toBeLessThanOrEqual(1);
    expect(length - last.distance).toBeLessThan(1);
  });
});
