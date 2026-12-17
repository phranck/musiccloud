import { createConcurrencyLimiter, createSingleFlight } from "../../lib/concurrency.js";
import { hostForLog } from "../../lib/external-resource.js";
import { readBodyWithLimit } from "../../lib/http-body.js";
import { parseImageDimensions } from "../../lib/image-dimensions.js";
import { fetchWithTimeout } from "../../lib/infra/fetch.js";
import { log } from "../../lib/infra/logger.js";
import { loadPreviewSource } from "./source.js";
import { renderOffThread } from "./worker.js";

const maxSourceBytes = 5 * 1024 * 1024;
const maxSourceSide = 4096;
const maxCacheBytes = 16 * 1024 * 1024;
const lifetimeSeconds = 3600;

class ArtworkRefusal extends Error {}

interface Preview {
  jpeg: Buffer;
  expires: number;
}

/** Only accept bounded, single-frame JPEG or PNG artwork from the stored share. */
async function download(url: string): Promise<Uint8Array> {
  const source = new URL(url);
  if (source.protocol !== "https:" || source.username || source.password) throw new ArtworkRefusal("invalid_source");
  const response = await fetchWithTimeout(url, { headers: { Accept: "image/jpeg, image/png" } }, 4000);
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (!response.ok || (type !== "image/jpeg" && type !== "image/png")) {
    await response.body?.cancel();
    throw new ArtworkRefusal("unexpected_image_response");
  }
  const bytes = await readBodyWithLimit(response, maxSourceBytes);
  if (!bytes) {
    await response.body?.cancel();
    throw new ArtworkRefusal("image_too_large");
  }
  const dimensions = parseImageDimensions(bytes);
  if (
    !dimensions ||
    !dimensions.width ||
    !dimensions.height ||
    Math.max(dimensions.width, dimensions.height) > maxSourceSide ||
    (bytes[0] !== 0xff && bytes[0] !== 0x89)
  ) {
    throw new ArtworkRefusal("invalid_image_header");
  }
  return bytes;
}

/** Keep only complete cards. A failed cover download must never replace a good card in a cache. */
export function createPreviewService() {
  const cache = new Map<string, Preview>();
  let totalBytes = 0;
  const once = createSingleFlight<string, Preview | null>();
  const limit = createConcurrencyLimiter(2);

  function remove(key: string) {
    const previous = cache.get(key);
    if (previous) totalBytes -= previous.jpeg.length;
    cache.delete(key);
  }

  return async (shortId: string, requestId: string): Promise<Preview | null> => {
    const cached = cache.get(shortId);
    if (cached && cached.expires > Date.now()) return cached;
    if (cached) remove(shortId);

    return once(shortId, async () => {
      const source = await loadPreviewSource(shortId);
      if (!source) return null;
      return limit(async () => {
        const { artworkUrl, ...content } = source;
        let artwork: Uint8Array | undefined;
        let reason = "undecodable_image";
        if (artworkUrl) {
          try {
            artwork = await download(artworkUrl);
          } catch (error) {
            reason = error instanceof ArtworkRefusal ? error.message : "image_download_failed";
          }
        }
        const { jpeg, usedArtwork } = await renderOffThread({ ...content, artwork });
        if (artworkUrl && !usedArtwork) {
          log.deviation(
            {
              component: "SocialPreview",
              operation: "render_share_image",
              requestId,
              shortId,
              statusCode: 200,
              outcome: "vinyl_placeholder",
              errorCode: "MC-SYS-0001",
              host: hostForLog(artworkUrl),
            },
            reason,
          );
          return { jpeg, expires: 0 };
        }

        const preview = { jpeg, expires: Date.now() + lifetimeSeconds * 1000 };
        cache.set(shortId, preview);
        totalBytes += jpeg.length;
        for (const key of cache.keys()) {
          if (totalBytes <= maxCacheBytes) break;
          remove(key);
        }
        return preview;
      });
    });
  };
}
