import { ARTIST_PROFILE_TTL_MS, type ArtistEvent, type ArtistProfile, type ArtistTopTrack } from "@musiccloud/shared";
import type { ArtistCacheData, ArtistCacheIdentity, ArtistCacheRow, TrackRepository } from "../db/repository.js";
import { createSingleFlight } from "../lib/concurrency.js";
import { log } from "../lib/infra/logger.js";
import {
  type ArtistInfoFetch,
  type ArtistProfileSnapshot,
  fetchArtistEvents,
  fetchArtistProfileSnapshot,
  fetchArtistTopTracks,
  fillUnansweredProfileFields,
} from "./artist-info.js";

export const ArtistInfoSection = {
  Profile: "profile",
  TopTracks: "topTracks",
  Events: "events",
} as const;

export type ArtistInfoSection = (typeof ArtistInfoSection)[keyof typeof ArtistInfoSection];
type ArtistInfoSectionValue = ArtistProfile | ArtistTopTrack[] | ArtistEvent[] | null;
type ArtistInfoSectionFetchValue = ArtistProfileSnapshot | ArtistTopTrack[] | ArtistEvent[] | null;

/**
 * How long a stored complete section counts as fresh. The sections change at
 * different rates: chart positions move weekly, bios and similar artists
 * hardly at all, and tour dates daily. A stale section is served and refreshed
 * in the background.
 */
export const ARTIST_INFO_SECTION_TTL_MS: Record<ArtistInfoSection, number> = {
  [ArtistInfoSection.Profile]: ARTIST_PROFILE_TTL_MS,
  [ArtistInfoSection.TopTracks]: 7 * 24 * 60 * 60 * 1000,
  [ArtistInfoSection.Events]: 24 * 60 * 60 * 1000,
};

/**
 * How long a stored incomplete section counts as fresh. A section a failed
 * source left without data is fetched again after this window instead of
 * after its full TTL in {@link ARTIST_INFO_SECTION_TTL_MS}.
 */
export const INCOMPLETE_SECTION_RETRY_MS = 15 * 60 * 1000;

/**
 * What the cache records about a stored section besides its data.
 *
 * @property updatedAt - When the section was fetched, in epoch milliseconds.
 * @property complete - `false` when a failed source left the section without
 *   data, see `ArtistInfoFetch` in `artist-info.ts`.
 */
export interface StoredSectionState {
  updatedAt: number;
  complete: boolean;
}

/**
 * When the artist name match of the Deezer and Spotify sources reached
 * production. Before it, both took the first artist search hit whatever its
 * name, and Last.fm read a `+` in an artist name as a space, so a profile or a
 * top-track list fetched earlier can describe a different artist: `Fön` showed
 * Fontaines D.C.'s picture and FON's songs. See
 * {@link isArtistInfoSectionStale} for how the cache treats those sections.
 *
 * @deprecated Remove together with {@link SECTIONS_FETCHED_BEFORE_NAME_MATCH}
 * and its clause in {@link isArtistInfoSectionStale} after 2027-05-26. By then
 * every profile fetched before this moment is older than the profile TTL and
 * refreshes anyway.
 */
export const ARTIST_NAME_MATCH_DEPLOYED_AT_MS = Date.parse("2026-11-23T21:33:34Z");

/**
 * The sections whose sources picked artists by search rank before
 * {@link ARTIST_NAME_MATCH_DEPLOYED_AT_MS}. Events come from Bandsintown and
 * Ticketmaster by artist name and are not repaired.
 *
 * @deprecated Remove together with {@link ARTIST_NAME_MATCH_DEPLOYED_AT_MS}.
 */
const SECTIONS_FETCHED_BEFORE_NAME_MATCH: ReadonlySet<ArtistInfoSection> = new Set([
  ArtistInfoSection.Profile,
  ArtistInfoSection.TopTracks,
]);

