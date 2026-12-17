/**
 * @file YouTube adapter: video, album-playlist, and channel resolves.
 *
 * Credentialed: requires `YOUTUBE_API_KEY` (Google Cloud Console, YouTube
 * Data API v3), which its manifest lists as `requiredEnv`. Missing the key
 * makes the plugin unavailable, and it is skipped across resolves.
 *
 * ## Track = video, album = playlist
 *
 * We treat each video as a track, and every track search pins
 * `videoCategoryId=10` ("Music") so the API does not return unrelated
 * content like tutorials or commentary. The `" official"` suffix on the
 * query string is a search hint only. For a known recording, YouTube Music's
 * official video attribution and linked artist break ties between compatible
 * results. Both sources share one batched Data API detail request.
 *
 * `album.ts` owns album discovery through first-party YouTube Music pages
 * with US metadata. It accepts only OLAK5uy_ album playlists and validates
 * their item counts through the official Data API. The adapter returns the
 * canonical YouTube playlist URL, and the album resolver derives YouTube
 * Music from it. Direct album-input validation stays unchanged in
 * `lib/platform/url.ts`. A recognized empty search is a miss; HTTP errors,
 * consent pages, malformed hydration, and missing required details throw.
 *
 * ## Free-form titles, heuristic title parsing
 *
 * YouTube titles are free text ("Artist - Track Title", "Track Title",
 * "Track Title (Official Video)"). The API gives us `title` and
 * `channelTitle`, but no structured artist/track split. `parseArtistFromTitle`
 * assumes "Artist - Track" (with hyphen, en-dash, or em-dash as
 * separator) and falls back to using the channel name as the artist
 * when the heuristic fails. `normalizeTitle` strips common suffixes
 * like "(Official Video)" per our service-specific rules.
 *
 * ## Artist = channel, two URL shapes
 *
 * The artist resolve handles both modern handle URLs (`/@handle`) and
 * legacy channel IDs (`/channel/UCxxx`). The YouTube Data API takes
 * them through different query params (`forHandle` vs `id`), so
 * `detectArtistUrl` prefixes handles with `"handle:"` to preserve the
 * distinction through the pipeline. When serving a resolved artist we
 * prefer `customUrl` (the `/@handle` form) over the raw channel ID
 * because it produces a shorter, user-friendlier URL.
 *
 * ## No ISRC, no preview
 *
 * YouTube exposes neither. `findByIsrc` returns null; the preview
 * player falls back to other services.
 */
import { getPlatformLabel, Operation, ResourceKind, Service } from "@musiccloud/shared";
import { log } from "../../../lib/infra/logger.js";
import { youtubeVideoId } from "../../../lib/platform/youtube-video.js";
import { normalizeTitle } from "../../../lib/resolve/normalize";
import { serviceHttpError, serviceNotFoundError } from "../../../lib/resolve/service-errors";
import { stripYouTubeTopicSuffix } from "../../../lib/youtube-topic.js";
import type {
  AdapterCapabilities,
  AlbumCapabilities,
  ArtistCapabilities,
  ArtistMatchResult,
  ArtistSearchQuery,
  MatchResult,
  NormalizedArtist,
  NormalizedTrack,
  SearchQuery,
  ServiceAdapter,
} from "../../types.js";
import { artistIdentityNames } from "../_shared/artists.js";
import { namesRecording, scoreSearchCandidate, searchText, trackSearchTitles } from "../_shared/confidence.js";
import { type IsoDurationFormat, parseIsoDurationMs } from "../_shared/duration.js";
import { requireProviderCollection } from "../_shared/provider-response.js";
import { pickBestCandidate, rankByArtistName, searchMatchResult } from "../_shared/rank.js";
import { getYouTubeAlbum, searchYouTubeAlbum } from "./album.js";
import { youtubeFetch } from "./api.js";
import { officialVideoIds } from "./music-page.js";

// Matches YouTube channel/artist URLs:
//   youtube.com/@handle, youtube.com/channel/UCxxxx, music.youtube.com/channel/UCxxxx
const YOUTUBE_ARTIST_HANDLE_REGEX = /(?:https?:\/\/)?(?:www\.)?youtube\.com\/@([^/?]+)/;
const YOUTUBE_ARTIST_CHANNEL_REGEX = /(?:https?:\/\/)?(?:www\.)?(?:music\.)?youtube\.com\/channel\/([a-zA-Z0-9_-]+)/;

