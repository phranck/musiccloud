/** The crawler metadata and the JPEG encoder must describe the same file. */
export const SOCIAL_PREVIEW = { width: 1200, height: 630, mime: "image/jpeg" } as const;

/** Public image path for a validated share code. Also used for the Fastify route template. */
export function socialPreviewPath(shortId: string): string {
  return `/og/share/${shortId}.jpg`;
}
