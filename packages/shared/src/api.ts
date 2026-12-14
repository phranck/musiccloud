/**
 * Wire-format types for the public resolve / share / artist-info APIs, the
 * error envelope every service answers with, the plan catalogue the admin
 * API and the public `GET /api/v1/tiers` return, and the usage report the
 * developer and admin usage routes return.
 *
 * Every type in this file is a direct shape of a JSON payload that crosses
 * the backend-frontend boundary. Changing one of these is a wire-format
 * breaking change: cached share pages rendered against the old shape will
 * stop hydrating. When a field needs to evolve, prefer adding an optional
 * sibling over renaming.
 *
 * `ResolveResponse` is a discriminated union because callers must switch on
 * the shape anyway (success vs disambiguation vs error); encoding the cases
 * at the type level forces every consumer to handle all three.
 *
 * `UnifiedResolveSuccessResponse` additionally discriminates by resource
 * kind (`type: "track" | "album" | "artist"`) so the share route can return
 * one endpoint for all three without the frontend probing fields.
 */

import { formatUserMessage, getErrorEntry, type McErrorCode } from "./error-codes.js";
import type { MatchMethod } from "./services.js";
import type { VinylLayout } from "./vinyl-layout.js";

export interface ApiArtistCredit {
  artistEntityId: string;
  name: string;
  role: "main" | "featured" | "remixer" | "producer" | "composer" | "lyricist" | "performer" | "unknown";
  position: number;
}

export interface ApiTrack {
  title: string;
  artists: string[];
  artistCredits?: ApiArtistCredit[];
  albumName?: string;
  artworkUrl?: string;
  durationMs?: number;
  isrc?: string;
  releaseDate?: string;
  isExplicit?: boolean;
  previewUrl?: string;
  /** True when `previewUrl` is absent but the backend can fetch a fresh
   *  Deezer URL on demand via the preview-refresh endpoint. Clients use
   *  this to decide whether to render the audio player in a loading state. */
  previewRefreshable?: boolean;
  /**
   * Discogs-derived vinyl layout for this track's containing album, or null
   * when the track has no stable album identity or no suitable pressing.
   */
  vinylLayout: VinylLayout | null;
}

export interface ApiLink {
  service: string;
  displayName: string;
  url: string;
  confidence: number;
  matchMethod: MatchMethod;
}

export interface ApiDisambiguationCandidate {
  id: string;
  title: string;
  artists: string[];
  albumName?: string;
  artworkUrl?: string;
}

export interface ResolveSuccessResponse {
  id: string;
  shortUrl: string;
  track: ApiTrack;
  links: ApiLink[];
}

export interface ResolveDisambiguationResponse {
  status: "disambiguation";
  candidates: ApiDisambiguationCandidate[];
}

/**
 * Body of `POST /api/v1/resolve` and `POST /api/v1/cc/resolve`.
 *
 * A caller sends exactly one of the two fields. The backend's body schemas list
 * these keys and nothing else, and each schema is checked against this type at
 * compile time, as is the developer portal's quickstart. A renamed field
 * therefore fails the type check rather than turning every request built from
 * it into a `400` at runtime.
 */
export interface ResolveRequest {
  /** Streaming-service URL, free-text query, structured search or `genre:` query. */
  query?: string;
  /** Opaque candidate id from a previous disambiguation or genre response, passed back unchanged. */
  selectedCandidate?: string;
}

export interface ApiErrorResponse {
  /** Canonical MC code, including future well-formed codes unknown to this client version. */
  error: McErrorCode;
  /**
   * User-facing message. Ends with the canonical code in parentheses so it
   * can be quoted verbatim in bug reports: e.g. "Track not found.
   * (MC-RES-0001)".
   */
  message: string;
  /** Globally unique incident reference shared by the UI and backend logs. */
  errorId: string;
  /**
   * Optional structured values for localized clients. The backend still
   * renders `message` in English for public API callers; first-party UIs
   * should map `error` plus this context to localized copy.
   */
  context?: Record<string, string | number>;
}

/**
 * The fields of an error body that are present and of the right type.
 *
 * Every field is optional, because a body can come from a proxy, a gateway or
 * an older backend. Each caller decides what a missing field means for it.
 */
