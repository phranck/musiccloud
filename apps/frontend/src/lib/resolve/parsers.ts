import type {
  AlbumResolveSuccessResponse,
  ArtistResolveSuccessResponse,
  CcAlbumResolveSuccessResponse,
  CcAlbumSharePageResponse,
  CcArtistResolveSuccessResponse,
  CcArtistSharePageResponse,
  CcResolveSuccessResponse,
  CcTrackSharePageResponse,
  ParsedApiError,
  ResolveSuccessResponse,
  UnifiedResolveSuccessResponse,
  VinylLayout,
} from "@musiccloud/shared";
import {
  buildMetaLine,
  ENDPOINTS,
  ERROR_CODE_REGISTRY,
  formatUserMessage,
  PLATFORM_CONFIG,
  parseApiErrorResponse,
  Service,
} from "@musiccloud/shared";
import { commonCopy } from "@/copy/common";
import { creativeCommonsCopy } from "@/copy/creative-commons";
import { resultsCopy } from "@/copy/results";
import { catalogTextFromIds, labelAlbumTitleFrom, releaseYearFromDate } from "@/lib/media/lp-label";
import { apiLinksToPlatformLinks } from "@/lib/platform/api-links";
import { pathFromShortUrl } from "@/lib/share/short-url";
import {
  type ActiveResult,
  ActiveResultKind,
  type AlbumResult,
  type AppAction,
  AppStateType,
  type ArtistResult,
  type CcAlbumResult,
  type CcArtistResult,
  type CcResult,
  CcResultType,
  type CcTrackResult,
  type ReducerState,
  type ResolveUiError,
  type SongResult,
} from "@/lib/types/app";
import {
  type AlbumContentConfiguration,
  type ArtistContentConfiguration,
  type CcTrackContentConfiguration,
  MediaCardContentTypeValue,
  MediaKindValue,
  type ShareContentConfiguration,
  type SongContentConfiguration,
} from "@/lib/types/media-card";
import { type PlatformLink, visiblePlatforms } from "@/lib/types/platform";

// ---------------------------------------------------------------------------
// App state reducer
// ---------------------------------------------------------------------------

export function appReducer({ screen, stack }: ReducerState, action: AppAction): ReducerState {
  switch (action.type) {
    case "SUBMIT": {
      const compact = screen.type !== "idle" && screen.type !== "error";
      const loadingScreen = { type: "loading" as const, compact };
      // Navigating from genre-browse preserves the browse state for back-navigation.
      // Any other submission starts a fresh journey (stack cleared).
      if (screen.type === "genre-browse") return { screen: loadingScreen, stack: [...stack, screen] };
      return { screen: loadingScreen, stack: [] };
    }
    case "RESOLVE_SUCCESS":
      return { screen: { type: "result", active: action.active, resolved: action.resolved }, stack };
    case "RESTORE_SEARCH":
      return action.entry;
    case "DISAMBIGUATION":
      return {
        screen: {
          type: AppStateType.Disambiguation,
          mode: action.mode,
          query: action.query,
          candidates: action.candidates,
        },
        stack,
      };
    case "SELECT_CANDIDATE":
      if (screen.type === "disambiguation")
        return {
          screen: { type: "disambiguation_loading", candidates: screen.candidates, selectedId: action.selectedId },
          stack,
        };
      return { screen, stack };
    case "GENRE_BROWSE":
      return { screen: { type: "genre-browse", genres: action.genres }, stack };
    case "GENRE_SEARCH":
      return { screen: { type: "genre-search", payload: action.payload }, stack };
    case "SELECT_GENRE_RESULT":
      if (screen.type === "genre-search")
        return {
          screen: { type: "genre-search_loading", payload: screen.payload, selectedId: action.selectedId },
          stack: [...stack, screen],
        };
      return { screen, stack };
    case "NAV_BACK": {
      if (stack.length === 0) return { screen, stack };
      const restored = stack[stack.length - 1];
      return { screen: restored, stack: stack.slice(0, -1) };
    }
    case "ERROR":
      return { screen: { type: "error", error: action.error }, stack: [] };
    case "CLEAR_START":
      if (screen.type === "result")
        return { screen: { type: "clearing", active: screen.active, resolved: screen.resolved }, stack: [] };
      return { screen: { type: "idle" }, stack: [] };
    case "CLEAR":
      return { screen: { type: "idle" }, stack: [] };
    case "RESOLVE_CC_SUCCESS":
      return { screen: { type: AppStateType.CcResult, ccActive: action.ccActive }, stack };
  }
}

// ---------------------------------------------------------------------------
// Response parsers
// ---------------------------------------------------------------------------

