/**
 * @file Persists a resolution and shapes the `UnifiedResolveSuccess` response.
 *
 * Both resolve operations end here: `POST /api/v1/resolve` and its one-request
 * companion `GET /api/v1/resolve`. They accept different input and offer
 * different follow-ups, but a resolved track, album or artist has to come back
 * identical from either, because the two are documented as the same operation
 * in two shapes and a caller may move between them.
 *
 * That is why these helpers live beside the resolvers rather than inside one
 * route: a second copy in the other route drifts, and the field that drifts is
 * not obvious from either side. `releaseDate` is the example to keep in mind,
 * because `normalizeReleaseDate` drops a bare year and cuts a timestamp back to
 * a date, so a copy that skips it returns a different string for the same
 * recording. The same holds for `resolveUrlAndRespond`, which decides whether
 * a URL is an album, an artist or a track, because one link has to reach the
 * same resolver from either operation.
 *
 * Every write past the main persist call is non-fatal. External ids, previews
 * and vinyl layouts enrich a response that is already correct without them, so
 * a failure there is logged and the resolve still succeeds. The vinyl layout is
 * only ever read here: a missing one is enriched in the background by
 * `resolveAlbumVinylLayout`, because Discogs would otherwise hold the response
 * for seconds.
 */
import type { UnifiedResolveSuccessResponse } from "@musiccloud/shared";
import { getRepository } from "../db/index.js";
import { log } from "../lib/infra/logger.js";
import { stripTrackingParams } from "../lib/platform/url.js";
import { preferredPreviewCandidate, previewObservation } from "../lib/preview-url.js";
import { normalizeReleaseDate } from "../lib/release-date.js";
import { toApiLinks } from "../lib/server/api-links.js";
import { shortUrlFor } from "../lib/server/short-url.js";
import { type AlbumResolutionResult, resolveAlbumUrl } from "./album-resolver.js";
import { type ArtistResolutionResult, resolveArtistUrl } from "./artist-resolver.js";
import { pickRecordingArtworkUrl } from "./artwork.js";
import { saveExternalIdsLogged } from "./external-ids.js";
import { filterDisabledLinks } from "./index.js";
import { persistResolution } from "./persist-resolution.js";
import { classifyMusicUrl } from "./plugins/registry.js";
import { isTrackPreviewRefreshable } from "./preview-refresh.js";
import { fromCachedLinks, toStoredLinks } from "./resolved-links.js";
import { expandShortLink, persistLateTrackLinks, type ResolutionResult, resolveQuery } from "./resolver.js";
import { resolveAlbumVinylLayout, resolveTrackVinylLayout } from "./track-vinyl-layout.js";

/**
 * Persists a resolved track with its cross-service links and returns the track
 * variant of the unified response.
 *
 * @param result - The resolver's output for one recording, carrying the source
 *   track, the matched links, and any external ids observed along the way.
 * @param origin - Public origin the share URL is built on. It comes from
 *   configuration rather than from the request, so a share URL always points at
 *   the public site whichever host answered.
 * @returns The `track` variant, including the persisted id and share URL.
 */
export async function persistTrackAndRespond(
  result: ResolutionResult,
  origin: string,
): Promise<UnifiedResolveSuccessResponse> {
  const { trackId, shortId, refreshedPreviewUrl, artistCredits, canonical } = await persistResolution(result);
  // A concurrent request may have committed this release with a different
  // protected cover. Return its metadata and the combined persisted links.
  if (canonical) {
    result = {
      ...result,
      sourceTrack: { ...canonical.track, artworkUrl: pickRecordingArtworkUrl(canonical.track.artworkUrl) },
      links: await filterDisabledLinks(fromCachedLinks(canonical.links)),
    };
  }
  // Services that missed the response deadline are stored once they answer,
  // detached from this request so the response does not wait for them.
  if (result.lateLinks) void persistLateTrackLinks(trackId, result.lateLinks);
  const repo = await getRepository();
  const vinylLayout = await resolveTrackVinylLayout(repo, result.sourceTrack);
  const shortUrl = shortUrlFor(origin, shortId);

  return {
    type: "track",
    id: trackId,
    shortUrl,
    track: {
      title: result.sourceTrack.title,
      artists: result.sourceTrack.artists,
      artistCredits,
      albumName: result.sourceTrack.albumName,
      artworkUrl: result.sourceTrack.artworkUrl,
      durationMs: result.sourceTrack.durationMs,
      isrc: result.sourceTrack.isrc,
      releaseDate: normalizeReleaseDate(result.sourceTrack.releaseDate) ?? undefined,
      isExplicit: result.sourceTrack.isExplicit,
      previewUrl: refreshedPreviewUrl,
      previewRefreshable:
        (!refreshedPreviewUrl && isTrackPreviewRefreshable(result.sourceTrack.isrc, result.links)) || undefined,
      vinylLayout,
    },
    links: toApiLinks(result.links, { stripTracking: true }),
  };
}

/**
 * Persists a resolved album with its cross-service links and returns the album
 * variant of the unified response.
 *
 * Cached ids bypass canonical persistence because gap filling has already
 * stored its enrichment. Rewriting that snapshot could overwrite a concurrent
 * operator cover and undo the artwork compare-and-set boundary.
 *
 * @param result - The resolver's output for one album, including cached ids.
 * @param origin - Public origin the share URL is built on.
 * @returns The `album` variant, including the persisted id and share URL.
 */
