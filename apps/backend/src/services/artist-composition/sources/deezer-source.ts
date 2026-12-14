/**
 * Deezer composition source. Combines artist-search + fan-count + image
 * + top-tracks + related-artists helpers into a single ArtistPartial tagged
 * "deezer".
 *
 * Returns null if the artist is not found at Deezer; downstream merge
 * skips the entry and falls through to the next source per strategy.
 * Throws when any of the four requests failed, so the caller can tell an
 * outage apart from an artist Deezer does not know.
 */

import { fetchDeezerFanCount } from "../../plugins/deezer/artist-fans.js";
import { pickDeezerArtistImage } from "../../plugins/deezer/artist-image.js";
import { fetchDeezerRelatedArtistNames } from "../../plugins/deezer/artist-related.js";
import { searchDeezerArtist } from "../../plugins/deezer/artist-search.js";
import { fetchDeezerArtistTopTracks } from "../../plugins/deezer/artist-top-tracks.js";
import type { ArtistPartial } from "../types.js";

/** How many top tracks the source asks Deezer for, the number the artist column lists. */
const DEEZER_TOP_TRACK_LIMIT = 5;

/**
 * How many related artists the source asks Deezer for. The artist column
 * shows that many similar artists.
 */
const DEEZER_RELATED_ARTIST_LIMIT = 5;

/**
 * Reads Deezer's picture, fan count, top tracks and related artists for one
 * artist name.
 *
 * @param name - The artist name to search for.
 * @returns The Deezer partial, or `null` when Deezer knows no artist of that name.
 * @throws {UpstreamUnavailableError} when one of the requests failed.
 */
export async function fetchDeezerArtistPartial(name: string): Promise<ArtistPartial | null> {
  const hit = await searchDeezerArtist(name);
  if (!hit) return null;

  const [fans, topTracks, similarArtists] = await Promise.all([
    fetchDeezerFanCount(String(hit.id)),
    fetchDeezerArtistTopTracks(hit.id, DEEZER_TOP_TRACK_LIMIT),
    fetchDeezerRelatedArtistNames(hit.id, DEEZER_RELATED_ARTIST_LIMIT),
  ]);

  return {
    __source: "deezer",
    imageUrl: pickDeezerArtistImage(hit),
    followers: fans,
    topTracks,
    similarArtists,
  };
}