interface YouTubeSnippet {
  title: string;
  channelTitle: string;
  description: string;
  publishedAt: string;
  categoryId?: string;
  thumbnails: {
    default?: { url: string };
    medium?: { url: string };
    high?: { url: string };
    standard?: { url: string };
    maxres?: { url: string };
  };
}

interface YouTubeContentDetails {
  duration: string; // ISO 8601, e.g. "PT4M30S"
}

interface YouTubeVideoResource {
  id: string;
  snippet: YouTubeSnippet;
  contentDetails?: YouTubeContentDetails;
}

interface YouTubeSearchItem {
  id: { kind: string; videoId: string };
  snippet: YouTubeSnippet;
}

/**
 * YouTube's period dialect: the first `PT4M30S` anywhere in the text, so a
 * period followed by other text still reads up to where it stops.
 */
const YOUTUBE_DURATION_FORMAT: IsoDurationFormat = { embedded: true };

/**
 * Reads a video's `contentDetails.duration`.
 *
 * @param iso - The period YouTube reports, in {@link YOUTUBE_DURATION_FORMAT}.
 * @returns Milliseconds, or `0` when the text holds no such period.
 */
function parseIsoDuration(iso: string): number {
  return parseIsoDurationMs(iso, YOUTUBE_DURATION_FORMAT) ?? 0;
}

function getBestThumbnail(thumbnails: YouTubeSnippet["thumbnails"]): string | undefined {
  return (
    thumbnails.maxres?.url ??
    thumbnails.standard?.url ??
    thumbnails.high?.url ??
    thumbnails.medium?.url ??
    thumbnails.default?.url
  );
}

function parseArtistFromTitle(title: string): { artist: string; trackTitle: string } {
  // Common pattern: "Artist - Track Title"
  const dashMatch = /^(.+?)\s*[-\u2013\u2014]\s*(.+)$/.exec(title);
  if (dashMatch) {
    return {
      artist: dashMatch[1].trim(),
      trackTitle: normalizeTitle(dashMatch[2].trim(), Service.YouTube),
    };
  }
  return { artist: "", trackTitle: normalizeTitle(title, Service.YouTube) };
}

function mapVideoToTrack(video: YouTubeVideoResource): NormalizedTrack {
  const { artist, trackTitle } = parseArtistFromTitle(video.snippet.title);

  return {
    sourceService: Service.YouTube,
    sourceId: video.id,
    title: trackTitle,
    artists: artist ? [artist] : [stripYouTubeTopicSuffix(video.snippet.channelTitle)],
    durationMs: video.contentDetails ? parseIsoDuration(video.contentDetails.duration) : undefined,
    releaseDate: video.snippet.publishedAt,
    webUrl: `https://www.youtube.com/watch?v=${video.id}`,
  };
}

const capabilities: AdapterCapabilities = {
  supportsIsrc: false,
  supportsPreview: false,
  // A video thumbnail is not release artwork. Channel portraits are separate.
  supportsArtwork: false,
};

const artistCapabilities: ArtistCapabilities = {
  supportsArtistSearch: true,
};

const albumCapabilities: AlbumCapabilities = {
  supportsUpc: false,
  supportsAlbumSearch: true,
  supportsTrackListing: false,
};

interface YouTubeChannelResource {
  id: string;
  snippet: {
    title: string;
    description: string;
    customUrl?: string;
    thumbnails: YouTubeSnippet["thumbnails"];
  };
}

function mapChannelToArtist(channel: YouTubeChannelResource): NormalizedArtist {
  const handle = channel.snippet.customUrl;
  const webUrl = handle ? `https://www.youtube.com/${handle}` : `https://www.youtube.com/channel/${channel.id}`;

  return {
    sourceService: Service.YouTube,
    sourceId: channel.id,
    name: stripYouTubeTopicSuffix(channel.snippet.title),
    imageUrl: getBestThumbnail(channel.snippet.thumbnails),
    webUrl,
  };
}