export interface ParsedApiError {
  /** The machine code, usually an `MC-…` code. */
  error?: string;
  /** The rendered message, ending with the code in parentheses. */
  message?: string;
  /** The incident reference, never an empty string. */
  errorId?: string;
  /** The structured values the message was rendered from. */
  context?: Record<string, string | number>;
}

/**
 * Reads an error body without trusting its shape.
 *
 * Clients read an {@link ApiErrorResponse} through this function rather than
 * by hand, so a missing or malformed field means the same thing on the site,
 * in the developer portal and in the dashboard.
 *
 * @param payload - A parsed JSON body, or anything else a response carried.
 * @returns The fields that are present and well typed.
 */
export function parseApiErrorResponse(payload: unknown): ParsedApiError {
  if (typeof payload !== "object" || payload === null) return {};
  const body = payload as Record<string, unknown>;
  const parsed: ParsedApiError = {};
  if (typeof body.error === "string") parsed.error = body.error;
  if (typeof body.message === "string") parsed.message = body.message;
  if (typeof body.errorId === "string" && body.errorId !== "") parsed.errorId = body.errorId;
  if (typeof body.context === "object" && body.context !== null && !Array.isArray(body.context)) {
    const context: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(body.context)) {
      if (typeof value === "string" || typeof value === "number") context[key] = value;
    }
    parsed.context = context;
  }
  return parsed;
}

/**
 * Builds an error body from the registry, the way every service answers.
 *
 * The caller passes the `errorId`, because generating one needs a random
 * source this package does not import: the backend uses `node:crypto` and a
 * browser or edge proxy its own.
 *
 * @param code - An `MC-…` code or a legacy code the registry maps.
 * @param options - The incident reference, the values for the message's
 *   placeholders, and an optional message that replaces the registry's.
 * @returns The body to send, with the canonical code and the rendered message.
 */
export function createApiErrorBody(
  code: string,
  options: { errorId: string; context?: Record<string, string | number>; overrideMessage?: string },
): ApiErrorResponse {
  const entry = getErrorEntry(code);
  return {
    error: entry.code,
    errorId: options.errorId,
    message: formatUserMessage(entry.code, options.context, options.overrideMessage),
    ...(options.context ? { context: options.context } : {}),
  };
}

/**
 * A plan as the admin API returns it: its limits and how its pricing card
 * looks.
 *
 * What a plan costs is not a field here. Its price is its offers, one per
 * billing period, and a plan with none is free.
 */
export interface ApiTier {
  id: string;
  name: string;
  requestsPerMinute: number;
  requestsPerDay: number;
  attributionRequired: boolean;
  /** Accent color `#RRGGBB` as `TIER_COLOR_PATTERN` states it, `DEFAULT_TIER_COLOR` when none was chosen. */
  color: string;
  /** Iconsax icon name for the plan, one of `TIER_ICONS`, or `null` for none. */
  icon: string | null;
  /** Custom label for the pricing card's button, or `null` to use the portal default. */
  buttonLabel: string | null;
  /** Free-text description shown on the public pricing card; `""` when none is set. */
  description: string;
  /** Whether the plan is currently offered. A disabled plan stays visible on the pricing page, marked, but can no longer be assigned. */
  enabled: boolean;
  /** Reason shown for a disabled plan; `""` when none is set. Only meaningful when `enabled` is false. */
  disableReason: string;
  /**
   * Whether this plan is the highlighted "recommended" one on the pricing
   * page. The server keeps at most one plan recommended, and may keep none,
   * in which case the cards render flat. Independent of `enabled`.
   */
  recommended: boolean;
  sortOrder: number;
  /** Ordered feature labels shown on the pricing card. An empty array when none are set. */
  features: string[];
  /** Unix epoch milliseconds. */
  createdAt: number;
  /** Unix epoch milliseconds. */
  updatedAt: number;
}

/**
 * A plan as the public catalogue `GET /api/v1/tiers` returns it.
 *
 * The route's response schema forbids properties it does not name, so a field
 * added here and not to `PublicTierSchema` in the backend is removed from every
 * response without an error. A test in the backend holds the two together.
 */
