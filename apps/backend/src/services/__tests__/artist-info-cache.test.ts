import type { ArtistEvent, ArtistProfile, ArtistTopTrack } from "@musiccloud/shared";
import { describe, expect, it, vi } from "vitest";
import type { ArtistCacheData, ArtistCacheIdentity, ArtistCacheRow } from "../../db/repository.js";
import type { ArtistInfoFetch, ArtistProfileSnapshot } from "../artist-info.js";
import {
  ARTIST_INFO_SECTION_TTL_MS,
  createArtistInfoRefreshCoordinator,
  INCOMPLETE_SECTION_RETRY_MS,
  isArtistInfoSectionStale,
} from "../artist-info-cache.js";

const PROFILE: ArtistProfile = {
  imageUrl: null,
  genres: [],
  popularity: null,
  followers: null,
  bioSummary: "A profile",
  bioUrl: null,
  scrobbles: null,
  similarArtists: [],
};

const PROFILE_SNAPSHOT: ArtistProfileSnapshot = {
  profile: PROFILE,
  providers: ["wikipedia"],
  unansweredFields: [],
};

/** When every refresh in this file starts, in epoch milliseconds. */
const STARTED_AT_MS = 1_000;

const TRACK: ArtistTopTrack = {
  title: "Alison",
  artists: ["Slowdive"],
  albumName: "Souvlaki",
  artworkUrl: null,
  durationMs: null,
  deezerUrl: "https://www.deezer.com/track/1",
  shortId: null,
};

type ProfileFetch = (artistName: string) => Promise<ArtistInfoFetch<ArtistProfileSnapshot | null>>;
type TracksFetch = (artistName: string) => Promise<ArtistInfoFetch<ArtistTopTrack[]>>;
type EventsFetch = (artistName: string) => Promise<ArtistInfoFetch<ArtistEvent[]>>;