async function searchVideoIds(query: SearchQuery): Promise<string[]> {
  const searchQuery = encodeURIComponent(`${searchText(query)} official`);
  const response = await youtubeFetch(
    `/search?part=snippet&type=video&videoCategoryId=10&q=${searchQuery}&maxResults=3`,
  );

  // A quota or API error throws: answering "not found" would have the
  // resolver skip YouTube for this track for a month.
  if (!response.ok) {
    throw serviceHttpError(Service.YouTube, response.status, ResourceKind.Track, query.title, Operation.Search);
  }

  const data = await response.json();
  const items = requireProviderCollection<YouTubeSearchItem>(data.items, Service.YouTube, "video search");

  return items.map((item) => item.id.videoId);
}

/** Permit presentation labels only, never arbitrary version text inside the parentheses. */
function officialTrack(query: SearchQuery, track: NormalizedTrack): NormalizedTrack | undefined {
  const title = track.title
    .replace(
      /\s*[([](?:Offizielles|Official)\s+(?:Music\s+)?Video(?:\s*[-\u2013\u2014]\s*Refurbished\s+\d{4})?[)\]]$/i,
      "",
    )
    .trim();
  // Compare exact credit variants. A guest alone cannot establish the artist.
  const wantedTitles = trackSearchTitles(query.title).map((name) => name.toLowerCase());
  if (!trackSearchTitles(title).some((name) => wantedTitles.includes(name.toLowerCase()))) return undefined;
  const wantedArtists = artistIdentityNames(query.artist)
    .slice(0, 2)
    .map((name) => name.toLowerCase());
  const credited = artistIdentityNames(track.artists[0] ?? "").slice(0, 2);
  if (!credited.some((name) => wantedArtists.includes(name.toLowerCase()))) return undefined;
  return { ...track, title };
}

/**
 * Video/channel provider with separate recording and portrait responsibilities.
 * Video thumbnails never enter recording metadata; channel portraits remain
 * available through the artist methods. Input detection shares video-id grammar
 * with the resolver's YouTube Music derivation.
 */
