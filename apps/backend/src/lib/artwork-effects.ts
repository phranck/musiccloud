/** Alpha masks shared by genre tiles and social images. */
import type { JimpInstance } from "jimp";

/**
 * Multiply the alpha of `img` with a rounded-rectangle mask so the thumb
 * gets slightly-rounded corners. Antialiased at the edge via sub-pixel
 * distance to the corner centre.
 */
export function applyRoundedCorners(img: JimpInstance, radius: number): void {
  const w = img.bitmap.width;
  const h = img.bitmap.height;
  const r = Math.min(radius, Math.floor(Math.min(w, h) / 2));
  if (r <= 0) return;

  img.scan(0, 0, w, h, (x, y, idx) => {
    const cx = x < r ? r : x > w - r - 1 ? w - r - 1 : x;
    const cy = y < r ? r : y > h - r - 1 ? h - r - 1 : y;
    const dx = x - cx;
    const dy = y - cy;
    const dist = Math.sqrt(dx * dx + dy * dy);
    let factor = 1;
    if (dist > r) factor = 0;
    else if (dist > r - 1) factor = r - dist;
    if (factor < 1) img.bitmap.data[idx + 3] = Math.round(img.bitmap.data[idx + 3] * factor);
  });
}

/**
 * Generate a drop-shadow image for any alpha-bearing source. Clones the
 * source, replaces every opaque pixel's RGB with the shadow colour at a
 * fraction of the original alpha, then gaussian-blurs. Same technique we
 * use for the album cover shadow.
 */
export function buildShadow(
  source: JimpInstance,
  color: [number, number, number],
  alphaFactor: number,
  blur: number,
): JimpInstance {
  const shadow = source.clone() as JimpInstance;
  shadow.scan(0, 0, shadow.bitmap.width, shadow.bitmap.height, (_x, _y, idx) => {
    const a = shadow.bitmap.data[idx + 3];
    if (a === 0) return;
    shadow.bitmap.data[idx] = color[0];
    shadow.bitmap.data[idx + 1] = color[1];
    shadow.bitmap.data[idx + 2] = color[2];
    shadow.bitmap.data[idx + 3] = Math.round(a * alphaFactor);
  });
  if (blur > 0) shadow.blur(blur);
  return shadow;
}