export function parseResolveResponse(data: ResolveSuccessResponse): SongResult {
  const platforms = apiLinksToPlatformLinks(data.links);
  return {
    kind: "song",
    title: data.track.title,
    artist: data.track.artists.join(", "),
    album: data.track.albumName,
    releaseDate: data.track.releaseDate,
    durationMs: data.track.durationMs,
    isrc: data.track.isrc,
    isExplicit: data.track.isExplicit,
    artworkUrl: data.track.artworkUrl ?? "",
    previewUrl: data.track.previewUrl,
    vinylLayout: data.track.vinylLayout ?? undefined,
    platforms,
    shareUrl: data.shortUrl,
  };
}

function parseAlbumResolveResponse(data: AlbumResolveSuccessResponse): AlbumResult {
  const platforms = apiLinksToPlatformLinks(data.links);
  return {
    kind: "album",
    title: data.album.title,
    artist: data.album.artists.join(", "),
    releaseDate: data.album.releaseDate,
    totalTracks: data.album.totalTracks,
    artworkUrl: data.album.artworkUrl ?? "",
    label: data.album.label,
    upc: data.album.upc,
    previewUrl: data.album.previewUrl,
    vinylLayout: data.album.vinylLayout ?? undefined,
    platforms,
    shareUrl: data.shortUrl,
  };
}

function parseArtistResolveResponse(data: ArtistResolveSuccessResponse): ArtistResult {
  const platforms = apiLinksToPlatformLinks(data.links);
  return {
    kind: "artist",
    name: data.artist.name,
    imageUrl: data.artist.imageUrl ?? "",
    genres: data.artist.genres,
    platforms,
    shareUrl: data.shortUrl,
  };
}

export function parseUnifiedResolveResponse(data: UnifiedResolveSuccessResponse): ActiveResult {
  if (data.type === "artist") return parseArtistResolveResponse(data);
  if (data.type === "album") return parseAlbumResolveResponse(data);
  return parseResolveResponse(data);
}

/**
 * Maps a {@link CcResolveSuccessResponse} wire payload to a {@link CcTrackResult}
 * for use in the app state.
 *
 * Does **not** call `apiLinksToPlatformLinks` — CC tracks have no cross-service
 * links. `jamendoUrl` is sourced from the track's own `shareUrl` field (the
 * canonical Jamendo page); `shareUrl` is the musiccloud short URL from the
 * response envelope.
 *
 * @param data - The raw CC resolve success payload from the backend.
 * @returns A fully mapped `CcTrackResult` ready to be stored in app state.
 */
function parseCcResolveResponse(data: CcResolveSuccessResponse): CcTrackResult {
  return {
    kind: ActiveResultKind.CcSong,
    jamendoId: data.track.jamendoId,
    jamendoArtistId: data.track.jamendoArtistId,
    title: data.track.title,
    artist: data.track.artistName,
    album: data.track.albumName,
    releaseDate: data.track.releaseDate,
    durationMs: data.track.durationMs,
    artworkUrl: data.track.artworkUrl ?? "",
    vinylLayout: data.track.vinylLayout ?? undefined,
    streamUrl: data.track.streamUrl,
    licenseCcurl: data.track.licenseCcurl,
    downloadUrl: data.track.downloadUrl,
    downloadAllowed: data.track.downloadAllowed,
    waveform: data.track.waveform,
    jamendoUrl: data.track.shareUrl,
    shareUrl: data.shortUrl,
    musicInfo: data.track.musicInfo,
    stats: data.track.stats,
    proLicensing: data.track.proLicensing,
    proUrl: data.track.proUrl,
  };
}

/**
 * Maps a {@link CcAlbumResolveSuccessResponse} to a {@link CcAlbumResult} for the
 * app state. `artistInfo` (the album's tracks + similar tracks, built by the
 * backend) drives the shared artist column; `jamendoUrl` is the album's Jamendo
 * page and `shareUrl` is the musiccloud short URL.
 *
 * @param data - The raw CC album resolve success payload.
 * @returns A fully mapped `CcAlbumResult`.
 */
function parseCcAlbumResolveResponse(data: CcAlbumResolveSuccessResponse): CcAlbumResult {
  return {
    kind: ActiveResultKind.CcAlbum,
    jamendoId: data.album.jamendoId,
    title: data.album.name,
    artist: data.album.artistName,
    totalTracks: data.album.tracks.length,
    labelRightsText: ccRightsText(data.album.tracks.map((track) => track.licenseCcurl)),
    releaseDate: data.album.releaseDate,
    artworkUrl: data.album.artworkUrl ?? "",
    vinylLayout: data.album.vinylLayout ?? undefined,
    jamendoUrl: data.album.shareUrl,
    shareUrl: data.shortUrl,
    artistInfo: data.artistInfo,
  };
}

