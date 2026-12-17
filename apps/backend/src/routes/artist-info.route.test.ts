import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createPublicErrorResponseSchema } from "../docs/public-response-schema.js";
import { registerApiErrorHandling } from "../lib/infra/api-error-handler.js";
import { OPENAPI_SCHEMAS } from "../schemas/openapi-schemas.js";

const mocks = vi.hoisted(() => ({
  findArtistCache: vi.fn(),
  findArtistInfoAliasByShortId: vi.fn(),
  findArtistInfoEntity: vi.fn(),
  findShortIdByTrackUrl: vi.fn(),
  findShortIdsByTrackUrls: vi.fn(),
  fetchArtistEvents: vi.fn(),
  fetchArtistProfileSnapshot: vi.fn(),
  fetchArtistTopTracks: vi.fn(),
  saveArtistCache: vi.fn(),
}));

vi.mock("../db/index.js", () => ({
  getRepository: vi.fn().mockResolvedValue(mocks),
}));

vi.mock("../lib/infra/logger.js", () => ({
  log: { debug: vi.fn(), deviation: vi.fn() },
}));

vi.mock("../lib/infra/rate-limiter.js", () => ({
  apiRateLimiter: { check: vi.fn().mockReturnValue({ limited: false }) },
  isInternalRequest: vi.fn().mockReturnValue(false),
}));

vi.mock("../services/artist-info.js", () => ({
  fetchArtistEvents: mocks.fetchArtistEvents,
  fetchArtistProfileSnapshot: mocks.fetchArtistProfileSnapshot,
  fetchArtistTopTracks: mocks.fetchArtistTopTracks,
}));

const { default: artistInfoRoutes } = await import("./artist-info.js");
const { ARTIST_NAME_MATCH_DEPLOYED_AT_MS, INCOMPLETE_SECTION_RETRY_MS } = await import(
  "../services/artist-info-cache.js"
);

const APPS: Array<ReturnType<typeof Fastify>> = [];

function freshCache(artistName: string) {
  const now = Date.now();
  return {
    artistName,
    topTracks: [],
    profile: null,
    profileProviders: ["wikipedia"],
    events: [],
    tracksUpdatedAt: now,
    profileUpdatedAt: now,
    eventsUpdatedAt: now,
    tracksComplete: true,
    profileComplete: true,
    eventsComplete: true,
  };
}

const PROFILE = {
  imageUrl: null,
  genres: [],
  popularity: null,
  followers: null,
  bioSummary: "A profile",
  bioUrl: null,
  scrobbles: null,
  similarArtists: [],
};

function complete<Value>(value: Value) {
  return { value, complete: true };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

async function buildApp() {
  const app = Fastify({
    logger: false,
    ajv: { customOptions: { keywords: ["example"] } },
  });
  APPS.push(app);
  app.addSchema(createPublicErrorResponseSchema());
  for (const schema of OPENAPI_SCHEMAS) app.addSchema(schema);
  registerApiErrorHandling(app);
  await app.register(artistInfoRoutes);
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findShortIdByTrackUrl.mockResolvedValue(null);
  mocks.findShortIdsByTrackUrls.mockResolvedValue(new Map());
  mocks.fetchArtistProfileSnapshot.mockResolvedValue(complete({ profile: PROFILE, providers: [] }));
  mocks.fetchArtistTopTracks.mockResolvedValue(complete([]));
  mocks.fetchArtistEvents.mockResolvedValue(complete([]));
  mocks.findArtistInfoEntity.mockResolvedValue({ artistEntityId: "artist-entity-1", artistName: "Canonical Artist" });
  mocks.findArtistCache.mockResolvedValue(freshCache("Canonical Artist"));
});

afterEach(async () => {
  await Promise.all(APPS.splice(0).map((app) => app.close()));
});

