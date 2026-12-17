/** Permanent artist image cache keyed by normalized artist name. */
import { getDatabasePool } from "../db/pool.js";
import { mapWithConcurrency } from "../lib/concurrency.js";
import { fetchWithTimeout } from "../lib/infra/fetch.js";
import { log } from "../lib/infra/logger.js";
import { TokenManager } from "../lib/infra/token-manager.js";
import { fetchDeezerArtistImage } from "./plugins/deezer/artist-image.js";

// ─── Normalisation ─────────────────────────────────────────────────────────

function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

async function lookupArtistImages(keys: string[]): Promise<Map<string, string>> {
  if (keys.length === 0) return new Map();
  const placeholders = keys.map((_, i) => `$${i + 1}`).join(", ");
  const result = await getDatabasePool().query<{ name_key: string; image_url: string }>(
    `SELECT name_key, image_url FROM artist_images WHERE name_key IN (${placeholders})`,
    keys,
  );
  return new Map(result.rows.map((row) => [row.name_key, row.image_url]));
}

// ─── Spotify (artist images) ───────────────────────────────────────────────

const spotifyToken = new TokenManager({
  serviceName: "ImageCache/Spotify",
  tokenUrl: "https://accounts.spotify.com/api/token",
  clientIdEnv: "SPOTIFY_CLIENT_ID",
  clientSecretEnv: "SPOTIFY_CLIENT_SECRET",
});

const SPOTIFY_BASE = "https://api.spotify.com/v1";

interface SpotifyImage {
  url: string;
  width: number | null;
  height: number | null;
}

function pickSpotifyImage(images: SpotifyImage[]): string | null {
  if (!images.length) return null;
  const sorted = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (sorted.find((img) => (img.width ?? 0) >= 100) ?? sorted[0])?.url ?? null;
}

async function spotifyArtistLookup(name: string): Promise<string | null> {
  if (!spotifyToken.isConfigured()) return null;
  try {
    const token = await spotifyToken.getAccessToken();
    const res = await fetchWithTimeout(
      `${SPOTIFY_BASE}/search?q=${encodeURIComponent(name)}&type=artist&limit=1`,
      { headers: { Authorization: `Bearer ${token}` } },
      5000,
    );
    if (!res.ok) {
      log.deviation({
        component: "ImageCache",
        errorCode: "MC-API-0001",
        operation: "spotify_artist_image",
        outcome: "omitted",
        status: res.status,
      });
      return null;
    }
    const data = (await res.json()) as { artists: { items: { name: string; images: SpotifyImage[] }[] } };
    if (!Array.isArray(data.artists?.items)) throw new Error("Invalid artist response");
    const hit = data.artists.items[0];
    const matches = hit?.name && norm(hit.name) === norm(name);
    const image = matches ? pickSpotifyImage(hit.images) : null;
    if (!image)
      log.debug("ImageCache", {
        operation: "spotify_artist_image",
        outcome: !hit ? "no_match" : !matches ? "name_mismatch" : "no_picture",
      });
    return image;
  } catch (err) {
    log.deviation(
      { component: "ImageCache", errorCode: "MC-API-0001", operation: "spotify_artist_image", outcome: "omitted" },
      err instanceof Error ? err.name : "provider_error",
    );
    return null;
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// PUBLIC API
// ═══════════════════════════════════════════════════════════════════════════

// ─── Artist images ─────────────────────────────────────────────────────────

/** Bound simultaneous lookups for uncached artist images. */
const ARTIST_IMAGE_LOOKUP_CONCURRENCY = 6;

/**
 * Persist a single artist image (for opportunistic write-through from
 * artist-info.ts). First writer wins.
 */
export async function cacheArtistImage(displayName: string, imageUrl: string, source: string): Promise<void> {
  const key = norm(displayName);
  if (!key) return;
  await getDatabasePool().query(
    `INSERT INTO artist_images (name_key, display_name, image_url, source, fetched_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (name_key) DO NOTHING`,
    [key, displayName, imageUrl, source],
  );
}

/**
 * Resolve artist images for a list of names. DB cache first; misses are
 * looked up on Deezer and then Spotify, {@link ARTIST_IMAGE_LOOKUP_CONCURRENCY}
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

  // Source priority: Deezer first (more permissive, no token), Spotify fallback.
  // Reverses the pre-Feb-2026 order where Spotify was primary; Spotify now
  // suffers from Dev-Mode quota caps and removed-endpoint risk.
  await mapWithConcurrency(missingKeys, ARTIST_IMAGE_LOOKUP_CONCURRENCY, async (key) => {
    const displayName = nameByKey.get(key)!;
    const picture = pictures?.get(displayName);
    const resolved = picture ? { url: picture, source: "deezer" } : await resolveArtistImage(displayName);
    if (!resolved) return;
    result.set(displayName, resolved.url);
    try {
      await cacheArtistImage(displayName, resolved.url, resolved.source);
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

async function resolveArtistImage(displayName: string): Promise<{ url: string; source: "deezer" | "spotify" } | null> {
  const deezerUrl = await fetchDeezerArtistImage(displayName);
  if (deezerUrl) return { url: deezerUrl, source: "deezer" };

  const spotifyUrl = await spotifyArtistLookup(displayName);
  if (spotifyUrl) return { url: spotifyUrl, source: "spotify" };

  return null;
}