/**
 * Maps a {@link CcArtistResolveSuccessResponse} to a {@link CcArtistResult} for
 * the app state. `artistInfo` (the artist's top tracks + similar tracks) drives
 * the shared artist column.
 *
 * @param data - The raw CC artist resolve success payload.
 * @returns A fully mapped `CcArtistResult`.
 */
function parseCcArtistResolveResponse(data: CcArtistResolveSuccessResponse): CcArtistResult {
  return {
    kind: ActiveResultKind.CcArtist,
    jamendoId: data.artist.jamendoId,
    name: data.artist.name,
    labelRightsText: ccRightsText(data.artist.topTracks.map((track) => track.licenseCcurl)),
    imageUrl: data.artist.imageUrl ?? "",
    jamendoUrl: data.artist.shareUrl,
    shareUrl: data.shortUrl,
    artistInfo: data.artistInfo,
  };
}

/** The three CC resolve success shapes the CC endpoint returns for a query or candidate. */
export type CcResolveData = CcResolveSuccessResponse | CcAlbumResolveSuccessResponse | CcArtistResolveSuccessResponse;

/**
 * Maps a CC resolve success payload to its app-state {@link CcResult}, picking the
 * parser by the `cc-track` / `cc-album` / `cc-artist` discriminant.
 *
 * The single home for the type-to-parser mapping, shared by every CC resolve
 * path (the landing-state dispatch and the in-place `ccTrackResolver`).
 *
 * @param data - A CC resolve success payload (track, album, or artist).
 * @returns The equivalent {@link CcResult}.
 */
export function ccResolveDataToResult(data: CcResolveData): CcResult {
  if (data.type === CcResultType.CcAlbum) return parseCcAlbumResolveResponse(data);
  if (data.type === CcResultType.CcArtist) return parseCcArtistResolveResponse(data);
  return parseCcResolveResponse(data);
}

/**
 * A resolve request that came back with an error status.
 *
 * It holds the fields of the error body that were present and well typed, read
 * through the shared parser, so the landing page and the in-place row resolve
 * see a malformed body the same way.
 */
export class ResolveApiError extends Error {
  /** The fields of the error body that were present and well typed. */
  readonly body: ParsedApiError;

  /**
   * @param payload - The decoded JSON body of the failed response, or `null`
   *   when it was not JSON.
   */
  constructor(payload: unknown) {
    const body = parseApiErrorResponse(payload);
    super(body.message ?? body.error ?? "Resolve request failed");
    this.name = "ResolveApiError";
    this.body = body;
  }
}

/**
 * Classifies a failed resolve for the landing page.
 *
 * An error body without a code came from something in front of the backend,
 * such as a gateway's error page, so there is no code or incident reference to
 * show and the visitor gets the generic line.
 *
 * @param err - Whatever the resolve request threw.
 * @returns The failure as the landing page keeps it in its state.
 */
export function parseResolveError(err: unknown): ResolveUiError {
  if (err instanceof TypeError && err.message.includes("Failed to fetch")) return { kind: "offline" };
  if (err instanceof Error && err.name === "AbortError") return { kind: "timeout" };
  if (err instanceof ResolveApiError) {
    const { error: code, errorId, context, message } = err.body;
    return code === undefined ? { kind: "generic" } : { kind: "backend", code, errorId, context, message };
  }
  return { kind: "generic" };
}

/** A `{name}` placeholder that rendering left in a registry sentence. */
const UNRESOLVED_PLACEHOLDER = /\{\w+\}/;

/**
 * Renders the sentence a visitor reads for a failed resolve.
 *
 * A code the registry knows is rendered from the registry, which is where the
 * site's wording lives, because an adapter may have sent a technical message
 * for it. Any other code, and a registry sentence whose placeholders the
 * response did not fill, shows the message the response carried, or the
 * generic line with the code when it carried none. The error ID follows
 * wherever the response sent one, because it is what connects a visitor's
 * report to the one log line that explains it.
 *
 * @param error - The failure as {@link parseResolveError} classified it.
 * @returns The message for the error dialog.
 */
export function formatResolveErrorMessage(error: ResolveUiError): string {
  if (error.kind === "offline") return commonCopy.error.offline;
  if (error.kind === "timeout") return commonCopy.error.timeout;
  if (error.kind === "backend") {
    const message = backendErrorMessage(error);
    return error.errorId ? commonCopy.error.withErrorId(message, error.errorId) : message;
  }
  return commonCopy.error.generic;
}

function backendErrorMessage(error: Extract<ResolveUiError, { kind: "backend" }>): string {
  if (Object.hasOwn(ERROR_CODE_REGISTRY, error.code)) {
    const rendered = formatUserMessage(error.code, error.context);
    if (!UNRESOLVED_PLACEHOLDER.test(rendered)) return rendered;
  }
  return error.message ?? commonCopy.error.genericWithCode(error.code);
}