function complete<Value>(value: Value): ArtistInfoFetch<Value> {
  return { value, complete: true };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function refreshInput(identity: ArtistCacheIdentity = { kind: "entity", artistEntityId: "artist-1" }) {
  return { identity, artistName: "Artist One", requestId: "req-1", startedAt: STARTED_AT_MS };
}

/**
 * A repository double for one refresh.
 *
 * @param stored - The cache row the artist has, or `null` for none, which is the default.
 * @returns The two repository methods a refresh uses, as spies.
 */
function cacheRepo(stored: ArtistCacheRow | null = null) {
  return {
    findArtistCache: vi
      .fn<(identity: ArtistCacheIdentity) => Promise<ArtistCacheRow | null>>()
      .mockResolvedValue(stored),
    saveArtistCache: vi.fn<(...args: [ArtistCacheData]) => Promise<void>>().mockResolvedValue(undefined),
  };
}

/**
 * A cache row with complete, empty sections.
 *
 * @param sections - The fields that differ from that.
 * @returns The row.
 */
function storedRow(sections: Partial<ArtistCacheRow>): ArtistCacheRow {
  return {
    artistName: "Artist One",
    topTracks: [],
    profile: null,
    profileProviders: [],
    events: [],
    tracksUpdatedAt: 0,
    profileUpdatedAt: 0,
    eventsUpdatedAt: 0,
    tracksComplete: true,
    profileComplete: true,
    eventsComplete: true,
    ...sections,
  };
}

describe("artist-info refresh coordination", () => {
  it("shares one stale profile refresh and releases the key after it settles", async () => {
    const pendingProfile = deferred<ArtistInfoFetch<ArtistProfileSnapshot | null>>();
    const fetchProfile = vi.fn<ProfileFetch>(() => pendingProfile.promise);
    const repo = cacheRepo();
    const { saveArtistCache } = repo;
    const coordinator = createArtistInfoRefreshCoordinator({
      fetchArtistProfileSnapshot: fetchProfile,
      fetchArtistTopTracks: vi.fn<TracksFetch>(),
      fetchArtistEvents: vi.fn<EventsFetch>(),
      logDeviation: vi.fn(),
    });

    const first = coordinator.schedule("profile", { repo, ...refreshInput() });
    const second = coordinator.schedule("profile", { repo, ...refreshInput() });

    expect(first).toBe(second);
    expect(fetchProfile).toHaveBeenCalledTimes(1);

    pendingProfile.resolve(complete(PROFILE_SNAPSHOT));
    await first;

    expect(saveArtistCache).toHaveBeenCalledWith({
      identity: { kind: "entity", artistEntityId: "artist-1" },
      artistName: "Artist One",
      profile: PROFILE,
      profileProviders: ["wikipedia"],
      profileUpdatedAt: STARTED_AT_MS,
      profileComplete: true,
    });

    await coordinator.schedule("profile", { repo, ...refreshInput() });
    expect(fetchProfile).toHaveBeenCalledTimes(2);
  });

  it("shares one required section refresh across concurrent cold callers", async () => {
    const pendingTracks = deferred<ArtistInfoFetch<ArtistTopTrack[]>>();
    const fetchArtistTopTracks = vi.fn<TracksFetch>(() => pendingTracks.promise);
    const repo = cacheRepo();
    const { saveArtistCache } = repo;
    const coordinator = createArtistInfoRefreshCoordinator({
      fetchArtistProfileSnapshot: vi.fn<ProfileFetch>(),
      fetchArtistTopTracks,
      fetchArtistEvents: vi.fn<EventsFetch>(),
      logDeviation: vi.fn(),
    });

    const first = coordinator.refresh("topTracks", { repo, ...refreshInput() });
    const second = coordinator.refresh("topTracks", { repo, ...refreshInput() });

    expect(fetchArtistTopTracks).toHaveBeenCalledTimes(1);
    pendingTracks.resolve(complete([]));
    await expect(Promise.all([first, second])).resolves.toEqual([[], []]);
    expect(saveArtistCache).toHaveBeenCalledTimes(1);
  });

  it("returns the public profile value while persisting its provider snapshot", async () => {
    const repo = cacheRepo();
    const coordinator = createArtistInfoRefreshCoordinator({
      fetchArtistProfileSnapshot: vi.fn<ProfileFetch>().mockResolvedValue(complete(PROFILE_SNAPSHOT)),
      fetchArtistTopTracks: vi.fn<TracksFetch>(),
      fetchArtistEvents: vi.fn<EventsFetch>(),
      logDeviation: vi.fn(),
    });

    await expect(coordinator.refresh("profile", { repo, ...refreshInput() })).resolves.toEqual(PROFILE);
  });

  it("does not overwrite the last-good profile when providers return no usable profile", async () => {
    const repo = cacheRepo();
    const { saveArtistCache } = repo;
    const coordinator = createArtistInfoRefreshCoordinator({
      fetchArtistProfileSnapshot: vi.fn<ProfileFetch>().mockResolvedValue(complete(null)),
      fetchArtistTopTracks: vi.fn<TracksFetch>(),
      fetchArtistEvents: vi.fn<EventsFetch>(),
      logDeviation: vi.fn(),
    });

    await expect(coordinator.refresh("profile", { repo, ...refreshInput() })).resolves.toBeNull();
    expect(saveArtistCache).not.toHaveBeenCalled();
  });

  it("runs different sections and artists independently", async () => {
    const fetchProfile = vi.fn<ProfileFetch>().mockResolvedValue(complete(PROFILE_SNAPSHOT));
    const fetchArtistTopTracks = vi.fn<TracksFetch>().mockResolvedValue(complete([]));
    const repo = cacheRepo();
    const coordinator = createArtistInfoRefreshCoordinator({
      fetchArtistProfileSnapshot: fetchProfile,
      fetchArtistTopTracks,
      fetchArtistEvents: vi.fn<EventsFetch>(),
      logDeviation: vi.fn(),
    });

    await Promise.all([
      coordinator.schedule("profile", { repo, ...refreshInput() }),
      coordinator.schedule("topTracks", { repo, ...refreshInput() }),
      coordinator.schedule("profile", {
        repo,
        ...refreshInput({ kind: "entity", artistEntityId: "artist-2" }),
      }),
    ]);

    expect(fetchProfile).toHaveBeenCalledTimes(2);
    expect(fetchArtistTopTracks).toHaveBeenCalledTimes(1);
  });

  it("keeps the last-good section and records a structured fallback when background refresh fails", async () => {
    const cause = new Error("upstream token=private");
    const logDeviation = vi.fn();
    const coordinator = createArtistInfoRefreshCoordinator({
      fetchArtistProfileSnapshot: vi.fn<ProfileFetch>().mockRejectedValue(cause),
      fetchArtistTopTracks: vi.fn<TracksFetch>(),
      fetchArtistEvents: vi.fn<EventsFetch>(),
      logDeviation,
    });
    const repo = cacheRepo();
    const { saveArtistCache } = repo;

    await expect(coordinator.schedule("profile", { repo, ...refreshInput() })).resolves.toBeUndefined();

    expect(saveArtistCache).not.toHaveBeenCalled();
    expect(logDeviation).toHaveBeenCalledWith(
      expect.objectContaining({
        component: "ArtistInfo",
        errorCode: "MC-SYS-0001",
        operation: "artist_info_profile_background_refresh",
        outcome: "last_good_cache_retained",
        requestId: "req-1",
      }),
      cause,
    );
  });
});

describe("artist-info refresh with a failing source", () => {
  /**
   * The point of the rule: one bad minute at Deezer must not replace a week of
   * top tracks with an empty list.
   */
  it("keeps a stored list and stores it as incomplete when the fetch was incomplete", async () => {
    const repo = cacheRepo(storedRow({ topTracks: [TRACK], tracksUpdatedAt: 1 }));
    const logDeviation = vi.fn();
    const coordinator = createArtistInfoRefreshCoordinator({
      fetchArtistProfileSnapshot: vi.fn<ProfileFetch>(),
      fetchArtistTopTracks: vi.fn<TracksFetch>().mockResolvedValue({ value: [], complete: false }),
      fetchArtistEvents: vi.fn<EventsFetch>(),
      logDeviation,
    });

    await expect(coordinator.refresh("topTracks", { repo, ...refreshInput() })).resolves.toEqual([TRACK]);

    expect(repo.saveArtistCache).toHaveBeenCalledWith(
      expect.objectContaining({ topTracks: [TRACK], tracksUpdatedAt: STARTED_AT_MS, tracksComplete: false }),
    );
    expect(logDeviation).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "artist_info_topTracks_refresh", outcome: "incomplete_section_stored" }),
    );
  });

  it("stores an incomplete list as fetched when no list is stored", async () => {
    const repo = cacheRepo();
    const coordinator = createArtistInfoRefreshCoordinator({
      fetchArtistProfileSnapshot: vi.fn<ProfileFetch>(),
      fetchArtistTopTracks: vi.fn<TracksFetch>().mockResolvedValue({ value: [TRACK], complete: false }),
      fetchArtistEvents: vi.fn<EventsFetch>(),
      logDeviation: vi.fn(),
    });

    await expect(coordinator.refresh("topTracks", { repo, ...refreshInput() })).resolves.toEqual([TRACK]);

    expect(repo.saveArtistCache).toHaveBeenCalledWith(
      expect.objectContaining({ topTracks: [TRACK], tracksUpdatedAt: STARTED_AT_MS, tracksComplete: false }),
    );
  });

  /**
   * The case production ran into: Spotify failed for hours, and every stored
   * profile without a biography stayed without one although Wikipedia answered.
   */
  it("replaces the answered fields of a stored profile and keeps its value for an unanswered one", async () => {
    const storedProfile: ArtistProfile = { ...PROFILE, bioSummary: null, genres: ["stored genre"] };
    const repo = cacheRepo(
      storedRow({
        profile: storedProfile,
        profileProviders: ["musicbrainz"],
        profileUpdatedAt: 1,
        profileComplete: false,
      }),
    );
    const fetchedProfile: ArtistProfile = {
      ...PROFILE,
      bioSummary: "The fetched biography",
      bioUrl: "https://en.wikipedia.org/wiki/Artist_One",
      similarArtists: ["Neighbor"],
    };
    const coordinator = createArtistInfoRefreshCoordinator({
      fetchArtistProfileSnapshot: vi.fn<ProfileFetch>().mockResolvedValue({
        value: { profile: fetchedProfile, providers: ["deezer", "wikipedia"], unansweredFields: ["genres"] },
        complete: false,
      }),
      fetchArtistTopTracks: vi.fn<TracksFetch>(),
      fetchArtistEvents: vi.fn<EventsFetch>(),
      logDeviation: vi.fn(),
    });
    const expectedProfile = { ...fetchedProfile, genres: ["stored genre"] };

    await expect(coordinator.refresh("profile", { repo, ...refreshInput() })).resolves.toEqual(expectedProfile);

    expect(repo.saveArtistCache).toHaveBeenCalledWith({
      identity: { kind: "entity", artistEntityId: "artist-1" },
      artistName: "Artist One",
      profile: expectedProfile,
      profileProviders: ["deezer", "musicbrainz", "wikipedia"],
      profileUpdatedAt: STARTED_AT_MS,
      profileComplete: false,
    });
  });

  it("does not read the cache for a complete fetch", async () => {
    const repo = cacheRepo();
    const coordinator = createArtistInfoRefreshCoordinator({
      fetchArtistProfileSnapshot: vi.fn<ProfileFetch>().mockResolvedValue(complete(PROFILE_SNAPSHOT)),
      fetchArtistTopTracks: vi.fn<TracksFetch>(),
      fetchArtistEvents: vi.fn<EventsFetch>(),
      logDeviation: vi.fn(),
    });

    await coordinator.refresh("profile", { repo, ...refreshInput() });

    expect(repo.findArtistCache).not.toHaveBeenCalled();
  });
});

describe("isArtistInfoSectionStale", () => {
  /** A request time long after the artist name match, so only the age decides. */
  const NOW_MS = Date.parse("2027-06-01T00:00:00Z");

  it("keeps a complete section fresh for its TTL", () => {
    const updatedAt = NOW_MS - ARTIST_INFO_SECTION_TTL_MS.profile;

    expect(isArtistInfoSectionStale("profile", { updatedAt, complete: true }, NOW_MS)).toBe(false);
    expect(isArtistInfoSectionStale("profile", { updatedAt: updatedAt - 1, complete: true }, NOW_MS)).toBe(true);
  });

  it("keeps an incomplete section fresh for the retry window only", () => {
    const updatedAt = NOW_MS - INCOMPLETE_SECTION_RETRY_MS;

    expect(isArtistInfoSectionStale("profile", { updatedAt, complete: false }, NOW_MS)).toBe(false);
    expect(isArtistInfoSectionStale("profile", { updatedAt: updatedAt - 1, complete: false }, NOW_MS)).toBe(true);
    expect(isArtistInfoSectionStale("events", { updatedAt: updatedAt - 1, complete: false }, NOW_MS)).toBe(true);
  });
});
