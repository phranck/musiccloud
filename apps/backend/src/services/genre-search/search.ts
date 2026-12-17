import { mapWithConcurrency } from "../../lib/concurrency.js";
import { extractPrimaryArtist } from "../artist-utils.js";
import type { GenreSearchResult } from "../types.js";
import { ALBUM_CONCURRENCY, cover, genreAlbum, genreKey, genreRecordings } from "./deezer-api.js";
import { dedupeBy, interleave } from "./list-utils.js";
import { MAX_PER_TYPE } from "./parser.js";
import { evenSpacedSample, stratifiedSample } from "./sampler.js";

/**
 * How many items per type are fetched from Deezer before sampling. It equals
 * {@link MAX_PER_TYPE} because the pool has to hold every item a caller may
 * request.
 */
const MAX_POOL = MAX_PER_TYPE;
const HOT_SPREAD_FACTOR = 3;
const HOT_SPREAD_MIN = 30;

/** What a genre search asks for: the genres, the sampling mode and how many items of each type. */
export interface GenreSearchInput {
  genres: string[];
  vibe: "hot" | "mixed";
  tracks: number;
  albums: number;
  artists: number;
}

export async function searchByGenre(input: GenreSearchInput): Promise<GenreSearchResult> {
  const perGenre = await mapWithConcurrency([...new Set(input.genres.map(genreKey))], 4, async (genre) => {
    const rows = (await genreRecordings(genre, MAX_POOL)).filter(
      (t) => t?.title && t.artist?.name && Number.isSafeInteger(t.id) && t.id > 0,
    );
    const source = (kind: string, id: number) => ({
      sourceService: "deezer" as const,
      sourceId: String(id),
      webUrl: `https://www.deezer.com/${kind}/${id}`,
    });
    return {
      tracks: rows.map((t) => ({
        ...source("track", t.id),
        title: t.title,
        artists: [t.artist.name],
        albumName: t.album?.title,
        artworkUrl: cover(t),
        durationMs: t.duration ? t.duration * 1000 : undefined,
      })),
      albums: rows.map((t) => t.album?.id).filter((id) => Number.isSafeInteger(id) && id > 0),
      artists: rows
        .filter((t) => Number.isSafeInteger(t.artist.id) && t.artist.id > 0)
        .map(({ artist }) => ({
          ...source("artist", artist.id),
          name: artist.name,
          imageUrl: artist.picture_big || artist.picture_medium,
        })),
    };
  });
  // Interleave + dedupe across genres
  const tracksPool = dedupeBy(interleave(perGenre.map((p) => p.tracks)), (t) => t.sourceId);
  const albumsPool = dedupeBy(interleave(perGenre.map((p) => p.albums)), String);
  const artistsPool = dedupeBy(interleave(perGenre.map((p) => p.artists)), (a) => a.sourceId);

  // Sample
  const spreadRange = Math.min(
    Math.max(HOT_SPREAD_MIN, HOT_SPREAD_FACTOR * Math.max(input.albums, input.artists)),
    MAX_POOL,
  );

  const finalizeTop = <T>(pool: T[], target: number): T[] => {
    if (target === 0) return [];
    return input.vibe === "mixed" ? stratifiedSample(pool, target) : pool.slice(0, target);
  };
  const finalizeSpread = <T>(pool: T[], target: number): T[] => {
    if (target === 0) return [];
    if (input.vibe === "mixed") return stratifiedSample(pool, target);
    return evenSpacedSample(pool.slice(0, spreadRange), target);
  };

  // Preserve discovery variety while keeping distinct releases available
  // when fewer performers than requested appear in the chart.
  const firstByArtist = dedupeBy(tracksPool, (t) => extractPrimaryArtist(t.artists[0] || t.sourceId));
  const finalTracks = finalizeTop(firstByArtist, input.tracks);
  if (finalTracks.length < input.tracks) {
    const chosen = new Set(finalTracks.map((t) => t.sourceId));
    const remaining = tracksPool.filter((t) => !chosen.has(t.sourceId));
    finalTracks.push(...finalizeTop(remaining, input.tracks - finalTracks.length));
  }
  const selected = finalizeSpread(albumsPool, input.albums);
  const finalArtists = finalizeSpread(artistsPool, input.artists);
  const albums: GenreSearchResult["albums"] = [];
  // Stop scheduling batches if the provider refuses a credit lookup.
  for (let i = 0; i < selected.length; i += ALBUM_CONCURRENCY) {
    const batch = selected.slice(i, i + ALBUM_CONCURRENCY);
    albums.push(...(await Promise.all(batch.map(genreAlbum))));
  }
  return { tracks: finalTracks, albums: dedupeBy(albums, (a) => a.sourceId), artists: finalArtists };
}