export interface PublicTier extends ApiTier {
  /** Monthly price in whole units of `priceCurrency` as a numeric string, or `null` when the plan is not sold monthly. */
  price: string | null;
  /**
   * The ISO 4217 code `price` is charged in, such as `EUR` or `USD`: the
   * currency Creem returned for a live product, otherwise the offer's. `null`
   * exactly when `price` is `null`.
   */
  priceCurrency: string | null;
  /** Yearly price in whole units of `priceYearlyCurrency` as a numeric string, or `null` when no yearly billing is offered. */
  priceYearly: string | null;
  /** The ISO 4217 code `priceYearly` is charged in, chosen as for `priceCurrency`. `null` exactly when `priceYearly` is `null`. */
  priceYearlyCurrency: string | null;
  /** Whether the plan costs nothing. A paid plan can have neither price when it is sold over another period. */
  free: boolean;
  /** Whether a developer can put a project on this plan themselves today. */
  selfServiceAssignable: boolean;
}

// ─── Usage Report ─────────────────────────────────────────────────────────────

/**
 * How wide one step of a usage series is. The backend picks it from the range
 * a caller asks for, and the usage charts in the dashboard and the portal
 * accept exactly these values.
 */
export const UsageBucket = {
  /** One step per hour, chosen for a range of up to two days. */
  Hour: "hour",
  /** One step per day, chosen for any wider range. */
  Day: "day",
} as const;

/** A {@link UsageBucket} member value: `"hour"` or `"day"`. */
export type UsageBucketValue = (typeof UsageBucket)[keyof typeof UsageBucket];

/**
 * One live quota window of a usage report: the requests counted between `from`
 * and `to`, which is the window the limiter refuses requests over.
 */
export interface ApiUsageWindowCount {
  /** ISO 8601 start of the window. */
  from: string;
  /** ISO 8601 end of the window, the moment the report was built. */
  to: string;
  /** Requests the project made inside the window. */
  total: number;
}

/**
 * Aggregated usage for one project, with the quota it is measured against, as
 * the developer and the admin usage routes return it.
 *
 * The quota travels with the counts because a number of requests means nothing
 * without what it is allowed to reach, and a screen asking twice would be
 * showing two moments as though they were one.
 */
export interface ApiUsageReport {
  /** The live per-minute and per-day windows, both ending when the report was built. */
  windows: {
    minute: ApiUsageWindowCount;
    day: ApiUsageWindowCount;
  };
  /** The requested range as a series. */
  range: {
    /** ISO 8601 start of the range. */
    from: string;
    /** ISO 8601 end of the range. */
    to: string;
    /** The step width the series is grouped by. */
    bucket: UsageBucketValue;
    /** Requests inside the whole range. */
    total: number;
    /** Requests inside the range per client registration. */
    byRegistration: { registrationId: string; total: number }[];
    /** The series, one entry per step, stamped with the ISO 8601 moment the step begins. */
    buckets: { startedAt: string; total: number }[];
  };
  quota: {
    /** What the plan grants per minute, or `null` when no plan grants one. */
    requestsPerMinute: number | null;
    /** What the plan grants per day, or `null` when no plan grants one. */
    requestsPerDay: number | null;
  };
}

export type ResolveErrorResponse = ApiErrorResponse;

export type ResolveResponse =
  | ResolveSuccessResponse
  | ResolveDisambiguationResponse
  | ResolveGenreSearchResponse
  | ResolveGenreBrowseResponse
  | ResolveErrorResponse;

// ─── Genre Search Response ────────────────────────────────────────────────────

/** Track row returned by a genre-search query. */
export interface ApiGenreTrackCandidate {
  id: string;
  title: string;
  artists: string[];
  albumName?: string;
  artworkUrl?: string;
  durationMs?: number;
  /** Deezer URL — click handler feeds this into a follow-up resolve. */
  webUrl: string;
}

/** Album row returned by a genre-search query. */
export interface ApiGenreAlbumCandidate {
  id: string;
  title: string;
  artists: string[];
  artworkUrl?: string;
  webUrl: string;
}

/** Artist row returned by a genre-search query. */
export interface ApiGenreArtistCandidate {
  id: string;
  name: string;
  imageUrl?: string;
  webUrl: string;
}

/**
 * Third resolve response variant, produced when the query starts with
 * `genre:`. Each list in `results` is either a populated array or `null`
 * when the user did not request that type.
 */
export interface ResolveGenreSearchResponse {
  status: "genre-search";
  query: {
    genres: string[];
    vibe: "hot" | "mixed";
    tracks: number | null;
    albums: number | null;
    artists: number | null;
  };
  results: {
    tracks: ApiGenreTrackCandidate[] | null;
    albums: ApiGenreAlbumCandidate[] | null;
    artists: ApiGenreArtistCandidate[] | null;
  };
  /**
   * Non-fatal observations from the query parser — things that were
   * reconciled rather than rejected (e.g. `count` and per-type fields
   * combined with last-wins). The UI should surface these under the
   * result lists so users see what was adjusted. Always present;
   * empty array means the query was clean.
   */
  warnings: string[];
}