describe("GET /api/v1/artist-info entity identity", () => {
  it("uses an entity's canonical name and cache namespace before a short-id alias", async () => {
    const app = await buildApp();

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/artist-info?name=Ambiguous%20Artist&artistEntityId=artist-entity-1&shortId=share1",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ artistName: "Canonical Artist" });
    expect(mocks.findArtistInfoEntity).toHaveBeenCalledWith("artist-entity-1");
    expect(mocks.findArtistInfoAliasByShortId).not.toHaveBeenCalled();
    expect(mocks.findArtistCache).toHaveBeenCalledWith({ kind: "entity", artistEntityId: "artist-entity-1" });
  });

  it("returns the canonical 404 envelope when an entity is unknown", async () => {
    mocks.findArtistInfoEntity.mockResolvedValueOnce(null);
    const app = await buildApp();

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/artist-info?artistEntityId=missing-artist-entity",
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: "MC-RES-0003", errorId: expect.any(String) });
    expect(mocks.findArtistInfoAliasByShortId).not.toHaveBeenCalled();
  });

  it("rejects a malformed entity id with the canonical 400 envelope", async () => {
    const app = await buildApp();

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/artist-info?artistEntityId=not%20a%20valid%20id",
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: "MC-REQ-0001", errorId: expect.any(String) });
    expect(mocks.findArtistInfoEntity).not.toHaveBeenCalled();
  });

  it("retains the legacy short-id alias path when no entity id is supplied", async () => {
    mocks.findArtistInfoAliasByShortId.mockResolvedValueOnce("Alias Artist");
    mocks.findArtistCache.mockResolvedValueOnce(freshCache("Alias Artist"));
    const app = await buildApp();

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/artist-info?name=Requested%20Artist&shortId=share1",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ artistName: "Alias Artist" });
    expect(mocks.findArtistInfoAliasByShortId).toHaveBeenCalledWith("share1", "Requested Artist");
    expect(mocks.findArtistCache).toHaveBeenCalledWith({ kind: "name", artistName: "alias artist" });
  });

  it("accepts every share code the share routes accept, up to their 64 characters", async () => {
    const shortId = "a".repeat(40);
    mocks.findArtistInfoAliasByShortId.mockResolvedValueOnce(null);
    mocks.findArtistCache.mockResolvedValueOnce(freshCache("Requested Artist"));
    const app = await buildApp();

    const response = await app.inject({
      method: "GET",
      url: `/api/v1/artist-info?name=Requested%20Artist&shortId=${shortId}`,
    });

    expect(response.statusCode).toBe(200);
    expect(mocks.findArtistInfoAliasByShortId).toHaveBeenCalledWith(shortId, "Requested Artist");
  });

  it("refuses a share code the share routes refuse, before any lookup", async () => {
    const app = await buildApp();

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/artist-info?name=Requested%20Artist&shortId=share%201",
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: "MC-REQ-0001", errorId: expect.any(String) });
    expect(mocks.findArtistInfoAliasByShortId).not.toHaveBeenCalled();
  });

  it("requires either a non-empty name or a non-empty artist entity id", async () => {
    const app = await buildApp();

    const response = await app.inject({ method: "GET", url: "/api/v1/artist-info" });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: "MC-REQ-0001", errorId: expect.any(String) });
  });

  it("enriches primary and similar tracks through one batch permalink lookup", async () => {
    const primaryTrack = {
      title: "Primary",
      artists: ["Canonical Artist"],
      albumName: null,
      artworkUrl: null,
      durationMs: null,
      deezerUrl: "https://deezer.test/track/primary",
      shortId: null,
    };
    const similarTrack = {
      title: "Similar",
      artists: ["Related Artist"],
      albumName: null,
      artworkUrl: null,
      durationMs: null,
      deezerUrl: "https://deezer.test/track/similar",
      shortId: null,
    };
    mocks.findArtistCache
      .mockResolvedValueOnce({
        ...freshCache("Canonical Artist"),
        topTracks: [primaryTrack],
        profileProviders: ["deezer"],
        profile: {
          imageUrl: null,
          genres: [],
          popularity: null,
          followers: null,
          bioSummary: null,
          bioUrl: null,
          scrobbles: null,
          similarArtists: ["Related Artist"],
        },
      })
      .mockResolvedValueOnce({ ...freshCache("Related Artist"), topTracks: [similarTrack] });
    mocks.findShortIdsByTrackUrls.mockResolvedValue(
      new Map([
        [primaryTrack.deezerUrl, "primary-short"],
        [similarTrack.deezerUrl, "similar-short"],
      ]),
    );
    const app = await buildApp();

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/artist-info?artistEntityId=artist-entity-1",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      topTracks: [{ shortId: "primary-short" }],
      similarArtistTracks: [{ artistName: "Related Artist", track: { shortId: "similar-short" } }],
    });
    expect(mocks.findShortIdsByTrackUrls).toHaveBeenCalledTimes(1);
    expect(mocks.findShortIdsByTrackUrls).toHaveBeenCalledWith([primaryTrack.deezerUrl, similarTrack.deezerUrl]);
    expect(mocks.findShortIdByTrackUrl).not.toHaveBeenCalled();
  });

  it.each([
    { profileProviders: ["spotify", "wikipedia"], imageUrl: "https://legacy.test/artist" },
    { profileProviders: ["deezer", "wikipedia"], imageUrl: "https://i.scdn.co/image/artist" },
    { profileProviders: [], imageUrl: "https://legacy.test/artist" },
    { profileProviders: ["lastfm"], imageUrl: null },
  ])("refreshes incompatible profile data before serving it ($profileProviders)", async ({
    profileProviders,
    imageUrl,
  }) => {
    mocks.findArtistCache.mockResolvedValueOnce({
      ...freshCache("Canonical Artist"),
      profile: { ...PROFILE, imageUrl, bioSummary: "Legacy" },
      profileProviders,
    });
    const app = await buildApp();
    const response = await app.inject({ method: "GET", url: "/api/v1/artist-info?artistEntityId=artist-entity-1" });
    expect(response.statusCode).toBe(200);
    expect(response.json().profile).toEqual(PROFILE);
    expect(mocks.fetchArtistProfileSnapshot).toHaveBeenCalledOnce();
    expect(mocks.fetchArtistTopTracks).not.toHaveBeenCalled();
    expect(mocks.fetchArtistEvents).not.toHaveBeenCalled();
  });

  it("returns a complete stale profile before its delayed background refresh settles", async () => {
    const pendingProfile = deferred<ReturnType<typeof complete<{ profile: typeof PROFILE; providers: [] }>>>();
    mocks.findArtistCache.mockResolvedValue({
      ...freshCache("Canonical Artist"),
      profile: PROFILE,
      profileUpdatedAt: Date.now() - 184 * 24 * 60 * 60 * 1000,
    });
    mocks.fetchArtistProfileSnapshot.mockReturnValue(pendingProfile.promise);
    const app = await buildApp();

    const responsePromise = app.inject({
      method: "GET",
      url: "/api/v1/artist-info?artistEntityId=artist-entity-1",
    });

    await vi.waitFor(() => expect(mocks.findShortIdsByTrackUrls).toHaveBeenCalled());
    const response = await responsePromise;
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, max-age=60");
    expect(response.json()).toMatchObject({ profile: PROFILE });
    expect(mocks.saveArtistCache).not.toHaveBeenCalled();

    pendingProfile.resolve(complete({ profile: PROFILE, providers: [] }));
    await vi.waitFor(() =>
      expect(mocks.saveArtistCache).toHaveBeenCalledWith(expect.objectContaining({ profile: PROFILE })),
    );
  });

  it("shares a stale profile refresh across concurrent requests", async () => {
    const pendingProfile = deferred<ReturnType<typeof complete<{ profile: typeof PROFILE; providers: [] }>>>();
    mocks.findArtistCache.mockResolvedValue({
      ...freshCache("Canonical Artist"),
      profile: PROFILE,
      profileUpdatedAt: Date.now() - 184 * 24 * 60 * 60 * 1000,
    });
    mocks.fetchArtistProfileSnapshot.mockReturnValue(pendingProfile.promise);
    const app = await buildApp();

    const first = app.inject({ method: "GET", url: "/api/v1/artist-info?artistEntityId=artist-entity-1" });
    const second = app.inject({ method: "GET", url: "/api/v1/artist-info?artistEntityId=artist-entity-1" });

    await vi.waitFor(() => expect(mocks.findShortIdsByTrackUrls).toHaveBeenCalledTimes(2));
    expect(mocks.fetchArtistProfileSnapshot).toHaveBeenCalledTimes(1);
    await expect(Promise.all([first, second])).resolves.toEqual([
      expect.objectContaining({ statusCode: 200 }),
      expect.objectContaining({ statusCode: 200 }),
    ]);

    pendingProfile.resolve(complete({ profile: PROFILE, providers: [] }));
    await vi.waitFor(() => expect(mocks.saveArtistCache).toHaveBeenCalledTimes(1));
  });

  it("shares a stale similar artist track refresh across concurrent requests", async () => {
    const pendingTracks = deferred<ReturnType<typeof complete<never[]>>>();
    const rootCache = {
      ...freshCache("Canonical Artist"),
      profileProviders: ["deezer", "wikipedia"],
      profile: { ...PROFILE, similarArtists: ["Related Artist"] },
    };
    const similarCache = {
      ...freshCache("Related Artist"),
      tracksUpdatedAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
    };
    mocks.findArtistCache.mockImplementation(async (identity) => (identity.kind === "name" ? similarCache : rootCache));
    mocks.fetchArtistTopTracks.mockReturnValue(pendingTracks.promise);
    const app = await buildApp();

    const first = app.inject({ method: "GET", url: "/api/v1/artist-info?artistEntityId=artist-entity-1" });
    const second = app.inject({ method: "GET", url: "/api/v1/artist-info?artistEntityId=artist-entity-1" });

    await vi.waitFor(() => expect(mocks.findShortIdsByTrackUrls).toHaveBeenCalledTimes(2));
    expect(mocks.fetchArtistTopTracks).toHaveBeenCalledTimes(1);
    expect(mocks.fetchArtistTopTracks).toHaveBeenCalledWith("Related Artist");
    await expect(Promise.all([first, second])).resolves.toEqual([
      expect.objectContaining({ statusCode: 200 }),
      expect.objectContaining({ statusCode: 200 }),
    ]);

    pendingTracks.resolve(complete([]));
    await vi.waitFor(() =>
      expect(mocks.saveArtistCache).toHaveBeenCalledWith(
        expect.objectContaining({ artistName: "Related Artist", topTracks: [] }),
      ),
    );
  });

  it("waits for a profile section that has no completed cache timestamp", async () => {
    const pendingProfile = deferred<ReturnType<typeof complete<{ profile: typeof PROFILE; providers: [] }>>>();
    mocks.findArtistCache.mockResolvedValue({ ...freshCache("Canonical Artist"), profile: null, profileUpdatedAt: 0 });
    mocks.fetchArtistProfileSnapshot.mockReturnValue(pendingProfile.promise);
    const app = await buildApp();

    const responsePromise = app.inject({
      method: "GET",
      url: "/api/v1/artist-info?artistEntityId=artist-entity-1",
    });
    await vi.waitFor(() => expect(mocks.fetchArtistProfileSnapshot).toHaveBeenCalled());

    let settled = false;
    void responsePromise.then(() => {
      settled = true;
    });
    expect(settled).toBe(false);

    pendingProfile.resolve(complete({ profile: PROFILE, providers: [] }));
    await expect(responsePromise).resolves.toMatchObject({ statusCode: 200 });
  });

  it("keeps refresh=profile synchronous and isolated from stale tracks and events", async () => {
    mocks.findArtistCache.mockResolvedValue({
      ...freshCache("Canonical Artist"),
      profile: PROFILE,
      tracksUpdatedAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
      eventsUpdatedAt: Date.now() - 2 * 24 * 60 * 60 * 1000,
    });
    const app = await buildApp();

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/artist-info?artistEntityId=artist-entity-1&refresh=profile",
    });

    expect(response.statusCode).toBe(200);
    expect(mocks.fetchArtistProfileSnapshot).toHaveBeenCalledTimes(1);
    expect(mocks.fetchArtistTopTracks).not.toHaveBeenCalled();
    expect(mocks.fetchArtistEvents).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/artist-info sections fetched before the artist name match", () => {
  /** One hour, the distance of every fixture time below from the deploy. */
  const ONE_HOUR_MS = 60 * 60 * 1000;
  /** When the requests in this block are made: a day after the name match reached production. */
  const REQUEST_TIME_MS = ARTIST_NAME_MATCH_DEPLOYED_AT_MS + 24 * ONE_HOUR_MS;
  /** A fetch before the name match, well inside every TTL but the one of events. */
  const FETCHED_BEFORE_FIX_MS = ARTIST_NAME_MATCH_DEPLOYED_AT_MS - ONE_HOUR_MS;
  /** A fetch after the name match reached production. */
  const FETCHED_AFTER_FIX_MS = ARTIST_NAME_MATCH_DEPLOYED_AT_MS + ONE_HOUR_MS;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(REQUEST_TIME_MS);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Stores complete sections for the entity, the profile and the top tracks fetched at the given times. */
  function cacheSections(profileUpdatedAt: number, tracksUpdatedAt: number) {
    mocks.findArtistCache.mockResolvedValue({
      ...freshCache("Canonical Artist"),
      profile: PROFILE,
      profileUpdatedAt,
      tracksUpdatedAt,
      eventsUpdatedAt: FETCHED_AFTER_FIX_MS,
    });
  }

  it("serves a profile and top tracks fetched before the fix and refreshes both in the background", async () => {
    cacheSections(FETCHED_BEFORE_FIX_MS, FETCHED_BEFORE_FIX_MS);
    const app = await buildApp();

    const response = await app.inject({ method: "GET", url: "/api/v1/artist-info?artistEntityId=artist-entity-1" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ profile: PROFILE });
    await vi.waitFor(() =>
      expect(mocks.saveArtistCache).toHaveBeenCalledWith(
        expect.objectContaining({ profile: PROFILE, profileUpdatedAt: REQUEST_TIME_MS }),
      ),
    );
    await vi.waitFor(() =>
      expect(mocks.saveArtistCache).toHaveBeenCalledWith(
        expect.objectContaining({ topTracks: [], tracksUpdatedAt: REQUEST_TIME_MS }),
      ),
    );
    expect(mocks.fetchArtistProfileSnapshot).toHaveBeenCalledWith("Canonical Artist");
    expect(mocks.fetchArtistTopTracks).toHaveBeenCalledWith("Canonical Artist");
    expect(mocks.fetchArtistEvents).not.toHaveBeenCalled();
  });

  it("keeps a profile and top tracks fetched after the fix", async () => {
    cacheSections(FETCHED_AFTER_FIX_MS, FETCHED_AFTER_FIX_MS);
    const app = await buildApp();

    const response = await app.inject({ method: "GET", url: "/api/v1/artist-info?artistEntityId=artist-entity-1" });

    expect(response.statusCode).toBe(200);
    expect(mocks.fetchArtistProfileSnapshot).not.toHaveBeenCalled();
    expect(mocks.fetchArtistTopTracks).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/artist-info incomplete sections", () => {
  /** Stores an incomplete profile for the entity, fetched the given time before the request. */
  function cacheIncompleteProfile(ageMs: number) {
    mocks.findArtistCache.mockResolvedValue({
      ...freshCache("Canonical Artist"),
      profile: PROFILE,
      profileUpdatedAt: Date.now() - ageMs,
      profileComplete: false,
    });
  }

  it("serves an incomplete profile without fetching it again inside the retry window", async () => {
    cacheIncompleteProfile(INCOMPLETE_SECTION_RETRY_MS / 2);
    const app = await buildApp();

    const response = await app.inject({ method: "GET", url: "/api/v1/artist-info?artistEntityId=artist-entity-1" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ profile: PROFILE });
    expect(mocks.fetchArtistProfileSnapshot).not.toHaveBeenCalled();
  });

  it("serves an incomplete profile and fetches it again in the background after the retry window", async () => {
    cacheIncompleteProfile(2 * INCOMPLETE_SECTION_RETRY_MS);
    const app = await buildApp();

    const response = await app.inject({ method: "GET", url: "/api/v1/artist-info?artistEntityId=artist-entity-1" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ profile: PROFILE });
    await vi.waitFor(() =>
      expect(mocks.saveArtistCache).toHaveBeenCalledWith(
        expect.objectContaining({ profile: PROFILE, profileComplete: true }),
      ),
    );
  });
});

describe("GET /api/v1/artist-info similar artists", () => {
  it("answers without waiting for an uncached similar artist's top tracks and fetches them in the background", async () => {
    const pendingTracks = deferred<ReturnType<typeof complete<never[]>>>();
    const rootCache = {
      ...freshCache("Canonical Artist"),
      profileProviders: ["deezer", "wikipedia"],
      profile: { ...PROFILE, similarArtists: ["Related Artist"] },
    };
    mocks.findArtistCache.mockImplementation(async (identity) => (identity.kind === "name" ? null : rootCache));
    mocks.fetchArtistTopTracks.mockReturnValue(pendingTracks.promise);
    const app = await buildApp();

    const response = await app.inject({ method: "GET", url: "/api/v1/artist-info?artistEntityId=artist-entity-1" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ similarArtistTracks: [{ artistName: "Related Artist", track: null }] });
    expect(mocks.fetchArtistTopTracks).toHaveBeenCalledWith("Related Artist");

    pendingTracks.resolve(complete([]));
    await vi.waitFor(() =>
      expect(mocks.saveArtistCache).toHaveBeenCalledWith(expect.objectContaining({ artistName: "Related Artist" })),
    );
  });
});