// ---------------------------------------------------------------------------
// Display configuration builders
// ---------------------------------------------------------------------------

/**
 * Extracts the leading short-id segment from a musiccloud short URL.
 *
 * Derives the path through {@link pathFromShortUrl} (which centralizes the
 * SSR/browser origin convention), strips leading slashes, and returns the first
 * path segment. Returns `undefined` when the URL has no usable segment.
 *
 * @param shortUrl - The short URL to read the id from.
 * @returns The short id (e.g. `abc123`), or `undefined` when none is present.
 */
function shortIdFromShortUrl(shortUrl: string): string | undefined {
  const shortId = pathFromShortUrl(shortUrl).replace(/^\/+/, "").split("/")[0];
  return shortId || undefined;
}

/**
 * Chooses the availability note under a result's platform grid.
 *
 * Counts only the links a visitor is shown, so the note agrees with the grid
 * above it: a result whose only link is a hidden service reads as not found.
 *
 * @param platforms - The result's platform links, hidden services included.
 * @returns The note for no, one or two shown platforms, or `undefined` for more.
 */
function getPlatformsInfo(platforms: PlatformLink[]): string | undefined {
  const shown = visiblePlatforms(platforms);
  if (shown.length === 0) return resultsCopy.notFound;
  if (shown.length === 2) return resultsCopy.foundOnTwoPlatforms;
  if (shown.length === 1) {
    const name = shown[0].displayName ?? PLATFORM_CONFIG[shown[0].platform]?.label ?? shown[0].platform;
    return resultsCopy.onlyAvailable(name);
  }
  return undefined;
}

/**
 * Builds an album's meta line, such as "11 tracks · 2009", so an album card reads
 * as an album rather than a track. Every album card, commercial or Creative
 * Commons, landing result or share page, takes its meta line from here.
 *
 * @param totalTracks - The album's track count, when known.
 * @param releaseDate - The release date; only its year is shown.
 * @returns The meta line, or `undefined` when neither part is known.
 */
export function albumMetaLine(totalTracks: number | undefined, releaseDate: string | undefined): string | undefined {
  const year = releaseDate?.slice(0, 4);
  return [totalTracks ? resultsCopy.albumTracks(totalTracks) : null, year].filter(Boolean).join(" · ") || undefined;
}

export function buildActiveConfig(
  active: ActiveResult,
): SongContentConfiguration | AlbumContentConfiguration | ArtistContentConfiguration {
  // CcTrackResult has no platforms — it is rendered via buildCcShareConfig (Task 4).
  // This guard keeps the union exhaustive; callers must not pass a CcTrackResult here.
  if (active.kind === ActiveResultKind.CcSong) {
    throw new Error("buildActiveConfig does not handle CcTrackResult — use buildCcShareConfig");
  }
  const platformsInfo = getPlatformsInfo(active.platforms);

  if (active.kind === "song") {
    return {
      type: "song",
      title: active.title,
      artist: active.artist,
      album: active.album,
      artworkUrl: active.artworkUrl,
      isExplicit: active.isExplicit,
      previewUrl: active.previewUrl,
      metaLine: buildMetaLine({ durationMs: active.durationMs, releaseDate: active.releaseDate }) || undefined,
      labelAlbumTitle: labelAlbumTitleFrom(active.album, active.title),
      labelReleaseYear: releaseYearFromDate(active.releaseDate),
      labelCatalogText: catalogTextFromIds({ isrc: active.isrc }),
      vinylLayout: active.vinylLayout,
      platforms: active.platforms,
      platformsLabel: resultsCopy.listenOn,
      platformsInfo,
      shareUrl: active.shareUrl,
      srAnnouncement: resultsCopy.found(active.title, active.artist),
    };
  }

  if (active.kind === "artist") {
    const genreLine = active.genres?.join(", ");

    return {
      type: "artist",
      title: active.name,
      artist: "",
      kindLine: resultsCopy.artistKind,
      artworkUrl: active.imageUrl,
      metaLine: genreLine || undefined,
      labelAlbumTitle: active.name,
      platforms: active.platforms,
      platformsLabel: resultsCopy.viewArtistOn,
      platformsInfo,
      shareUrl: active.shareUrl,
      srAnnouncement: resultsCopy.foundArtist(active.name),
    };
  }

  const year = active.releaseDate?.slice(0, 4);

  return {
    type: "album",
    title: active.title,
    artist: active.artist,
    artworkUrl: active.artworkUrl,
    previewUrl: active.previewUrl,
    metaLine: albumMetaLine(active.totalTracks, active.releaseDate),
    labelAlbumTitle: active.title,
    labelReleaseYear: year,
    labelCatalogText: catalogTextFromIds({ label: active.label, upc: active.upc }),
    vinylLayout: active.vinylLayout,
    platforms: active.platforms,
    platformsLabel: resultsCopy.openAlbumOn,
    platformsInfo,
    shareUrl: active.shareUrl,
    srAnnouncement: resultsCopy.foundAlbum(active.title, active.artist),
  };
}