// ─── Genre Browse Response ────────────────────────────────────────────────────

/** A single genre tile in the browse grid. */
export interface ApiGenreTile {
  /** Tag name as used in `genre:<name>` queries. */
  name: string;
  /** Human-readable display name. */
  displayName: string;
  /** Root-relative musiccloud.io path for the generated genre artwork. */
  artworkUrl: string;
  /**
   * Dominant `#RRGGBB` accent derived from the genre artwork. Present only
   * when the artwork has already been generated.
   */
  accentColor?: string;
}

/**
 * Produced when the query is exactly `genre:?`. Returns a grid of popular
 * genres the user can click to trigger a full genre search.
 */
export interface ResolveGenreBrowseResponse {
  status: "genre-browse";
  genres: ApiGenreTile[];
}

/** Track candidate returned by the Creative-Commons genre resolver. */
export interface ApiCcGenreTrackCandidate extends Omit<ApiGenreTrackCandidate, "webUrl"> {
  /** Jamendo candidate token accepted as `selectedCandidate` by `POST /api/v1/cc/resolve`. */
  id: string;
  /** Canonical Jamendo page when the source supplies one. */
  webUrl?: string;
}

/** Album candidate returned by the Creative-Commons genre resolver. */
export interface ApiCcGenreAlbumCandidate extends Omit<ApiGenreAlbumCandidate, "webUrl"> {
  /** Jamendo candidate token accepted as `selectedCandidate` by `POST /api/v1/cc/resolve`. */
  id: string;
  /** Canonical Jamendo page when the source supplies one. */
  webUrl?: string;
}

/** Artist candidate returned by the Creative-Commons genre resolver. */
export interface ApiCcGenreArtistCandidate extends Omit<ApiGenreArtistCandidate, "webUrl"> {
  /** Jamendo candidate token accepted as `selectedCandidate` by `POST /api/v1/cc/resolve`. */
  id: string;
  /** Canonical Jamendo page when the source supplies one. */
  webUrl?: string;
}

/** Creative-Commons genre-search response. Candidate `id` values drive the follow-up resolve. */
export interface ResolveCcGenreSearchResponse extends Omit<ResolveGenreSearchResponse, "results"> {
  results: {
    tracks: ApiCcGenreTrackCandidate[] | null;
    albums: ApiCcGenreAlbumCandidate[] | null;
    artists: ApiCcGenreArtistCandidate[] | null;
  };
}

/** Creative-Commons genre tile. CC browse responses do not expose `accentColor`. */
export type ApiCcGenreTile = Omit<ApiGenreTile, "accentColor">;

/** Creative-Commons genre-browse response. */
export interface ResolveCcGenreBrowseResponse {
  status: "genre-browse";
  genres: ApiCcGenreTile[];
}

// ─── Unified Resolve Response ─────────────────────────────────────────────────

export type UnifiedResolveSuccessResponse =
  | ({ type: "track" } & ResolveSuccessResponse)
  | ({ type: "album" } & AlbumResolveSuccessResponse)
  | ({ type: "artist" } & ArtistResolveSuccessResponse);

// ─── Creative-Commons (Jamendo) Resolve Types ─────────────────────────────────

/**
 * The `include=musicinfo` classification for a CC track, in the flattened wire /
 * domain shape shared by every layer (Jamendo raw → domain → wire → app → config).
 *
 * Jamendo's raw `musicinfo` is snake_case and nests the three tag families under
 * a `tags` object; this flattens them to the top level and camelCases the scalar
 * classifiers. Every field is best-effort — Jamendo populates them unevenly, so
 * the details card hides any row whose value is empty.
 *
 * @property genres - Genre tags, e.g. `["rock", "indie"]`.
 * @property instruments - Instrument tags, e.g. `["guitar", "piano"]`.
 * @property vartags - Mood / theme tags, surfaced under the UI's "Mood" label.
 * @property vocalInstrumental - `"vocal"` or `"instrumental"`, when known.
 * @property gender - Lead-vocal gender (`"male"` / `"female"`), when known.
 * @property speed - Tempo bucket (`verylow` … `veryhigh`), when known.
 * @property acousticElectric - `"acoustic"` or `"electric"`, when known.
 * @property lang - ISO language of the lyrics, when known.
 */
