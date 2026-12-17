/** Genre charts are region-specific. Deezer's artist chart ignores the genre,
 * so every column uses the credits and releases on the matching recordings. */

import { Service } from "@musiccloud/shared";
import { createConcurrencyLimiter, createSingleFlight } from "../../lib/concurrency.js";
import { UpstreamUnavailableError } from "../../lib/infra/upstream-unavailable.js";
import { isValidGenreKey } from "../genre-artwork/genre-key.js";
import { requireProviderCollection } from "../plugins/_shared/provider-response.js";
import { type DeezerTrack, deezerFetch, readDeezerJson } from "../plugins/deezer/deezer-response.js";
import type { NormalizedAlbum } from "../types.js";

async function genreRequest<T>(path: string, operation: string) {
  const response = await deezerFetch(path).catch((cause) => {
    throw new UpstreamUnavailableError("deezer", `${operation} transport failed`, cause);
  });
  return readDeezerJson<T>(response, operation);
}

async function genreList<T>(path: string, operation: string) {
  const result = await genreRequest<{ data: T[] }>(path, operation);
  return result === null ? [] : requireProviderCollection(result.data, Service.Deezer, operation);
}

interface Category {
  id: number;
  name: string;
  picture_big?: string;
  picture_medium?: string;
}
interface Playlist {
  id: number;
  title: string;
  nb_tracks: number;
  public?: boolean;
}
export interface Recording extends DeezerTrack {
  artist: DeezerTrack["artist"] & { id: number; picture_big?: string; picture_medium?: string };
  album: NonNullable<DeezerTrack["album"]> & { id: number; title: string };
}

// Category names vary by requester country. The same tile key must work on every host.
const categoryKeys = new Map<number, string>([
  [116, "hip hop"],
  [165, "r and b"],
  [98, "classical"],
  [173, "soundtracks"],
  [169, "soul and funk"],
  [2, "african music"],
  [16, "asian music"],
  [75, "brazilian music"],
  [81, "indian music"],
  [197, "latin music"],
  [464, "heavy metal"],
  [106, "electro"],
  [95, "kids"],
]);
const aliases = new Map([
  ["rap", "hip hop"],
  ["rap/hip hop", "hip hop"],
  ["hip-hop", "hip hop"],
  ["rnb", "r and b"],
  ["r'n'b", "r and b"],
  ["dnb", "drum and bass"],
  ["d'n'b", "drum and bass"],
  ["klassik", "classical"],
  ["metal", "heavy metal"],
]);
export function genreKey(value: string) {
  const key = value
    .toLowerCase()
    .replace(/\s*&\s*|\s+'?n'?\s+/g, " and ")
    .replace(/\s+/g, " ")
    .trim();
  return aliases.get(key) ?? key;
}

export const DIRECTORY_TTL_MS = 24 * 60 * 60 * 1000;
const loadCategories = createSingleFlight<string, Map<string, Category>>();
let cached: { categories: Map<string, Category>; expires: number } | undefined;
export function resetCategories() {
  cached = undefined;
}
export async function categories() {
  if (cached && cached.expires > Date.now()) return cached.categories;
  return loadCategories("genres", async () => {
    const response = await genreList<Category>("/genre", "genre list");
    const categories = new Map<string, Category>();
    for (const item of response) {
      if (!Number.isSafeInteger(item?.id) || item.id <= 0 || typeof item.name !== "string" || !item.name) continue;
      const key = categoryKeys.get(item.id) ?? genreKey(item.name);
      if (isValidGenreKey(key)) categories.set(key, item);
    }
    if (!categories.size) throw new UpstreamUnavailableError("deezer", "No valid genre categories");
    cached = { categories, expires: Date.now() + DIRECTORY_TTL_MS };
    return categories;
  });
}

/** Use only an exact public playlist title for styles outside the chart taxonomy. */
export async function genreRecordings(tag: string, limit: number): Promise<Recording[]> {
  const key = genreKey(tag);
  const catalog = await categories();
  const category = catalog.get(key) ?? Array.from(catalog.values()).find((item) => genreKey(item.name) === key);
  let path: string;
  if (category) path = `/chart/${category.id}/tracks`;
  else {
    const matches = await genreList<Playlist>(
      `/search/playlist?q=${encodeURIComponent(key)}&limit=10`,
      "genre playlists",
    );
    const playlist = matches
      .filter(
        (p) =>
          p?.public === true &&
          Number.isSafeInteger(p.id) &&
          p.nb_tracks > 0 &&
          typeof p.title === "string" &&
          genreKey(p.title) === key,
      )
      .sort((a, b) => b.nb_tracks - a.nb_tracks)[0];
    if (!playlist) return [];
    path = `/playlist/${playlist.id}/tracks`;
  }
  const page = await genreList<Recording>(`${path}?limit=${limit}`, "genre recordings");
  return page.slice(0, limit);
}

export function cover(track: Recording) {
  return track.album?.cover_xl || track.album?.cover_big || track.album?.cover_medium;
}

// Only selected releases need a separate credit. Share simultaneous lookups
// across searches and bound provider concurrency across the process.
export const ALBUM_CONCURRENCY = 4;
const limitAlbum = createConcurrencyLimiter(ALBUM_CONCURRENCY);
const loadAlbum = createSingleFlight<number, NormalizedAlbum>();

export function genreAlbum(id: number) {
  return loadAlbum(id, () =>
    limitAlbum(async () => {
      const album = await genreRequest<Recording["album"] & { artist: { name: string } }>(
        `/album/${id}`,
        "album credit",
      );
      if (
        !album ||
        !Number.isSafeInteger(album.id) ||
        album.id <= 0 ||
        typeof album.title !== "string" ||
        !album.title.trim() ||
        typeof album.artist?.name !== "string" ||
        !album.artist.name.trim()
      ) {
        throw new UpstreamUnavailableError("deezer", "Missing album metadata");
      }
      // A playlist may refer to a superseded release. Use the complete
      // canonical album returned by Deezer, including its current ID.
      return {
        sourceService: "deezer",
        sourceId: String(album.id),
        title: album.title,
        artists: [album.artist.name.trim()],
        artworkUrl: album.cover_xl || album.cover_big || album.cover_medium,
        webUrl: `https://www.deezer.com/album/${album.id}`,
      };
    }),
  );
}
