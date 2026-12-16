import {
  ENDPOINTS,
  type ErrorCode,
  isMusicLinkHost,
  musicLinkServiceOfHost,
  parseJamendoLink,
  Service,
  type ServiceId,
} from "@musiccloud/shared";

/**
 * Whether an input may enter the resolve pipeline as a link.
 *
 * A refusal carries a `message` only where it says something the registry's
 * sentence for its code cannot, such as which endpoint a Jamendo link belongs
 * to. Otherwise the registry's sentence is what callers receive.
 */
export type UrlValidationResult = { valid: true } | { valid: false; code: ErrorCode; message?: string };

// Patterns for unsupported content types (specific error messages)
const PODCAST_REGEX = /spotify\.com\/(?:intl-\w+\/)?(?:episode|show)\//;
const PLAYLIST_REGEX =
  /(?:spotify\.com\/(?:intl-\w+\/)?playlist\/|music\.apple\.com\/[a-z]{2}\/playlist\/|youtube\.com\/playlist\?)/;
// A YouTube Music album is a playlist whose id starts with OLAK5uy_. No plugin
// resolves it, so it gets an answer of its own rather than the playlist one.
const YOUTUBE_MUSIC_ALBUM_REGEX = /youtube\.com\/playlist\?(?:[^#]*&)?list=OLAK5uy_/;

export function validateMusicUrl(input: string): UrlValidationResult {
  const explicitUrl = hasExplicitHttpScheme(input);
  const url = explicitUrl ? parseExplicitHttpUrl(input) : parseKnownSchemelessMusicUrl(input);

  if (!url) {
    if (explicitUrl) {
      return { valid: false, code: "INVALID_URL" };
    }
    // Not a supported schemaless music URL candidate - treat as text search.
    return { valid: true };
  }

  // Check for unsupported content types (before host check, for better error messages)
  if (PODCAST_REGEX.test(input)) {
    return { valid: false, code: "PODCAST_NOT_SUPPORTED" };
  }

  if (YOUTUBE_MUSIC_ALBUM_REGEX.test(input)) {
    return {
      valid: false,
      code: "PLAYLIST_NOT_SUPPORTED",
      message:
        "YouTube Music albums can't be resolved yet. Paste a link to one of its songs, or to the album on another service.",
    };
  }

  if (PLAYLIST_REGEX.test(input)) {
    return { valid: false, code: "PLAYLIST_NOT_SUPPORTED" };
  }

  // Jamendo is the Creative Commons catalog and resolves through its own
  // endpoint. The generic message below would call it unsupported.
  if (parseJamendoLink(input)) {
    return {
      valid: false,
      code: "UNSUPPORTED_SERVICE",
      message: `Jamendo links point to Creative Commons music. Resolve them through POST ${ENDPOINTS.v1.ccResolve}.`,
    };
  }

  // Only a host of a supported service passes, before any request leaves the
  // server. The hosts are the shared table the web input reads as well.
  if (!isMusicLinkHost(url.hostname)) {
    return { valid: false, code: "UNSUPPORTED_SERVICE" };
  }

  return { valid: true };
}

/**
 * Parameters that only record where a link was shared or clicked, whatever
 * host they appear on: campaign tags, ad click ids, the share token `si` and
 * referral markers. {@link stripTrackingParams} removes them from every link.
 */
const UNIVERSAL_TRACKING_PARAMS: readonly string[] = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "fbclid",
  "gclid",
  "ttclid",
  "twclid",
  "igshid",
  "msclkid",
  "si",
  "ref",
  "referral",
  "app_destination",
];

/**
 * Parameters of a YouTube link that say how a video was reached and played,
 * such as the position `index` in a playlist and the start time `t`. None of
 * them is part of an address. The playlist itself is
 * {@link YOUTUBE_PLAYLIST_PARAM}, which is an address on one page and context
 * on all others.
 */
const YOUTUBE_PLAYBACK_PARAMS: readonly string[] = ["feature", "pp", "index", "t", "start_radio", "playnext"];

/**
 * Parameters that carry no address on one service's links, such as the locale
 * `l` on Apple Music. Their names are short and generic, and on any other
 * service the same name may be part of the address, so
 * {@link stripTrackingParams} removes each list only from links on that
 * service's hosts in `MUSIC_LINK_SOURCES`. A service without an entry loses
 * only {@link UNIVERSAL_TRACKING_PARAMS}.
 */
const SERVICE_TRACKING_PARAMS: Partial<Record<ServiceId, readonly string[]>> = {
  [Service.Spotify]: ["context", "nd", "dl_branch", "feature"],
  [Service.AppleMusic]: ["l"],
  [Service.YouTube]: YOUTUBE_PLAYBACK_PARAMS,
  [Service.YouTubeMusic]: YOUTUBE_PLAYBACK_PARAMS,
};

/** The services whose links follow YouTube's `/watch` and `/playlist` scheme. */
const YOUTUBE_SERVICES: ReadonlySet<ServiceId> = new Set([Service.YouTube, Service.YouTubeMusic]);

/**
 * The path of a YouTube playlist page. An album on YouTube and YouTube Music
 * is such a page, so the album links the resolver stores point at it.
 */
const YOUTUBE_PLAYLIST_PATH = "/playlist";

/**
 * The parameter that names a YouTube playlist. On {@link YOUTUBE_PLAYLIST_PATH}
 * it is the address of the page. On every other YouTube page it says which
 * playlist a video was opened from.
 */
const YOUTUBE_PLAYLIST_PARAM = "list";

/**
 * The parameters that carry no part of a link's address.
 *
 * @param link - The parsed link.
 * @returns {@link UNIVERSAL_TRACKING_PARAMS}, the entry of the link's service in
 *   {@link SERVICE_TRACKING_PARAMS}, and {@link YOUTUBE_PLAYLIST_PARAM} for a
 *   YouTube link that is not a playlist page.
 */
function trackingParamsOf(link: URL): readonly string[] {
  const service = musicLinkServiceOfHost(link.hostname);
  if (service === null) return UNIVERSAL_TRACKING_PARAMS;

  const params = [...UNIVERSAL_TRACKING_PARAMS, ...(SERVICE_TRACKING_PARAMS[service] ?? [])];
  if (YOUTUBE_SERVICES.has(service) && link.pathname !== YOUTUBE_PLAYLIST_PATH) params.push(YOUTUBE_PLAYLIST_PARAM);
  return params;
}

/**
 * Reduces a link to the form that addresses its page: tracking parameters go,
 * and a locale prefix or an alternative host is replaced by the canonical one.
 *
 * The result is the key a pasted link is looked up under, and it is what the
 * resolvers store and answer for each service's link through `toStoredLinks`
 * and `toApiLinks`. A parameter that is part of an address therefore has to
 * survive, which is why {@link trackingParamsOf} decides per service and page
 * what is removed.
 *
 * @param url - A link as a person pasted it or as an adapter built it.
 * @returns The canonical link, or `url` unchanged when it does not parse.
 */
export function stripTrackingParams(url: string): string {
  try {
    const parsed = new URL(url);

    for (const param of trackingParamsOf(parsed)) {
      parsed.searchParams.delete(param);
    }

    // ── Per-service path/hostname normalization ───────────────────────────────

    // Spotify: Remove intl-XX locale prefix
    // open.spotify.com/intl-de/track/... → open.spotify.com/track/...
    if (parsed.hostname === "open.spotify.com" || parsed.hostname === "play.spotify.com") {
      parsed.pathname = parsed.pathname.replace(/^\/intl-[a-z]+\//, "/");
    }

    // Deezer: Remove 2-letter locale prefix from path
    // www.deezer.com/de/track/123 → www.deezer.com/track/123
    if (parsed.hostname === "www.deezer.com" || parsed.hostname === "deezer.com") {
      parsed.hostname = "www.deezer.com";
      parsed.pathname = parsed.pathname.replace(/^\/[a-z]{2}\//, "/");
    }

    // Tidal: Normalize listen.tidal.com → tidal.com
    if (parsed.hostname === "listen.tidal.com") {
      parsed.hostname = "tidal.com";
    }

    // Qobuz: Normalize play.qobuz.com → open.qobuz.com
    if (parsed.hostname === "play.qobuz.com") {
      parsed.hostname = "open.qobuz.com";
    }

    // YouTube: normalize the mobile host (m.youtube.com) to www so a link
    // pasted from the mobile app shares the desktop cache key.
    if (parsed.hostname === "m.youtube.com") {
      parsed.hostname = "www.youtube.com";
    }

    // YouTube: For /watch URLs only keep v= (removes list=, t=, ra=, fragments, etc.)
    if ((parsed.hostname === "www.youtube.com" || parsed.hostname === "youtube.com") && parsed.pathname === "/watch") {
      const videoId = parsed.searchParams.get("v");
      parsed.search = "";
      parsed.hash = "";
      if (videoId) parsed.searchParams.set("v", videoId);
    }

    return parsed.toString();
  } catch {
    return url;
  }
}

export function isUrl(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return false;
  if (hasExplicitHttpScheme(trimmed)) return true;
  return parseKnownSchemelessMusicUrl(trimmed) !== null;
}

function hasExplicitHttpScheme(input: string): boolean {
  return /^https?:\/\//i.test(input.trim());
}

function parseExplicitHttpUrl(input: string): URL | null {
  try {
    const url = new URL(input.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url;
  } catch {
    return null;
  }
}

function parseKnownSchemelessMusicUrl(input: string): URL | null {
  const trimmed = input.trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.endsWith(".")) return null;

  let url: URL;
  try {
    url = new URL(`https://${trimmed}`);
  } catch {
    return null;
  }

  if (!hasValidHostShape(url.hostname)) return null;
  if (!isMusicLinkHost(url.hostname)) return null;
  return url;
}

function hasValidHostShape(hostname: string): boolean {
  if (!hostname || hostname.endsWith(".")) return false;
  const labels = hostname.toLowerCase().split(".");
  if (labels.length < 2) return false;
  if (labels[labels.length - 1].length < 2 || labels[labels.length - 2].length < 2) return false;
  return labels.every((label) => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label));
}