export interface CcMusicInfo {
  genres: string[];
  instruments: string[];
  vartags: string[];
  vocalInstrumental?: string;
  gender?: string;
  speed?: string;
  acousticElectric?: string;
  lang?: string;
}

/**
 * The `include=stats` engagement counters for a CC track, in wire / domain shape.
 *
 * Jamendo reports these as snake_case totals; the mapper camelCases them and
 * coerces every counter to a number (absent counters default to 0). The details
 * card formats them for display (compact counts, average rating).
 *
 * @property listens - Total play count (Jamendo `rate_listened_total`).
 * @property downloads - Total download count (`rate_downloads_total`).
 * @property playlisted - How many Jamendo playlists include the track.
 * @property favorited - How many users favorited the track.
 * @property likes - Thumbs-up count.
 * @property dislikes - Thumbs-down count.
 * @property avgNote - Average user rating (Jamendo `avgnote`; a fractional score, not a 0–5 star value).
 * @property notes - Number of ratings backing `avgNote`.
 */
export interface CcTrackStats {
  listens: number;
  downloads: number;
  playlisted: number;
  favorited: number;
  likes: number;
  dislikes: number;
  avgNote: number;
  notes: number;
}

/**
 * A Creative-Commons track on the wire. Unlike {@link ApiTrack} it carries no
 * cross-service links; instead it exposes the full permanent stream, the exact
 * CC licence, the optional download, and the waveform peaks the CC player needs.
 */
export interface ApiCcTrack {
  jamendoId: string;
  title: string;
  artistName: string;
  /** Jamendo artist id — drives the client-side CC artist-info fetch. */
  jamendoArtistId: string;
  albumName?: string;
  artworkUrl?: string;
  durationMs?: number;
  releaseDate?: string;
  /** Exact CC licence URL (e.g. `.../licenses/by-nc-nd/3.0/`). */
  licenseCcurl?: string;
  /** Permanent full-track stream URL. */
  streamUrl: string;
  downloadUrl?: string;
  downloadAllowed: boolean;
  /** Escaped JSON string `{"peaks":[…]}` for the waveform scrubber. */
  waveform?: string;
  /** Canonical Jamendo page for the track. */
  shareUrl?: string;
  /** `include=musicinfo` classification (genres, instruments, mood, vocal, …). Absent when Jamendo returns no music info. */
  musicInfo?: CcMusicInfo;
  /** `include=stats` engagement counters (listens, downloads, rating, …). Absent when Jamendo returns no stats. */
  stats?: CcTrackStats;
  /** True when the track is also licensable commercially via Jamendo Pro (`licenses.prolicensing === "true"`). */
  proLicensing?: boolean;
  /** Jamendo Pro licensing page for the track (`prourl`), shown when `proLicensing` is true. */
  proUrl?: string;
}

/**
 * Success payload of the CC resolve route after a candidate was picked.
 * Discriminated by `type: "cc-track"`, mirroring the commercial
 * {@link UnifiedResolveSuccessResponse} shape (`id` + `shortUrl` + entity).
 */
export interface CcResolveSuccessResponse {
  type: "cc-track";
  id: string;
  shortUrl: string;
  /** The resolved track plus the Discogs lookup state of its containing album. */
  track: ApiCcTrack & { vinylLayout: VinylLayout | null };
}

/**
 * A Creative-Commons album on the wire, with its full track list inlined.
 * Mirrors {@link ApiCcTrack}: no cross-service links, just the Jamendo entity
 * plus the permanent CC tracks the album view renders.
 */
export interface ApiCcAlbum {
  jamendoId: string;
  name: string;
  artistName: string;
  artworkUrl?: string;
  releaseDate?: string;
  /** Jamendo album-zip download URL, when the album allows a full download. */
  zipUrl?: string;
  /** Canonical Jamendo page for the album. */
  shareUrl?: string;
  /** The album's tracks in release order; each is independently playable. */
  tracks: ApiCcTrack[];
}

/**
 * Success payload of the CC resolve route after a `jamendo-album:` candidate was
 * picked. Discriminated by `type: "cc-album"`, mirroring
 * {@link CcResolveSuccessResponse} (`id` + `shortUrl` + entity).
 */