export const youtubeAdapter: ServiceAdapter = {
  id: Service.YouTube,
  displayName: getPlatformLabel(Service.YouTube),
  capabilities,
  albumCapabilities,
  artistCapabilities,

  /**
   * Recognizes only supported recording URLs, independent of parameter order.
   * @param url - Watch or youtu.be input on a supported YouTube host.
   * @returns The video id, or null for search pages and lookalike addresses.
   */
  detectUrl(url: string): string | null {
    return youtubeVideoId(url);
  },

  getAlbum: getYouTubeAlbum,
  searchAlbum: searchYouTubeAlbum,

  async getTrack(videoId: string): Promise<NormalizedTrack> {
    const response = await youtubeFetch(`/videos?part=snippet,contentDetails&id=${encodeURIComponent(videoId)}`);

    if (!response.ok) {
      throw serviceHttpError(Service.YouTube, response.status, ResourceKind.Track, videoId);
    }

    const data = await response.json();
    const items = requireProviderCollection<YouTubeVideoResource>(data.items, Service.YouTube, "video lookup");

    if (items.length === 0) {
      throw serviceNotFoundError(Service.YouTube, ResourceKind.Track, videoId);
    }

    return mapVideoToTrack(items[0]);
  },

  async findByIsrc(_isrc: string): Promise<NormalizedTrack | null> {
    // YouTube does not support ISRC lookups
    return null;
  },

  async searchTrack(query: SearchQuery): Promise<MatchResult> {
    const [search, music] = await Promise.allSettled([
      searchVideoIds(query),
      namesRecording(query) ? officialVideoIds(query) : new Set<string>(),
    ]);
    const official = music.status === "fulfilled" ? music.value : new Set<string>();
    const searchOrder = search.status === "fulfilled" ? search.value : [];
    if (search.status === "rejected" && !official.size) throw search.reason;
    if (music.status === "rejected" && !searchOrder.length) throw music.reason;
    for (const result of [search, music]) {
      if (result.status === "rejected") {
        log.deviation(
          {
            component: "YouTube",
            adapterId: Service.YouTube,
            errorCode: "MC-API-0004",
            operation: result === music ? "official_video_search" : "video_search",
            outcome: "using_other_discovery_source",
          },
          result.reason,
        );
      }
    }
    const ids = new Set([...searchOrder, ...official]);
    if (ids.size === 0) {
      return { found: false, confidence: 0, matchMethod: "search" };
    }

    const videoIds = [...ids].join(",");
    const detailsResponse = await youtubeFetch(`/videos?part=snippet,contentDetails&id=${videoIds}`);
    if (!detailsResponse.ok) {
      throw serviceHttpError(Service.YouTube, detailsResponse.status, ResourceKind.Track, videoIds);
    }
    const detailsData = await detailsResponse.json();
    const videos = requireProviderCollection<YouTubeVideoResource>(
      detailsData.items,
      Service.YouTube,
      "search video details",
    );

    const byId = new Map(videos.map((video) => [video.id, video]));
    // Prefer a confirmed artist upload only between equally good matches.
    // The normal scorer still owns artist, version and duration checks.
    const candidates = [...ids].flatMap((id, position) => {
      const video = byId.get(id);
      if (!video) return [];
      const details = mapVideoToTrack(video);
      const attributed = official.has(id);
      const track = attributed ? officialTrack(query, details) : details;
      return track ? [{ track, position, attributed }] : [];
    });
    candidates.sort((a, b) => Number(b.attributed) - Number(a.attributed));
    const { best, confidence } = pickBestCandidate(candidates, ({ track, position }) =>
      scoreSearchCandidate(query, track, position),
    );
    const match = searchMatchResult("track", best?.track, confidence);
    if (!match.found && search.status === "rejected") throw search.reason;
    if (!match.found && music.status === "rejected") throw music.reason;
    return match;
  },

  detectArtistUrl(url: string): string | null {
    const handleMatch = YOUTUBE_ARTIST_HANDLE_REGEX.exec(url);
    if (handleMatch) return `handle:${handleMatch[1]}`;

    const channelMatch = YOUTUBE_ARTIST_CHANNEL_REGEX.exec(url);
    if (channelMatch) return channelMatch[1];

    return null;
  },

  async getArtist(artistId: string): Promise<NormalizedArtist> {
    let endpoint: string;
    if (artistId.startsWith("handle:")) {
      const handle = artistId.slice(7);
      endpoint = `/channels?part=snippet&forHandle=${encodeURIComponent(handle)}`;
    } else {
      endpoint = `/channels?part=snippet&id=${encodeURIComponent(artistId)}`;
    }

    const response = await youtubeFetch(endpoint);

    if (!response.ok) {
      throw serviceHttpError(Service.YouTube, response.status, ResourceKind.Artist, artistId);
    }

    const data = await response.json();
    const channels = requireProviderCollection<YouTubeChannelResource>(data.items, Service.YouTube, "channel lookup");

    if (channels.length === 0) {
      throw serviceNotFoundError(Service.YouTube, ResourceKind.Artist, artistId);
    }

    return mapChannelToArtist(channels[0]);
  },

  async searchArtist(query: ArtistSearchQuery): Promise<ArtistMatchResult> {
    const searchQuery = encodeURIComponent(query.name);
    const response = await youtubeFetch(`/search?part=snippet&type=channel&q=${searchQuery}&maxResults=5`);

    if (!response.ok) {
      throw serviceHttpError(Service.YouTube, response.status, ResourceKind.Artist, query.name, Operation.Search);
    }

    const data = await response.json();
    const items = requireProviderCollection<{ id: { channelId: string }; snippet: YouTubeSnippet }>(
      data.items,
      Service.YouTube,
      "channel search",
    );

    if (items.length === 0) {
      return { found: false, confidence: 0, matchMethod: "search" };
    }

    // Fetch full channel details for thumbnails
    const channelIds = items.map((item) => item.id.channelId).join(",");
    const detailsResponse = await youtubeFetch(`/channels?part=snippet&id=${channelIds}`);
    if (!detailsResponse.ok) {
      throw serviceHttpError(Service.YouTube, detailsResponse.status, ResourceKind.Artist, channelIds);
    }
    const detailsData = await detailsResponse.json();
    const channels = requireProviderCollection<YouTubeChannelResource>(
      detailsData.items,
      Service.YouTube,
      "search channel details",
    );

    const ranked = rankByArtistName(query.name, channels.map(mapChannelToArtist), (artist) => artist.name);
    return searchMatchResult("artist", ranked?.item, ranked?.confidence ?? 0);
  },
};
