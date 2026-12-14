/**
 * Builds the wire `ArtistInfoResponse` for the Creative-Commons right column
 * from Jamendo data, so a CC result reuses the commercial `AnimatedArtistColumn`
 * (Profile + Popular Tracks + Similar Tracks + Events) verbatim — only the data
 * source differs. The profile (image, genres, bio) comes from Jamendo's
 * `/artists?include=musicinfo`; popularity/followers/scrobbles stay null and
 * `similarArtists` empty because Jamendo exposes no listener counts and no
 * similar-artist graph. `events` is empty (that card self-hides), and "similar
 * artists" is realised as similar TRACKS by other artists.
 */

import type { CcArtistInfoResponse, CcArtistProfile, CcArtistTopTrack, CcSimilarArtistTrack } from "@musiccloud/shared";
import { log } from "../../lib/infra/logger.js";
import { stratifiedSample } from "../genre-search/sampler.js";
import { ccCandidateId } from "./cc-resolver.js";
import { getCcArtistMusicInfo, getSimilarCcTracks } from "./jamendo/client.js";
import type { CcTrack } from "./jamendo/types.js";

/** Upper bound on similar tracks shown in the column. */
const CC_SIMILAR_TRACKS_LIMIT = 12;

/**
 * Size of the popular-track pool fetched before sampling. Pulling a wider pool
 * (5× the shown count) and random-sampling it — instead of taking the fixed
 * top-N — stops successive similar-track hops within one genre cluster from
 * surfacing the identical most-popular tracks every time.
 */
const CC_SIMILAR_POOL_SIZE = CC_SIMILAR_TRACKS_LIMIT * 5;

/**
 * Maps a CC track to the wire {@link ArtistTopTrack} shape the shared artist
 * column consumes. The `deezerUrl` slot carries the `jamendo:<id>` candidate id
 * so a row click resolves through the CC endpoint (the column's resolve handler
 * reads exactly that field). `shortId` is null — CC column tracks are not
 * persisted until the row is clicked.
 *
 * @param track - A CC track from the column or the similar list.
 * @returns The track in the shape the shared artist column renders.
 */
function toArtistTopTrack(track: CcTrack): CcArtistTopTrack {
  return {
    title: track.title,
    artists: [track.artistName],
    albumName: track.albumName ?? null,
    artworkUrl: track.artworkUrl ?? null,
    durationMs: track.durationMs ?? null,
    deezerUrl: ccCandidateId(track.jamendoId),
    shortId: null,
  };
}

/**
 * Keeps one track per artist — the first occurrence, which is the most popular
 * given Jamendo's `popularity_total` ordering — so the similar-tracks column
 * shows distinct artists rather than several tracks by the same one.
 *
 * @param tracks - The candidate pool, ordered by descending popularity.
 * @returns One track per artist, preserving the popularity order.
 */
function dedupeByArtist(tracks: CcTrack[]): CcTrack[] {
  const byArtist = new Map<string, CcTrack>();
  for (const track of tracks) {
    if (!byArtist.has(track.jamendoArtistId)) {
      byArtist.set(track.jamendoArtistId, track);
    }
  }
  return [...byArtist.values()];
}

/**
 * Builds the CC artist-column payload from Jamendo: `profile` carries the
 * artist's image, genres and bio (Jamendo `/artists?include=musicinfo`),
 * `topTracks` are the supplied column tracks (an album's tracks, or an artist's
 * / a track-artist's top tracks), and `similarArtistTracks` are tracks by OTHER
 * artists similar to the column's first track. A wider popular pool is fetched,
 * deduplicated to one track per artist, and randomly sampled (see
 * {@link stratifiedSample}) so repeated hops through one genre cluster surface
 * distinct artists instead of repeating the same top tracks; same-artist
 * results are filtered out so "similar tracks" is genuinely other artists.
 *
 * `popularity`/`followers`/`scrobbles` stay null and `similarArtists` empty,
 * because Jamendo has no listener counts and no similar-artist graph, and no
 * surrogate is invented. `bioUrl` is null, because a Jamendo biography has no
 * article address. `events` is empty (that card self-hides).
 *
 * Two throttled Jamendo calls: `getCcArtistMusicInfo` for the profile, plus
 * `getSimilarCcTracks` (skipped when there is no seed track). Both funnel
 * through the Jamendo transport in `jamendo/transport.ts`, so the shared burst
 * throttle still holds. Both are
 * best-effort: the column's core data is `columnTracks` (read from the DB on the
 * share page), so a Jamendo hiccup degrades the enrichment to an empty similar
 * list / null profile instead of throwing — the share page never 404s on it.
 *
 * @param artistName - The entity's artist name (column header context).
 * @param jamendoArtistId - The Jamendo artist id whose profile to fetch.
 * @param columnTracks - The "popular tracks" position: album tracks or top tracks.
 * @returns The artist-info payload for the shared `AnimatedArtistColumn`.
 */
export async function buildCcArtistInfo(
  artistName: string,
  jamendoArtistId: string,
  columnTracks: CcTrack[],
): Promise<CcArtistInfoResponse> {
  const seed = columnTracks[0];

  const [similarResult, profileResult] = await Promise.allSettled([
    seed ? getSimilarCcTracks(seed.jamendoId, CC_SIMILAR_POOL_SIZE) : Promise.resolve([]),
    getCcArtistMusicInfo(jamendoArtistId),
  ]);

  let similarArtistTracks: CcSimilarArtistTrack[] = [];
  try {
    if (similarResult.status === "rejected") throw similarResult.reason;
    const candidates = dedupeByArtist(
      similarResult.value.filter((track) => track.jamendoArtistId !== seed?.jamendoArtistId),
    );
    similarArtistTracks = stratifiedSample(candidates, CC_SIMILAR_TRACKS_LIMIT).map((track) => ({
      artistName: track.artistName,
      track: toArtistTopTrack(track),
    }));
  } catch (error) {
    log.deviation(
      {
        component: "CcArtistInfo",
        errorCode: "MC-API-0004",
        jamendoArtistId,
        operation: "cc_similar_tracks",
        outcome: "empty_similar_tracks",
      },
      error,
    );
    similarArtistTracks = [];
  }

  let profile: CcArtistProfile | null = null;
  try {
    if (profileResult.status === "rejected") throw profileResult.reason;
    const musicInfo = profileResult.value;
    profile = musicInfo
      ? {
          imageUrl: musicInfo.imageUrl,
          genres: musicInfo.genres,
          bioSummary: musicInfo.bioSummary,
          bioUrl: null,
          popularity: null,
          followers: null,
          scrobbles: null,
          similarArtists: [],
        }
      : null;
  } catch (error) {
    log.deviation(
      {
        component: "CcArtistInfo",
        errorCode: "MC-API-0004",
        jamendoArtistId,
        operation: "cc_artist_profile",
        outcome: "profile_omitted",
      },
      error,
    );
    profile = null;
  }

  return {
    artistName,
    topTracks: columnTracks.map(toArtistTopTrack),
    profile,
    events: [],
    similarArtistTracks,
  };
}