export interface CcAlbumResolveSuccessResponse {
  type: "cc-album";
  id: string;
  shortUrl: string;
  /** The resolved album plus its Discogs vinyl lookup state. */
  album: ApiCcAlbum & { vinylLayout: VinylLayout | null };
  /** Album tracks, artist profile metadata, and related-artist tracks. */
  artistInfo: CcArtistInfoResponse;
}

/**
 * A Creative-Commons artist on the wire, with its most-popular tracks inlined.
 */
export interface ApiCcArtist {
  jamendoId: string;
  name: string;
  /** Artist's own website, when Jamendo has one. */
  website?: string;
  imageUrl?: string;
  /** Canonical Jamendo page for the artist. */
  shareUrl?: string;
  /** The artist's most-popular CC tracks, descending; each independently playable. */
  topTracks: ApiCcTrack[];
}

/**
 * Success payload of the CC resolve route after a `jamendo-artist:` candidate was
 * picked. Discriminated by `type: "cc-artist"`.
 */
export interface CcArtistResolveSuccessResponse {
  type: "cc-artist";
  id: string;
  shortUrl: string;
  artist: ApiCcArtist;
  /** Popular tracks, artist profile metadata, and related-artist tracks. */
  artistInfo: CcArtistInfoResponse;
}

// ─── Album API Types ──────────────────────────────────────────────────────────

export interface ApiAlbum {
  title: string;
  artists: string[];
  artistCredits?: ApiArtistCredit[];
  releaseDate?: string;
  totalTracks?: number;
  artworkUrl?: string;
  label?: string;
  upc?: string;
  previewUrl?: string;
  /** True when `previewUrl` is absent but the backend can fetch a fresh
   *  Deezer URL on demand via the preview-refresh endpoint. Only share pages
   *  set it, the same way they do for {@link ApiTrack}. */
  previewRefreshable?: boolean;
  /**
   * Discogs-derived vinyl side and track timing data when it has been
   * checked, or `null` when no suitable vinyl pressing exists.
   */
  vinylLayout?: VinylLayout | null;
}

export interface AlbumResolveSuccessResponse {
  id: string;
  shortUrl: string;
  /** Album resolve payloads always expose the vinyl lookup state. */
  album: ApiAlbum & { vinylLayout: VinylLayout | null };
  links: ApiLink[];
}

// ─── Artist Resolve API Types ────────────────────────────────────────────────

export interface ApiArtist {
  name: string;
  imageUrl?: string;
  genres?: string[];
}

export interface ArtistResolveSuccessResponse {
  id: string;
  shortUrl: string;
  artist: ApiArtist;
  links: ApiLink[];
}

// ─── Share Page Response ──────────────────────────────────────────────────────

/** OG meta tags returned by the backend share endpoint */
export interface OgMeta {
  title: string;
  description: string;
  image: string;
  url: string;
}

/**
 * The commercial (cross-service) share-page payload: a resolved track, album or
 * artist with its per-service links. Exactly one of `track`/`album`/`artist` is
 * present, selected by the `type` discriminant.
 */
interface CommercialSharePageResponseBase {
  og: OgMeta;
  links: ApiLink[];
  shortUrl: string;
}

export interface TrackSharePageResponse extends CommercialSharePageResponseBase {
  type: "track";
  track: ApiTrack;
}

export interface AlbumSharePageResponse extends CommercialSharePageResponseBase {
  type: "album";
  album: ApiAlbum;
}

export interface ArtistSharePageResponse extends CommercialSharePageResponseBase {
  type: "artist";
  artist: ApiArtist;
}

export type CommercialSharePageResponse = TrackSharePageResponse | AlbumSharePageResponse | ArtistSharePageResponse;

/**
 * The Creative-Commons (Jamendo) share-page payload for a CC track. It carries
 * the full CC entity ({@link ApiCcTrack}) and no cross-service links or embedded
 * artist-info object. Call `GET /api/v1/cc/artist-info` separately when that
 * enrichment is needed.
 */
export interface CcTrackSharePageResponse {
  type: "cc-track";
  og: OgMeta;
  shortUrl: string;
  /** The persisted track plus the cached Discogs layout of its containing album. */
  track: ApiCcTrack & { vinylLayout: VinylLayout | null };
}

