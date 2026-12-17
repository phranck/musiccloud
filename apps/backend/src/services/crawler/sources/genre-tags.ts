/** Genre crawler. Keep the persisted source id so configured schedules and history survive. */

import { log } from "../../../lib/infra/logger.js";
import { sleep } from "../../../lib/infra/throttle.js";
import { genreRecordings } from "../../genre-search/deezer-api.js";
import {
  type Candidate,
  type CrawlerSource,
  CrawlerSourceConfigurationError,
  type CrawlerSourceFetchResult,
} from "../types.js";

const REQUEST_SPACING_MS = 250;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 100;

interface GenreTagConfig extends Record<string, unknown> {
  tags: string[];
  limit: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function invalidConfiguration(): never {
  throw new CrawlerSourceConfigurationError("Crawler source configuration is invalid.");
}

function parseGenreTagsConfig(config: unknown): GenreTagConfig {
  if (!isRecord(config)) invalidConfiguration();
  if (Object.keys(config).some((key) => key !== "tags" && key !== "limit")) invalidConfiguration();

  const rawTags = config.tags ?? [];
  const rawLimit = config.limit ?? DEFAULT_LIMIT;
  if (!Array.isArray(rawTags) || rawTags.length > MAX_TAGS) invalidConfiguration();
  if (typeof rawLimit !== "number" || !Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > MAX_LIMIT) {
    invalidConfiguration();
  }

  const tags = rawTags.map((tag) => {
    if (typeof tag !== "string") invalidConfiguration();
    const normalized = normalizeWhitespace(tag).toLocaleLowerCase("en-US");
    if (!normalized || normalized.length > MAX_TAG_LENGTH) invalidConfiguration();
    return normalized;
  });
  if (new Set(tags).size !== tags.length) invalidConfiguration();

  return { tags, limit: rawLimit };
}

function assertGenreTagsAvailable(config: GenreTagConfig): void {
  if (config.tags.length === 0) {
    throw new CrawlerSourceConfigurationError("Crawler source configuration is incomplete.");
  }
}

async function fetchTagTopTracks(tag: string, limit: number): ReturnType<typeof genreRecordings> {
  try {
    return await genreRecordings(tag, limit);
  } catch {
    log.deviation({
      component: "GenreTagCrawler",
      errorCode: "MC-API-0004",
      operation: "tag_top_tracks_fetch",
      outcome: "source_fetch_failed",
    });
    throw new Error("Crawler source request failed.");
  }
}

export const genreTagsSource: CrawlerSource = {
  id: "lastfm-tags",
  displayName: "Deezer Genre Tracks",
  defaultIntervalMinutes: 360,
  defaultEnabled: false,
  defaultConfig: { tags: [], limit: DEFAULT_LIMIT },
  parseConfig: (config) => parseGenreTagsConfig(config),
  assertAvailable: (config) => assertGenreTagsAvailable(parseGenreTagsConfig(config)),

  async fetch(config: Record<string, unknown>): Promise<CrawlerSourceFetchResult> {
    const parsedConfig = parseGenreTagsConfig(config);
    assertGenreTagsAvailable(parsedConfig);
    const candidates: Candidate[] = [];
    const seenIds = new Set<number>();
    let skipped = 0;

    for (const [index, tag] of parsedConfig.tags.entries()) {
      const tracks = await fetchTagTopTracks(tag, parsedConfig.limit);
      for (const track of tracks) {
        if (!Number.isSafeInteger(track?.id) || track.id <= 0 || seenIds.has(track.id)) {
          skipped++;
          continue;
        }
        seenIds.add(track.id);
        candidates.push({
          kind: "url",
          url: `https://www.deezer.com/track/${track.id}`,
          isrc: typeof track.isrc === "string" ? track.isrc.trim() || undefined : undefined,
        });
      }
      if (index < parsedConfig.tags.length - 1) await sleep(REQUEST_SPACING_MS);
    }

    return { candidates, skipped, nextCursor: null };
  },
};