export function buildShareConfigFromActive(active: ActiveResult): ShareContentConfiguration {
  // CcTrackResult has no platforms — it is rendered via buildCcShareConfig (Task 4).
  // This guard keeps the union exhaustive; callers must not pass a CcTrackResult here.
  if (active.kind === ActiveResultKind.CcSong) {
    throw new Error("buildShareConfigFromActive does not handle CcTrackResult — use buildCcShareConfig");
  }
  const platformsInfo = getPlatformsInfo(active.platforms);
  const shortId = shortIdFromShortUrl(active.shareUrl);

  if (active.kind === "artist") {
    return {
      type: "share",
      title: active.name,
      artist: "",
      kindLine: resultsCopy.artistKind,
      artworkUrl: active.imageUrl,
      metaLine: active.genres?.join(", ") || undefined,
      labelAlbumTitle: active.name,
      platforms: active.platforms,
      platformsLabel: resultsCopy.viewArtistOn,
      platformsInfo,
      shortUrl: active.shareUrl,
      shortId,
    };
  }

  if (active.kind === "album") {
    const year = active.releaseDate?.slice(0, 4);

    return {
      type: "share",
      title: active.title,
      artist: active.artist,
      artworkUrl: active.artworkUrl,
      previewUrl: active.previewUrl,
      metaLine: albumMetaLine(active.totalTracks, active.releaseDate),
      labelAlbumTitle: active.title,
      labelReleaseYear: year,
      labelCatalogText: catalogTextFromIds({ label: active.label, upc: active.upc }),
      vinylLayout: active.vinylLayout,
      platforms: active.platforms,
      platformsLabel: resultsCopy.openAlbumOn,
      platformsInfo,
      shortUrl: active.shareUrl,
      shortId,
    };
  }

  return {
    type: "share",
    title: active.title,
    artist: active.artist,
    album: active.album,
    artworkUrl: active.artworkUrl,
    isExplicit: active.isExplicit,
    previewUrl: active.previewUrl,
    metaLine: buildMetaLine({ durationMs: active.durationMs, releaseDate: active.releaseDate }) || undefined,
    labelAlbumTitle: labelAlbumTitleFrom(active.album, active.title),
    labelReleaseYear: releaseYearFromDate(active.releaseDate),
    labelCatalogText: catalogTextFromIds({ isrc: active.isrc }),
    vinylLayout: active.vinylLayout,
    platforms: active.platforms,
    platformsLabel: resultsCopy.listenOn,
    platformsInfo,
    shortUrl: active.shareUrl,
    shortId,
  };
}

/** Human-readable label for a Creative Commons clause segment (`by`, `nc`, …). */
const CC_CLAUSE_LABELS: Record<string, string> = {
  by: "BY",
  nc: "NC",
  nd: "ND",
  sa: "SA",
  zero: "0",
};

/**
 * The two path roots a Creative Commons deed URL can start with.
 *
 * Stored as a domain-literal namespace (not inline string comparisons) so the
 * `kind` discriminant in {@link ccLicenseLabel} compares against a single source
 * of truth, satisfying the domain-literals Doctor rule.
 */
const CcDeedKind = {
  Licenses: "licenses",
  PublicDomain: "publicdomain",
} as const;

/**
 * Derives a display label such as `CC BY-NC-ND 3.0` from a canonical Creative
 * Commons deed URL.
 *
 * The Jamendo `licenseCcurl` follows the shape
 * `https://creativecommons.org/licenses/<clauses>/<version>/`, where `<clauses>`
 * is a dash-separated list (`by`, `by-nc-nd`, …) and `<version>` is the licence
 * version (`3.0`, `4.0`). Public-domain dedications use the `publicdomain/zero`
 * path. We keep this intentionally small (KISS): unknown clause tokens are
 * upper-cased verbatim so any future CC variant still renders something useful.
 *
 * @param url - The canonical CC deed URL, or `undefined` when Jamendo omits it.
 * @returns A short licence label (e.g. `CC BY 4.0`), or `undefined` when the URL
 *   is missing or cannot be parsed into the expected `/licenses|publicdomain/…`
 *   shape.
 */
function ccLicenseLabel(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const segments = new URL(url).pathname.split("/").filter(Boolean);
    // Expected: ["licenses", "<clauses>", "<version>"] or
    //           ["publicdomain", "zero", "<version>"].
    const kind = segments[0];
    if (kind !== CcDeedKind.Licenses && kind !== CcDeedKind.PublicDomain) return undefined;
    const clauses = segments[1];
    const version = segments[2];
    if (!clauses) return undefined;
    const clauseLabel = clauses
      .split("-")
      .map((clause) => CC_CLAUSE_LABELS[clause] ?? clause.toUpperCase())
      .join("-");
    return ["CC", clauseLabel, version].filter(Boolean).join(" ");
  } catch {
    return undefined;
  }
}