/** The Creative-Commons share-page payload for a CC album. See {@link CcTrackSharePageResponse}. */
export interface CcAlbumSharePageResponse {
  type: "cc-album";
  og: OgMeta;
  shortUrl: string;
  /** The persisted album plus its cached Discogs vinyl layout state. */
  album: ApiCcAlbum & { vinylLayout: VinylLayout | null };
  artistInfo: CcArtistInfoResponse;
}

/** The Creative-Commons share-page payload for a CC artist. See {@link CcTrackSharePageResponse}. */
export interface CcArtistSharePageResponse {
  type: "cc-artist";
  og: OgMeta;
  shortUrl: string;
  artist: ApiCcArtist;
  artistInfo: CcArtistInfoResponse;
}

/**
 * Unified share-page payload returned by `GET /api/v1/share/:shortId`,
 * discriminated by `type`. Commercial entities carry cross-service `links`.
 * CC album and artist variants carry `artistInfo`; the CC track variant does not.
 */
export type SharePageResponse =
  | CommercialSharePageResponse
  | CcTrackSharePageResponse
  | CcAlbumSharePageResponse
  | CcArtistSharePageResponse;

// ─── Artist Info Response ──────────────────────────────────────────────────────

export interface ArtistTopTrack {
  title: string;
  artists: string[];
  albumName: string | null;
  artworkUrl: string | null;
  durationMs: number | null;
  deezerUrl: string;
  shortId: string | null;
}

/**
 * An artist's profile as Artist Info serves it, composed from Spotify, Deezer,
 * MusicBrainz and Wikipedia.
 *
 * @property imageUrl - The artist picture, or `null` when no source has one.
 * @property genres - Up to 3 genre names, empty when no source has any.
 * @property popularity - A listener count. No current source supplies one, so
 *   a new profile holds `null`; a stored profile can still hold a count read
 *   from Last.fm.
 * @property followers - The artist's Deezer fan count, or `null` when Deezer has none.
 * @property bioSummary - A short biography, the opening paragraph of the
 *   artist's English Wikipedia article, or `null` when there is none.
 * @property bioUrl - The address of the article `bioSummary` comes from, shown
 *   beside it as its source, or `null` when the biography has no such address.
 * @property scrobbles - An aggregate play count. No current source supplies
 *   one, so a new profile holds `null`; a stored profile can still hold a
 *   count read from Last.fm.
 * @property similarArtists - Up to 5 names of related artists, empty when
 *   Deezer lists none.
 */
export interface ArtistProfile {
  imageUrl: string | null;
  genres: string[];
  /** @deprecated No current source supplies it. */
  popularity: number | null;
  followers: number | null;
  bioSummary: string | null;
  bioUrl: string | null;
  /** @deprecated No current source supplies it. */
  scrobbles: number | null;
  similarArtists: string[];
}

export interface ArtistEvent {
  date: string; // "YYYY-MM-DD"
  venueName: string;
  city: string;
  country: string; // ISO 3166-1 alpha-2 code or provider-supplied country name
  ticketUrl: string | null;
  source: "bandsintown" | "ticketmaster";
}

export interface SimilarArtistTrack {
  artistName: string;
  track: ArtistTopTrack | null;
}

export interface ArtistInfoResponse {
  artistName: string;
  topTracks: ArtistTopTrack[];
  profile: ArtistProfile | null; // null if no source returned data
  events: ArtistEvent[];
  similarArtistTracks: SimilarArtistTrack[];
}

/** CC top-track shape. `deezerUrl` carries the Jamendo candidate token for compatibility. */
export interface CcArtistTopTrack extends Omit<ArtistTopTrack, "shortId"> {
  deezerUrl: string;
  shortId: null;
}

/**
 * CC profile shape. Provider counters are unavailable and therefore always
 * `null`, and so is `bioUrl`, because a Jamendo biography has no article address.
 */
export interface CcArtistProfile extends ArtistProfile {
  popularity: null;
  followers: null;
  bioUrl: null;
  scrobbles: null;
  similarArtists: [];
}

export interface CcSimilarArtistTrack {
  artistName: string;
  track: CcArtistTopTrack;
}

/** Artist details derived only from the public Creative-Commons source. */
export interface CcArtistInfoResponse {
  artistName: string;
  topTracks: CcArtistTopTrack[];
  profile: CcArtistProfile | null;
  events: [];
  similarArtistTracks: CcSimilarArtistTrack[];
}
