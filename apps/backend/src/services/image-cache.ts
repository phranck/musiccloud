/** Permanent artist image cache keyed by normalized artist name. */
import { getDatabasePool } from "../db/pool.js";
import { mapWithConcurrency } from "../lib/concurrency.js";
import { log } from "../lib/infra/logger.js";
import { isSpotifyArtworkUrl } from "./artwork.js";
import { fetchDeezerArtistImage } from "./plugins/deezer/artist-image.js";

// ─── Normalisation ─────────────────────────────────────────────────────────

function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

async function lookupArtistImages(keys: string[]): Promise<Map<string, string>> {
  if (keys.length === 0) return new Map();
  const placeholders = keys.map((_, i) => `$${i + 1}`).join(", ");
  const result = await getDatabasePool().query<{ name_key: string; image_url: string; source: string }>(
    `SELECT name_key, image_url, source FROM artist_images WHERE name_key IN (${placeholders})`,
    keys,
  );
  return new Map(
    result.rows
      .filter((row) => row.source === "deezer" && !isSpotifyArtworkUrl(row.image_url))
      .map((row) => [row.name_key, row.image_url]),
  );
}

/** Bound simultaneous lookups for uncached artist images. */
const ARTIST_IMAGE_LOOKUP_CONCURRENCY = 6;

/**
 * Persist a single artist image (for opportunistic write-through from
 * artist-info.ts). Keep the first Deezer picture and replace retired sources.
 */
export async function cacheArtistImage(displayName: string, imageUrl: string, source: "deezer"): Promise<void> {
  const key = norm(displayName);
  if (!key || isSpotifyArtworkUrl(imageUrl)) return;
  await getDatabasePool().query(
    `INSERT INTO artist_images (name_key, display_name, image_url, source, fetched_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (name_key) DO UPDATE SET
       image_url = EXCLUDED.image_url, source = EXCLUDED.source, fetched_at = EXCLUDED.fetched_at
     WHERE artist_images.source IS DISTINCT FROM EXCLUDED.source`,
    [key, displayName, imageUrl, source],
  );
}

/**
 * Resolve artist images for a list of names. DB cache first; misses are
 * looked up on Deezer, {@link ARTIST_IMAGE_LOOKUP_CONCURRENCY}
 * at a time, and written through.
 *
 * @param names - Artist display names; duplicates by normalized name are looked up once.
 * @param pictures - Verified Deezer pictures already returned with matched recordings.
 * @returns Image URL per display name that has one.
 */
export async function getArtistImages(
  names: string[],
  pictures?: ReadonlyMap<string, string>,
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (names.length === 0) return result;

  const nameByKey = new Map<string, string>();
  for (const name of names) {
    const key = norm(name);
    if (key && !nameByKey.has(key)) nameByKey.set(key, name);
  }
  const allKeys = [...nameByKey.keys()];

  const cached = await lookupArtistImages(allKeys);
  const missingKeys: string[] = [];
  for (const key of allKeys) {
    const url = cached.get(key);
    if (url) {
      result.set(nameByKey.get(key)!, url);
    } else {
      missingKeys.push(key);
    }
  }

  log.debug("ImageCache", { operation: "artist_image_lookup", hits: result.size, misses: missingKeys.length });
  if (missingKeys.length === 0) return result;

  await mapWithConcurrency(missingKeys, ARTIST_IMAGE_LOOKUP_CONCURRENCY, async (key) => {
    const displayName = nameByKey.get(key)!;
    const picture = pictures?.get(displayName);
    const url = picture && !isSpotifyArtworkUrl(picture) ? picture : await fetchDeezerArtistImage(displayName);
    if (!url) return;
    result.set(displayName, url);
    try {
      await cacheArtistImage(displayName, url, "deezer");
    } catch (err) {
      log.debug(
        "ImageCache",
        `artist write-through failed for "${displayName}":`,
        err instanceof Error ? err.message : String(err),
      );
    }
  });

  return result;
}