export async function persistAlbumAndRespond(
  result: AlbumResolutionResult,
  origin: string,
): Promise<UnifiedResolveSuccessResponse> {
  const repo = await getRepository();

  // The same choice the track resolver and the share page's SQL make: a usable
  // Deezer preview wins over the source service's.
  const preview = preferredPreviewCandidate([
    { service: result.sourceAlbum.sourceService, previewUrl: result.sourceAlbum.topTrackPreviewUrl },
    ...result.links.map((link) => ({ service: link.service, previewUrl: link.topTrackPreviewUrl })),
  ]);
  const previewUrl = preview?.previewUrl;
  const previewService = preview?.service;

  const cachedIdentity =
    result.albumId && result.shortId
      ? { albumId: result.albumId, shortId: result.shortId, artistCredits: result.sourceAlbum.artistCredits ?? [] }
      : undefined;
  const { albumId, shortId, artistCredits } =
    cachedIdentity ??
    (await repo.persistAlbumWithLinks({
      sourceAlbum: {
        ...result.sourceAlbum,
        sourceUrl: result.sourceAlbum.webUrl,
        previewUrl,
      },
      links: toStoredLinks(result.links, { stripTracking: true }),
    }));

  // Persist the resolved album preview into `album_previews`. The
  // canonical `albums` row no longer carries a preview column; reads
  // pull the best preview from `album_previews` via subquery.
  if (!cachedIdentity && previewUrl && previewService) {
    try {
      await repo.upsertAlbumPreview(albumId, previewObservation(previewService, previewUrl));
    } catch (err) {
      log.debug("Resolve", "Album preview persist failed:", err instanceof Error ? err.message : String(err));
    }
  }

  await saveExternalIdsLogged(repo, "album", albumId, result.externalIds, "Album external-id persist failed:");

  const vinylLayout = await resolveAlbumVinylLayout(repo, {
    artists: result.sourceAlbum.artists,
    title: result.sourceAlbum.title,
    albumId,
  });

  const shortUrl = shortUrlFor(origin, shortId);

  return {
    type: "album",
    id: albumId,
    shortUrl,
    album: {
      title: result.sourceAlbum.title,
      artists: result.sourceAlbum.artists,
      artistCredits,
      releaseDate: normalizeReleaseDate(result.sourceAlbum.releaseDate) ?? undefined,
      totalTracks: result.sourceAlbum.totalTracks,
      artworkUrl: result.sourceAlbum.artworkUrl,
      label: result.sourceAlbum.label,
      upc: result.sourceAlbum.upc,
      previewUrl,
      vinylLayout: vinylLayout ?? null,
    },
    links: toApiLinks(result.links, { stripTracking: true }),
  };
}

/**
 * Persists a resolved artist with its cross-service links and returns the
 * artist variant of the unified response.
 *
 * @param result - The resolver's output for one artist.
 * @param origin - Public origin the share URL is built on.
 * @returns The `artist` variant, including the persisted id and share URL.
 */
export async function persistArtistAndRespond(
  result: ArtistResolutionResult,
  origin: string,
): Promise<UnifiedResolveSuccessResponse> {
  const repo = await getRepository();

  const { artistId, shortId } = await repo.persistArtistWithLinks({
    sourceArtist: {
      ...result.sourceArtist,
      sourceUrl: result.sourceArtist.webUrl,
    },
    links: toStoredLinks(result.links, { stripTracking: true }),
  });

  await saveExternalIdsLogged(repo, "artist", artistId, result.externalIds, "Artist external-id persist failed:");

  const shortUrl = shortUrlFor(origin, shortId);

  return {
    type: "artist",
    id: artistId,
    shortUrl,
    artist: {
      name: result.sourceArtist.name,
      imageUrl: result.sourceArtist.imageUrl,
      genres: result.sourceArtist.genres,
    },
    links: toApiLinks(result.links, { stripTracking: true }),
  };
}

/**
 * Resolves a streaming-service URL by what it points at, persists the result,
 * and returns the matching variant of the unified response.
 *
 * Tracking parameters are stripped twice. The first pass cleans what the caller
 * pasted before `expandShortLink` sees it, and the second cleans what the
 * short-link target redirected to, because those targets often add fresh ones.
 * Skipping either pass stores the same recording under two URLs. The expansion
 * comes before the classification, because the path that tells an album from an
 * artist from a track exists only in the expanded URL.
 *
 * `classifyMusicUrl` asks the plugins' own detectors, so a link reaches the
 * pipeline whose adapter will fetch it. A URL that no plugin claims goes to the
 * track pipeline, where `validateMusicUrl` names what is wrong with it.
 *
 * @param query - The URL as the caller sent it. `resolveQuery` reads this form
 *   to recognise a Last.fm link and to reject playlists and podcasts.
 * @param origin - Public origin the share URL is built on.
 * @returns The `album`, `artist` or `track` variant.
 */
export async function resolveUrlAndRespond(query: string, origin: string): Promise<UnifiedResolveSuccessResponse> {
  const expanded = await expandShortLink(stripTrackingParams(query));
  const cleanUrl = stripTrackingParams(expanded);
  switch (classifyMusicUrl(cleanUrl)) {
    case "album":
      return persistAlbumAndRespond(await resolveAlbumUrl(cleanUrl), origin);
    case "artist":
      return persistArtistAndRespond(await resolveArtistUrl(cleanUrl), origin);
    default:
      return persistTrackAndRespond(await resolveQuery(query, expanded), origin);
  }
}