/**
 * The rights text printed on a Creative Commons record's label: the license all
 * of its tracks share, such as `CC BY-NC-SA 3.0`, or "CC" where they differ or
 * none can be read. The label falls back to "GEMA" when it receives nothing,
 * and Creative Commons music is never GEMA-managed, so every CC record sets it.
 *
 * @param licenseCcurls - The license deed URL of each track on the record.
 * @returns The rights text for the label.
 */
export function ccRightsText(licenseCcurls: readonly (string | undefined)[]): string {
  const labels = new Set(licenseCcurls.map(ccLicenseLabel));
  const [onlyLabel] = labels;
  return labels.size === 1 && onlyLabel ? onlyLabel : creativeCommonsCopy.recordRights;
}

/**
 * Builds a {@link CcTrackContentConfiguration} from a resolved CC track result.
 *
 * Mirrors the song branch of {@link buildShareConfigFromActive} but omits
 * `platforms` / `platformsLabel` (CC tracks have no cross-service links) and
 * fills the CC-specific fields (`streamUrl`, `licenseCcurl`, `licenseLabel`,
 * `attribution`, `downloadUrl`, `downloadAllowed`, `waveform`).
 *
 * The `attribution` field is kept simple (artist name only) to stay KISS. The
 * `licenseLabel` is parsed here from `licenseCcurl` via {@link ccLicenseLabel}
 * so the presentational `CcInfoCard` consumes a ready label; `licenseCcurl`
 * stays in the config for the deed link and as the verbatim fallback.
 *
 * @param cc - The resolved CC track from app state.
 * @returns A fully populated `CcTrackContentConfiguration`.
 */
function buildCcShareConfig(cc: CcTrackResult): CcTrackContentConfiguration {
  const shortId = shortIdFromShortUrl(cc.shareUrl);
  return {
    type: "cc-track",
    title: cc.title,
    artist: cc.artist,
    album: cc.album,
    artworkUrl: cc.artworkUrl,
    metaLine: buildMetaLine({ durationMs: cc.durationMs, releaseDate: cc.releaseDate }) || undefined,
    labelAlbumTitle: labelAlbumTitleFrom(cc.album, cc.title),
    labelReleaseYear: releaseYearFromDate(cc.releaseDate),
    // CC tracks are GEMA-free: show the licence in the top-left rights field
    // (replacing "GEMA") and leave the center catalog field empty (no ISRC).
    labelRightsText: ccRightsText([cc.licenseCcurl]),
    srAnnouncement: resultsCopy.found(cc.title, cc.artist),
    shortUrl: cc.shareUrl,
    shortId,
    streamUrl: cc.streamUrl,
    licenseCcurl: cc.licenseCcurl,
    licenseLabel: ccLicenseLabel(cc.licenseCcurl),
    attribution: cc.artist,
    downloadUrl: cc.downloadUrl,
    downloadAllowed: cc.downloadAllowed,
    artistJamendoUrl: jamendoArtistProfileUrl(cc.jamendoArtistId),
    waveform: cc.waveform,
    musicInfo: cc.musicInfo,
    stats: cc.stats,
    proLicensing: cc.proLicensing,
    proUrl: cc.proUrl,
    jamendoTrackId: cc.jamendoId,
  };
}

/**
 * Builds the Jamendo artist-profile URL from a Jamendo artist id. The numeric-id
 * form `https://www.jamendo.com/artist/<id>` resolves to the artist's public
 * profile page (verified against Jamendo), so no name slug is needed.
 *
 * @param jamendoArtistId - The Jamendo artist id, or undefined.
 * @returns The profile URL, or undefined when no id is present.
 */
function jamendoArtistProfileUrl(jamendoArtistId: string | undefined): string | undefined {
  return jamendoArtistId ? `https://www.jamendo.com/artist/${jamendoArtistId}` : undefined;
}

/**
 * Builds the {@link MediaSummaryCard}-compatible header config for a CC entity
 * (album or artist), reusing the same `type: "share"` shape the commercial media
 * card uses. Its one platform link is the entity's Jamendo page, so the services
 * card lists Jamendo the way it lists Spotify for a commercial result; a CC
 * entity has no cross-service links. No `previewUrl`: an album/artist has no
 * single stream, so the summary card renders cover + info + share without a
 * player. The CC track card's {@link ccTrackToShareConfig} builds on this base too (DRY).
 *
 * @param opts.title - Header primary line (album title or artist name).
 * @param opts.artist - Header secondary line (album artist; empty for an artist).
 * @param opts.artworkUrl - Cover / avatar URL.
 * @param opts.metaLine - Optional pre-built meta line.
 * @param opts.jamendoUrl - The entity's Jamendo page; without it the services
 *   card has nothing to list and hides itself.
 * @param opts.platformsLabel - Services card title, matching the entity kind.
 * @param opts.kindLine - Second display row for an artist, which has no artist to
 *   name there.
 * @param opts.shortUrl - musiccloud short URL backing the share button.
 * @returns The share-content configuration for the entity header.
 */