/**
 * Whether a stored section is due for a background refresh.
 *
 * A complete section is stale once it is older than its TTL in
 * {@link ARTIST_INFO_SECTION_TTL_MS}, an incomplete one once it is older than
 * {@link INCOMPLETE_SECTION_RETRY_MS}. A profile or a top-track list fetched
 * before {@link ARTIST_NAME_MATCH_DEPLOYED_AT_MS} is stale at once, because it
 * may describe a different artist. Every refresh stores the request time, so
 * such a section refreshes only once.
 *
 * @param section - The section the state belongs to.
 * @param stored - When the stored section was fetched and whether it is complete.
 * @param now - The request time, in epoch milliseconds.
 * @returns `true` when the section is served as stored and refreshed in the background.
 */
export function isArtistInfoSectionStale(section: ArtistInfoSection, stored: StoredSectionState, now: number): boolean {
  const lifetimeMs = stored.complete ? ARTIST_INFO_SECTION_TTL_MS[section] : INCOMPLETE_SECTION_RETRY_MS;
  if (now - stored.updatedAt > lifetimeMs) return true;
  return SECTIONS_FETCHED_BEFORE_NAME_MATCH.has(section) && stored.updatedAt < ARTIST_NAME_MATCH_DEPLOYED_AT_MS;
}

type ArtistInfoCacheRepository = Pick<TrackRepository, "findArtistCache" | "saveArtistCache">;

interface RefreshInput {
  repo: ArtistInfoCacheRepository;
  identity: ArtistCacheIdentity;
  artistName: string;
  requestId?: string;
  /** Refresh-start version. An older task may not overwrite a newer task. */
  startedAt: number;
}

interface ArtistInfoRefreshDependencies {
  fetchArtistProfileSnapshot: (artistName: string) => Promise<ArtistInfoFetch<ArtistProfileSnapshot | null>>;
  fetchArtistTopTracks: (artistName: string) => Promise<ArtistInfoFetch<ArtistTopTrack[]>>;
  fetchArtistEvents: (artistName: string) => Promise<ArtistInfoFetch<ArtistEvent[]>>;
  logDeviation: typeof log.deviation;
}

function cacheIdentityKey(identity: ArtistCacheIdentity): string {
  return identity.kind === "entity" ? `entity:${identity.artistEntityId}` : `name:${identity.artistName}`;
}

/**
 * Builds the cache write of one section.
 *
 * @param section - The section to write.
 * @param input - The refresh the value belongs to. Its start time dates the section.
 * @param value - The section data to store.
 * @param complete - Whether no failed source left the section without data.
 * @returns The payload for `saveArtistCache`, holding this section only.
 */
function sectionCacheData(
  section: ArtistInfoSection,
  input: RefreshInput,
  value: ArtistInfoSectionFetchValue,
  complete: boolean,
): ArtistCacheData {
  const base = { identity: input.identity, artistName: input.artistName };
  if (section === ArtistInfoSection.Profile) {
    const snapshot = value as ArtistProfileSnapshot | null;
    return {
      ...base,
      profile: snapshot?.profile ?? null,
      profileProviders: snapshot?.providers ?? [],
      profileUpdatedAt: input.startedAt,
      profileComplete: complete,
    };
  }
  if (section === ArtistInfoSection.TopTracks) {
    return {
      ...base,
      topTracks: value as ArtistTopTrack[],
      tracksUpdatedAt: input.startedAt,
      tracksComplete: complete,
    };
  }
  return { ...base, events: value as ArtistEvent[], eventsUpdatedAt: input.startedAt, eventsComplete: complete };
}

/**
 * Gives an incompletely fetched section the data the cache already holds, so
 * a failing source takes nothing away.
 *
 * A profile keeps the stored value of each unanswered field, see
 * `fillUnansweredProfileFields`. A list has no fields: a stored list with
 * entries is kept whole, because the fetched one can lack the failed source's
 * entries.
 *
 * @param section - The section that was fetched.
 * @param fetched - The incomplete section data.
 * @param stored - The artist's cache row, or `null` when there is none.
 * @returns The section data to store and serve.
 */
