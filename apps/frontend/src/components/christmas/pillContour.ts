/**
 * The outline of the search pill, offset outward and open at the bottom, as the
 * line the garland and the fairy lights follow.
 *
 * The pill is a rectangle with fully rounded ends, so its radius is half its
 * height. The contour starts at the bottom of the left end, runs up around the
 * left end, along the top edge and down around the right end, and stops at
 * the bottom of the right end. Coordinates are in pixels with the origin at the
 * pill's top left corner, `x` to the right and `y` down.
 */

/** One sampled point of the contour. */
export interface ContourPoint {
  /** Horizontal position in pixels. */
  readonly x: number;
  /** Vertical position in pixels. */
  readonly y: number;
  /** Direction of travel along the contour, in radians (`0` points right, `PI / 2` points down). */
  readonly angle: number;
  /** Horizontal part of the unit normal pointing away from the pill. */
  readonly normalX: number;
  /** Vertical part of the unit normal pointing away from the pill. */
  readonly normalY: number;
  /** Distance travelled along the contour from its start, in pixels. */
  readonly distance: number;
}

/** A sampled contour and its full length. */
export interface SampledContour {
  /** Points from the start of the contour to its end, `step` pixels apart. */
  readonly points: readonly ContourPoint[];
  /** Length of the whole contour in pixels. */
  readonly length: number;
}

/** Half a turn, the arc each rounded end covers. */
const HALF_TURN = Math.PI;

/**
 * Builds one point on a rounded end.
 *
 * @param centerX - Horizontal center of the end's arc.
 * @param centerY - Vertical center of the end's arc.
 * @param radius - Radius of the offset arc.
 * @param theta - Angle on the arc, where `0` is the rightmost point and `PI / 2` the bottom.
 * @param distance - Distance travelled along the contour up to this point.
 * @returns The point with its outward normal and its direction of travel.
 */
function arcPoint(centerX: number, centerY: number, radius: number, theta: number, distance: number): ContourPoint {
  const normalX = Math.cos(theta);
  const normalY = Math.sin(theta);
  return {
    x: centerX + normalX * radius,
    y: centerY + normalY * radius,
    angle: Math.atan2(normalX, -normalY),
    normalX,
    normalY,
    distance,
  };
}

/**
 * Samples the open pill contour every `step` pixels.
 *
 * @param width - Pill width in pixels; at least its height.
 * @param height - Pill height in pixels, twice its corner radius.
 * @param offset - How far the contour lies outside the pill's edge, in pixels.
 * @param step - Distance between two samples in pixels; the last sample sits at or before the end.
 * @returns The samples and the contour's full length.
 */
export function samplePillContour(width: number, height: number, offset: number, step: number): SampledContour {
  const cornerRadius = height / 2;
  const radius = cornerRadius + offset;
  const arcLength = HALF_TURN * radius;
  const topLength = Math.max(0, width - 2 * cornerRadius);
  const length = 2 * arcLength + topLength;
  const leftCenterX = cornerRadius;
  const rightCenterX = width - cornerRadius;
  const points: ContourPoint[] = [];
  for (let distance = 0; distance <= length; distance += step) {
    if (distance <= arcLength) {
      points.push(arcPoint(leftCenterX, cornerRadius, radius, HALF_TURN / 2 + distance / radius, distance));
    } else if (distance <= arcLength + topLength) {
      points.push({
        x: leftCenterX + distance - arcLength,
        y: -offset,
        angle: 0,
        normalX: 0,
        normalY: -1,
        distance,
      });
    } else {
      const theta = -HALF_TURN / 2 + (distance - arcLength - topLength) / radius;
      points.push(arcPoint(rightCenterX, cornerRadius, radius, theta, distance));
    }
  }
  return { points, length };
}