function buildCcEntityHeaderConfig(opts: {
  title: string;
  artist: string;
  artworkUrl: string;
  metaLine?: string;
  labelAlbumTitle?: string;
  labelReleaseYear?: string;
  labelCatalogText?: string;
  labelRightsText?: string;
  vinylLayout?: VinylLayout;
  jamendoUrl?: string;
  platformsLabel: string;
  kindLine?: string;
  shortUrl: string;
}): ShareContentConfiguration {
  return {
    type: MediaCardContentTypeValue.Share,
    title: opts.title,
    artist: opts.artist,
    kindLine: opts.kindLine,
    artworkUrl: opts.artworkUrl,
    metaLine: opts.metaLine,
    labelAlbumTitle: opts.labelAlbumTitle,
    labelReleaseYear: opts.labelReleaseYear,
    labelCatalogText: opts.labelCatalogText,
    labelRightsText: opts.labelRightsText,
    vinylLayout: opts.vinylLayout,
    platforms: opts.jamendoUrl ? [{ platform: Service.Jamendo, url: opts.jamendoUrl }] : [],
    platformsLabel: opts.platformsLabel,
    shortUrl: opts.shortUrl,
  };
}

/**
 * Builds the {@link MediaSummaryCard} config for a resolved CC track: the shared
 * entity header plus the full-stream player (`previewUrl = streamUrl`) and album
 * line. The audio player seeds a placeholder duration and overrides it from the
 * real stream, so passing the full stream URL plays the whole track. Used as
 * `ShareLayout.config` for the CC track page (the CC license/attribution lives in
 * the separate `CcInfoCard` secondary slot).
 *
 * @param cc - The resolved CC track from app state.
 * @returns The share-content configuration for the track's left media card.
 */
function ccTrackToShareConfig(cc: CcTrackResult): ShareContentConfiguration {
  return {
    ...buildCcEntityHeaderConfig({
      title: cc.title,
      artist: cc.artist,
      artworkUrl: cc.artworkUrl,
      metaLine: buildMetaLine({ durationMs: cc.durationMs, releaseDate: cc.releaseDate }) || undefined,
      labelAlbumTitle: labelAlbumTitleFrom(cc.album, cc.title),
      labelReleaseYear: releaseYearFromDate(cc.releaseDate),
      // GEMA-free: licence goes in the top-left rights field; center stays empty.
      labelRightsText: ccRightsText([cc.licenseCcurl]),
      vinylLayout: cc.vinylLayout,
      jamendoUrl: cc.jamendoUrl,
      platformsLabel: resultsCopy.listenOn,
      shortUrl: cc.shareUrl,
    }),
    album: cc.album,
    // CC audio is streamed through our same-origin proxy, not Jamendo directly:
    // Jamendo omits the Range CORS headers the crossorigin player needs. The
    // proxy defaults to mp32 (256k) when no format query is present.
    previewUrl: ENDPOINTS.frontend.ccAudio(cc.jamendoId),
    mediaKind: MediaKindValue.Song,
    ccJamendoArtistId: cc.jamendoArtistId,
    shortId: shortIdFromShortUrl(cc.shareUrl),
  };
}

/**
 * The per-kind {@link ShareLayout} inputs for a resolved Creative-Commons entity.
 *
 * The left media card is always a {@link ShareContentConfiguration}; for a CC
 * track its `ccInfoContent` carries the license / attribution block rendered as
 * the `CcInfoCard` secondary; album and artist carry none. Every kind lists its
 * Jamendo page in the services card.
 *
 * @property config - The media-card configuration for the left column (a CC
 *   track's config additionally carries `ccInfoContent` / `ccJamendoArtistId`).
 * @property artistName - The artist name used to drive the shared artist column.
 */
export interface CcResultShareProps {
  config: ShareContentConfiguration;
  artistName: string;
}

/**
 * Maps a resolved CC entity (track, album or artist) to the per-kind
 * {@link ShareLayout} inputs.
 *
 * Owns the `kind` branching that used to live inline in the landing page: album
 * and artist build a {@link buildCcEntityHeaderConfig} header; a track builds its
 * {@link ccTrackToShareConfig} player config with the {@link buildCcShareConfig}
 * license block folded into `config.ccInfoContent`, so the secondary card follows
 * the config through an in-place resolve.
 *
 * @param ccActive - The resolved CC entity from app state.
 * @returns The `config` and `artistName` for ShareLayout.
 */