function withStoredData(
  section: ArtistInfoSection,
  fetched: ArtistInfoSectionFetchValue,
  stored: ArtistCacheRow | null,
): ArtistInfoSectionFetchValue {
  if (stored === null) return fetched;
  if (section === ArtistInfoSection.Profile) {
    return fillUnansweredProfileFields(
      fetched as ArtistProfileSnapshot,
      stored.profile ? { profile: stored.profile, providers: stored.profileProviders } : null,
    );
  }
  const storedList = section === ArtistInfoSection.TopTracks ? stored.topTracks : stored.events;
  return storedList.length > 0 ? storedList : fetched;
}

function sectionPublicValue(section: ArtistInfoSection, value: ArtistInfoSectionFetchValue): ArtistInfoSectionValue {
  if (section === ArtistInfoSection.Profile) return (value as ArtistProfileSnapshot | null)?.profile ?? null;
  return value as ArtistTopTrack[] | ArtistEvent[];
}

/**
 * Creates cache refresh ownership for Artist Info sections. The factory makes
 * the concurrency boundary deterministic in tests while the exported default
 * instance owns live in-process single-flight state.
 *
 * Every fetch is stored with its start time. An incomplete one, where a failed
 * source left the section without data, first takes over what the cache holds
 * for the missing part (see {@link withStoredData}), because an outage would
 * otherwise be remembered as "this artist has no top tracks". It is stored as
 * incomplete, so it turns stale after {@link INCOMPLETE_SECTION_RETRY_MS}: the
 * column shows everything that could be fetched, and the next request after
 * the window refreshes it in the background.
 */
export function createArtistInfoRefreshCoordinator(dependencies: ArtistInfoRefreshDependencies) {
  const refreshOnce = createSingleFlight<string, ArtistInfoSectionValue>();
  const scheduleOnce = createSingleFlight<string, void>();

  function fetchSection(
    section: ArtistInfoSection,
    artistName: string,
  ): Promise<ArtistInfoFetch<ArtistInfoSectionFetchValue>> {
    if (section === ArtistInfoSection.Profile) return dependencies.fetchArtistProfileSnapshot(artistName);
    if (section === ArtistInfoSection.TopTracks) return dependencies.fetchArtistTopTracks(artistName);
    return dependencies.fetchArtistEvents(artistName);
  }

  function refresh(section: ArtistInfoSection, input: RefreshInput): Promise<ArtistInfoSectionValue> {
    return refreshOnce(`${cacheIdentityKey(input.identity)}:${section}`, async () => {
      const { value: fetched, complete } = await fetchSection(section, input.artistName);
      if (section === ArtistInfoSection.Profile && fetched === null) return null;

      const value = complete
        ? fetched
        : withStoredData(section, fetched, await input.repo.findArtistCache(input.identity));
      await input.repo.saveArtistCache(sectionCacheData(section, input, value, complete));
      if (!complete) {
        dependencies.logDeviation({
          component: "ArtistInfo",
          errorCode: "MC-API-0004",
          operation: `artist_info_${section}_refresh`,
          outcome: "incomplete_section_stored",
          requestId: input.requestId,
          cacheIdentity: cacheIdentityKey(input.identity),
        });
      }
      return sectionPublicValue(section, value);
    });
  }

  function schedule(section: ArtistInfoSection, input: RefreshInput): Promise<void> {
    return scheduleOnce(`${cacheIdentityKey(input.identity)}:${section}`, () =>
      refresh(section, input)
        .then(() => undefined)
        .catch((error) => {
          dependencies.logDeviation(
            {
              component: "ArtistInfo",
              errorCode: "MC-SYS-0001",
              operation: `artist_info_${section}_background_refresh`,
              outcome: "last_good_cache_retained",
              requestId: input.requestId,
              cacheIdentity: cacheIdentityKey(input.identity),
            },
            error,
          );
        }),
    );
  }

  return { refresh, schedule };
}

export const artistInfoRefreshCoordinator = createArtistInfoRefreshCoordinator({
  fetchArtistProfileSnapshot,
  fetchArtistTopTracks,
  fetchArtistEvents,
  logDeviation: log.deviation,
});
