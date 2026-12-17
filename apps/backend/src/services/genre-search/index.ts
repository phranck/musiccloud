/** ListenBrainz genre discovery with Deezer destinations. */
import type {
  GenreAlbumCandidate,
  GenreArtistCandidate,
  GenreBrowseResponse,
  GenreSearchResponse,
  GenreTrackCandidate,
  NormalizedAlbum,
  NormalizedArtist,
  NormalizedTrack,
} from "../types.js";
import { searchByGenre } from "./brainz.js";
import { getGenreBrowseGrid } from "./genre-directory.js";
import { GENRE_QUERY_PREFIX_PATTERN, parseGenreQuery } from "./parser.js";
import { buildGenreSearchEnvelope } from "./search-envelope.js";

export type { ParsedGenreQuery } from "./parser.js";
export { GenreQueryParseError, parseGenreQuery } from "./parser.js";

/**
 * The whole genre-browse query, `genre:?`: the {@link GENRE_QUERY_PREFIX_PATTERN}
 * followed by a single `?` and nothing else apart from whitespace. Built from
 * the prefix pattern so the browse and the search agree on what a `genre:`
 * prefix is.
 */
const GENRE_BROWSE_QUERY_PATTERN = new RegExp(
  `${GENRE_QUERY_PREFIX_PATTERN.source}\\s*\\?\\s*$`,
  GENRE_QUERY_PREFIX_PATTERN.flags,
);

/**
 * Check whether the query is a genre-browse request (`genre:?`).
 * Must be called before `runGenreSearch` to intercept the special case.
 *
 * @param query - The raw resolve query as the user typed it.
 * @returns `true` when the query is the `genre:` prefix, in any spelling
 *   {@link GENRE_QUERY_PREFIX_PATTERN} accepts, followed only by `?`.
 */
export function isGenreBrowseQuery(query: string): boolean {
  return GENRE_BROWSE_QUERY_PATTERN.test(query);
}

/**
 * Return the genre browse grid (stored genres with their unique illustrations).
 */
export async function runGenreBrowse(): Promise<GenreBrowseResponse> {
  const genres = await getGenreBrowseGrid();
  return { status: "genre-browse", genres };
}

/**
 * Parse and run a genre-search query, returning the discriminated-union
 * response variant built by {@link buildGenreSearchEnvelope}.
 *
 * @param queryString - The raw `genre: ...` query.
 * @returns The `genre-search` response with the Deezer candidates of every requested column.
 * @throws {GenreQueryParseError} on syntactic errors
 */
export async function runGenreSearch(queryString: string): Promise<GenreSearchResponse> {
  const parsed = parseGenreQuery(queryString);

  const raw = await searchByGenre({
    genres: parsed.genres,
    vibe: parsed.vibe,
    tracks: parsed.tracks ?? 0,
    albums: parsed.albums ?? 0,
    artists: parsed.artists ?? 0,
  });

  // The genre search was asked for each column's count, so its lists map as they are.
  return buildGenreSearchEnvelope(parsed, {
    tracks: () => raw.tracks.map(toTrackCandidate),
    albums: () => raw.albums.map(toAlbumCandidate),
    artists: () => raw.artists.map(toArtistCandidate),
  });
}

/**
 * Check whether the query is a genre search, which the route hands to
 * `runGenreSearch`. A `genre:?` query matches as well, so callers test
 * `isGenreBrowseQuery` first.
 *
 * @param query - The raw resolve query as the user typed it.
 * @returns `true` when the query starts with the `genre:` prefix in any
 *   spelling {@link GENRE_QUERY_PREFIX_PATTERN} accepts, such as `genre : rock`.
 */
export function isGenreSearchQuery(query: string): boolean {
  return GENRE_QUERY_PREFIX_PATTERN.test(query);
}

// ─── Mappers: NormalizedX → GenreXCandidate ─────────────────────────────────

function toTrackCandidate(t: NormalizedTrack): GenreTrackCandidate {
  return {
    id: t.sourceId,
    title: t.title,
    artists: t.artists,
    albumName: t.albumName,
    artworkUrl: t.artworkUrl,
    durationMs: t.durationMs,
    webUrl: t.webUrl,
  };
}

function toAlbumCandidate(a: NormalizedAlbum): GenreAlbumCandidate {
  return {
    id: a.sourceId,
    title: a.title,
    artists: a.artists,
    artworkUrl: a.artworkUrl,
    webUrl: a.webUrl,
  };
}

function toArtistCandidate(a: NormalizedArtist): GenreArtistCandidate {
  return {
    id: a.sourceId,
    name: a.name,
    imageUrl: a.imageUrl,
    webUrl: a.webUrl,
  };
}