export function ccResultToShareProps(ccActive: CcResult): CcResultShareProps {
  if (ccActive.kind === ActiveResultKind.CcAlbum) {
    return {
      config: buildCcEntityHeaderConfig({
        title: ccActive.title,
        artist: ccActive.artist,
        artworkUrl: ccActive.artworkUrl,
        metaLine: albumMetaLine(ccActive.totalTracks, ccActive.releaseDate),
        labelAlbumTitle: ccActive.title,
        labelReleaseYear: releaseYearFromDate(ccActive.releaseDate),
        labelRightsText: ccActive.labelRightsText,
        vinylLayout: ccActive.vinylLayout,
        jamendoUrl: ccActive.jamendoUrl,
        platformsLabel: resultsCopy.openAlbumOn,
        shortUrl: ccActive.shareUrl,
      }),
      artistName: ccActive.artist,
    };
  }
  if (ccActive.kind === ActiveResultKind.CcArtist) {
    return {
      config: buildCcEntityHeaderConfig({
        title: ccActive.name,
        artist: "",
        artworkUrl: ccActive.imageUrl,
        labelAlbumTitle: ccActive.name,
        labelRightsText: ccActive.labelRightsText,
        jamendoUrl: ccActive.jamendoUrl,
        platformsLabel: resultsCopy.viewArtistOn,
        kindLine: resultsCopy.artistKind,
        shortUrl: ccActive.shareUrl,
      }),
      artistName: ccActive.name,
    };
  }
  return {
    config: { ...ccTrackToShareConfig(ccActive), ccInfoContent: buildCcShareConfig(ccActive) },
    artistName: ccActive.artist,
  };
}

/**
 * Adapts a CC share-page wire response into the app-state {@link CcResult} shape.
 *
 * The persistent share page receives the same CC entity the live resolve emits,
 * just under the wire field names (`artistName`/`albumName`/`shareUrl` vs. the
 * app-state `artist`/`album`/`jamendoUrl`, and the top-level `shortUrl` as the
 * musiccloud short URL). Mapping here lets the share page reuse
 * {@link ccResultToShareProps} verbatim instead of duplicating the per-kind
 * config builders.
 *
 * @param data - A `cc-track` / `cc-album` / `cc-artist` share-page response.
 * @returns The equivalent {@link CcResult} for {@link ccResultToShareProps}.
 */
export function ccResponseToResult(
  data: CcTrackSharePageResponse | CcAlbumSharePageResponse | CcArtistSharePageResponse,
): CcResult {
  if (data.type === "cc-track") {
    const track = data.track;
    return {
      kind: ActiveResultKind.CcSong,
      jamendoId: track.jamendoId,
      jamendoArtistId: track.jamendoArtistId,
      title: track.title,
      artist: track.artistName,
      album: track.albumName,
      releaseDate: track.releaseDate,
      durationMs: track.durationMs,
      artworkUrl: track.artworkUrl ?? "",
      vinylLayout: track.vinylLayout ?? undefined,
      streamUrl: track.streamUrl,
      licenseCcurl: track.licenseCcurl,
      downloadUrl: track.downloadUrl,
      downloadAllowed: track.downloadAllowed,
      waveform: track.waveform,
      jamendoUrl: track.shareUrl,
      shareUrl: data.shortUrl,
      musicInfo: track.musicInfo,
      stats: track.stats,
      proLicensing: track.proLicensing,
      proUrl: track.proUrl,
    };
  }
  if (data.type === "cc-album") {
    const album = data.album;
    return {
      kind: ActiveResultKind.CcAlbum,
      jamendoId: album.jamendoId,
      title: album.name,
      artist: album.artistName,
      totalTracks: album.tracks.length,
      labelRightsText: ccRightsText(album.tracks.map((track) => track.licenseCcurl)),
      releaseDate: album.releaseDate,
      artworkUrl: album.artworkUrl ?? "",
      vinylLayout: album.vinylLayout ?? undefined,
      jamendoUrl: album.shareUrl,
      shareUrl: data.shortUrl,
      artistInfo: data.artistInfo,
    };
  }
  const artist = data.artist;
  return {
    kind: ActiveResultKind.CcArtist,
    jamendoId: artist.jamendoId,
    name: artist.name,
    labelRightsText: ccRightsText(artist.topTracks.map((track) => track.licenseCcurl)),
    imageUrl: artist.imageUrl ?? "",
    jamendoUrl: artist.shareUrl,
    shareUrl: data.shortUrl,
    artistInfo: data.artistInfo,
  };
}
