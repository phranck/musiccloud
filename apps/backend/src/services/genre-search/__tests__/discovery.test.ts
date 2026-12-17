import Fastify from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerApiErrorHandling } from "../../../lib/infra/api-error-handler.js";
import { respondToResolveRequest } from "../../../routes/resolve.js";
import { invalidateEnabledCache } from "../../plugins/registry.js";
import type { Destination, Identity } from "../destinations.js";
import { getGenreIllustration } from "../genre-directory.js";
import { runGenreBrowse, runGenreSearch } from "../index.js";
import { enrichEditions } from "../release-cache.js";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), query: vi.fn() }));
vi.mock("../../../lib/infra/fetch.js", () => ({ fetchWithTimeout: mocks.fetch }));
vi.mock("../../../db/pool.js", () => ({ getDatabasePool: () => ({ query: mocks.query }) }));
vi.mock("../../resolver.js", () => ({}));
vi.mock("../../resolve-response.js", () => ({}));
// Skip provider pacing and background MusicBrainz work, keeping the real concurrency and identity checks.
vi.mock("../../../lib/infra/throttle.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/infra/throttle.js")>();
  return { ...actual, createMinIntervalThrottle: () => actual.createMinIntervalThrottle(0) };
});
vi.mock("../release-cache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../release-cache.js")>()),
  enrichEditions: vi.fn(),
}));

const mbid = (id: number) => `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`;
const jazz = { name: "jazz", id: mbid(1), sha256: "a".repeat(64) };
const hipHop = { name: "hip hop", id: mbid(2), sha256: "b".repeat(64) };
const song = {
  id: 123,
  title: "Take Five",
  duration: 324,
  isrc: "USABC5900123",
  artist: { id: 45, name: "Dave Brubeck", picture_big: "https://img/artist" },
  album: { id: 67, title: "Time Out", cover_medium: "https://img/album" },
};
const album = { ...song.album, record_type: "album", artist: { name: "The Dave Brubeck Quartet" } };
const hit: Identity = {
  id: mbid(song.id),
  title: song.title,
  artists: [{ name: song.artist.name, artist_mbid: mbid(song.artist.id) }],
  albumName: album.title,
  releaseId: mbid(album.id),
  durationMs: song.duration * 1000,
  isrcs: [song.isrc],
};
const metadata = {
  recording: { name: hit.title, length: hit.durationMs, isrcs: hit.isrcs },
  artist: { artists: hit.artists },
  release: { name: hit.albumName, mbid: hit.releaseId, release_group_mbid: mbid(68) },
  tag: { recording: [{ tag: jazz.name, genre_mbid: jazz.id, count: 2 }] },
};

type Match = { id: string; releaseId: string; destination: Destination };

// Only provider caches may be written during discovery. Any other SQL fails the test.
function mockPool(recordings: Identity[] = [], matches: Match[] = []) {
  mocks.query.mockReset().mockImplementation(async (sql: string) => {
    if (sql.includes("FROM genre_directory")) return { rows: [jazz, hipHop] };
    if (sql.includes("FROM service_plugins")) return { rows: [] };
    if (sql.includes("FROM genre_radio_cache AS radio")) return { rows: [] };
    if (sql.includes("FROM genre_radio_cache"))
      return { rows: recordings.length ? [{ key: "hot:jazz", recordings }] : [] };
    if (sql.includes("FROM genre_deezer_matches")) return { rows: matches };
    if (sql.includes("FROM artist_images")) return { rows: [] };
    if (/^INSERT INTO (genre_radio_cache|genre_deezer_matches|artist_images)\b/.test(sql)) return { rows: [] };
    throw new Error(`Unexpected SQL: ${sql}`);
  });
}

function writes() {
  return mocks.query.mock.calls.filter(([sql]) => sql.startsWith("INSERT"));
}
function paths() {
  return mocks.fetch.mock.calls.map(([url]) => new URL(url).pathname);
}

beforeEach(() => {
  invalidateEnabledCache();
  vi.mocked(enrichEditions).mockClear();
  mockPool();
  mocks.fetch.mockReset().mockImplementation(async (url: string) => {
    const { host, pathname } = new URL(url);
    switch (host + pathname) {
      case "api.listenbrainz.org/1/lb-radio/tags":
        return Response.json([{ recording_mbid: hit.id }, { recording_mbid: hit.id }]);
      case "api.listenbrainz.org/1/metadata/recording/":
        return Response.json({ [hit.id]: metadata });
      case `api.deezer.com/track/isrc:${song.isrc}`:
        return Response.json(song);
      case "api.deezer.com/album/67":
        return Response.json(album);
      default:
        throw new Error(`Unexpected request: ${url}`);
    }
  });
});

describe("stored genre directory", () => {
  it("sorts the grid and versions each illustration by its own hash without calling providers", async () => {
    expect(await runGenreBrowse()).toEqual({
      status: "genre-browse",
      genres: [
        {
          name: "hip hop",
          displayName: "Hip Hop",
          artworkUrl: `/api/genre-artwork/tile-${hipHop.id}?v=${hipHop.sha256}`,
        },
        { name: "jazz", displayName: "Jazz", artworkUrl: `/api/genre-artwork/tile-${jazz.id}?v=${jazz.sha256}` },
      ],
    });
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("JOIN genre_tile_images"));
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("loads the stored bytes by genre MBID and rejects invalid IDs before lookup", async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    mocks.query.mockResolvedValueOnce({ rows: [{ jpeg }] });
    expect(await getGenreIllustration("jazz")).toBeUndefined();
    expect(await getGenreIllustration(jazz.id)).toEqual(jpeg);
    expect(mocks.query).toHaveBeenCalledTimes(1);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("FROM genre_tile_images"), [jazz.id]);
  });

  it.each([
    { query: "genre:?", rows: [] },
    { query: "genre: ?", rows: [jazz, { ...hipHop, sha256: null }] },
  ])("rejects an incomplete directory for $query and recovers after import", async ({ query, rows }) => {
    mocks.query.mockResolvedValueOnce({ rows });
    expect(await resolveGenre(query)).toEqual([500, "MC-SYS-0001"]);
    expect((await runGenreBrowse()).genres).toHaveLength(2);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});

describe("ListenBrainz discovery with Deezer destinations", () => {
  it("verifies the recording and album before returning three resolvable columns", async () => {
    const { results } = await runGenreSearch("genre: jazz");
    expect(paths()).toEqual(["/1/lb-radio/tags", "/1/metadata/recording/", `/track/isrc:${song.isrc}`, "/album/67"]);
    expect(JSON.parse(mocks.fetch.mock.calls[1][1].body)).toEqual({
      recording_mbids: [hit.id],
      inc: "artist release tag",
    });
    expect(results.tracks).toMatchObject([
      {
        title: "Take Five",
        durationMs: 324000,
        webUrl: "https://www.deezer.com/track/123",
        artworkUrl: "https://img/album",
      },
    ]);
    expect(results.albums).toMatchObject([
      {
        title: "Time Out",
        artists: [album.artist.name],
        webUrl: "https://www.deezer.com/album/67",
        artworkUrl: "https://img/album",
      },
    ]);
    expect(results.artists).toMatchObject([
      { name: "Dave Brubeck", webUrl: "https://www.deezer.com/artist/45", imageUrl: "https://img/artist" },
    ]);
    expect(enrichEditions).toHaveBeenCalledWith([hit.releaseId]);
    expect(writes().map(([sql]) => sql.split(" ")[2])).toEqual([
      "genre_radio_cache",
      "genre_deezer_matches",
      "artist_images",
    ]);
  });

  it("reuses the stored radio and exact edition match without provider calls", async () => {
    const query = "genre: jazz, albums: 1";
    const first = await runGenreSearch(query);
    const [[, [key, count, radio]], [, [matches]]] = writes();
    expect(key).toBe("hot:jazz");
    expect(JSON.parse(matches)).toMatchObject([
      { id: hit.id, releaseId: hit.releaseId, destination: { album: 67, track: 123 } },
    ]);
    mockPool(JSON.parse(radio), JSON.parse(matches));
    mocks.fetch.mockClear();
    expect(await runGenreSearch(query)).toEqual(first);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("FROM genre_radio_cache"), [[key], count]);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("FROM genre_deezer_matches"), [
      [hit.id],
      [hit.releaseId],
    ]);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  it("requires a matching recording or release-group tag even for a radio recommendation", async () => {
    const { results } = await runGenreSearch("genre: shoegaze, albums: 1");
    expect(results).toEqual({ albums: [], tracks: null, artists: null });
    expect(paths()).toEqual(["/1/lb-radio/tags", "/1/metadata/recording/"]);
    expect(writes()).toEqual([]);
  });

  it("merges normalized genre names and only fills the requested column", async () => {
    mocks.fetch
      .mockResolvedValueOnce(Response.json([{ recording_mbid: hit.id }]))
      .mockResolvedValueOnce(
        Response.json({ [hit.id]: { ...metadata, tag: { release_group: metadata.tag.recording } } }),
      );
    const { results } = await runGenreSearch("genre: Jazz|jazz, albums: 1");
    expect(results).toMatchObject({ albums: [{ id: "67" }], tracks: null, artists: null });
    expect(new URL(mocks.fetch.mock.calls[0][0]).searchParams.get("tag")).toBe("jazz");
    expect(paths().filter((path) => path === "/1/lb-radio/tags")).toHaveLength(1);
  });

  it("rejects a redirected album instead of combining two editions", async () => {
    mockPool([hit]);
    mocks.fetch.mockResolvedValueOnce(Response.json(song)).mockResolvedValueOnce(Response.json({ ...album, id: 68 }));
    expect((await runGenreSearch("genre: jazz")).results).toEqual({ tracks: [], albums: [], artists: [] });
    expect(writes()).toEqual([]);
  });

  it("matches the requested edition by text when an ISRC points at a different release", async () => {
    mockPool([hit]);
    mocks.fetch
      .mockResolvedValueOnce(Response.json({ ...song, album: { id: 68, title: "Reissue" } }))
      .mockResolvedValueOnce(Response.json({ data: [song, song] }));
    expect((await runGenreSearch("genre: jazz, albums: 1")).results.albums).toMatchObject([{ id: "67" }]);
    expect(paths()).toEqual([`/track/isrc:${song.isrc}`, "/search/track", "/album/67"]);
  });

  it("keeps singles out of albums while retaining the recording", async () => {
    mockPool([hit]);
    mocks.fetch
      .mockResolvedValueOnce(Response.json(song))
      .mockResolvedValueOnce(Response.json({ ...album, record_type: "single" }));
    const { results } = await runGenreSearch("genre: jazz, albums: 1, tracks: 1");
    expect(results).toMatchObject({ tracks: [{ id: "123" }], albums: [], artists: null });
  });

  it("prioritizes different performers, then fills with distinct tracks from repeated performers", async () => {
    const repeat = { ...hit, id: mbid(124), title: "Blue Rondo" };
    const other = { ...hit, id: mbid(125), artists: [{ name: "Other Artist", artist_mbid: mbid(46) }] };
    const recordings = [hit, repeat, other];
    mockPool(
      recordings,
      recordings.map((row, i) => ({
        id: row.id,
        releaseId: mbid(album.id),
        destination: {
          track: 123 + i,
          title: row.title,
          durationMs: 324000,
          album: 67,
          albumName: album.title,
          albumArtist: "Various Artists",
          isAlbum: true,
          artist: row === other ? 46 : 45,
          artistName: row.artists[0].name,
        },
      })),
    );
    const { results } = await runGenreSearch("genre: jazz, tracks: 3, albums: 1");
    expect(results.tracks?.map((t) => t.id)).toEqual(["123", "125", "124"]);
    expect(results.albums).toMatchObject([{ id: "67", artists: ["Various Artists"] }]);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("limits simultaneous catalogue lookups and preserves selected album order", async () => {
    const data = Array.from({ length: 9 }, (_, i) => ({
      ...song,
      id: 128 + i,
      isrc: `USABC590012${i}`,
      album: { ...song.album, id: 70 + i },
    }));
    mockPool(data.map((t) => ({ ...hit, id: mbid(t.id), isrcs: [t.isrc], releaseId: mbid(t.album.id) })));
    let active = 0;
    let peak = 0;
    mocks.fetch.mockImplementation(async (url: string) => {
      const { pathname } = new URL(url);
      peak = Math.max(peak, ++active);
      await new Promise<void>((resolve) => setImmediate(resolve));
      active--;
      if (pathname.startsWith("/track/isrc:")) return Response.json(data.find((t) => pathname.endsWith(t.isrc)));
      return Response.json({ ...album, id: Number(pathname.split("/").pop()) });
    });
    const { results } = await runGenreSearch("genre: jazz, albums: 9");
    expect(results.albums?.map((a) => a.id)).toEqual(data.map((t) => String(t.album.id)));
    expect(peak).toBeLessThanOrEqual(4);
    expect(mocks.fetch).toHaveBeenCalledTimes(18);
  });
});

async function resolveGenre(query: string) {
  const app = Fastify();
  registerApiErrorHandling(app);
  app.post("/resolve", (_, reply) => respondToResolveRequest(reply, { query }, undefined));
  try {
    const response = await app.inject({ method: "POST", url: "/resolve" });
    const body = response.json();
    expect(body.errorId).toBeTruthy();
    expect(body.message).toContain(body.error);
    expect(response.body).not.toContain("private details");
    return [response.statusCode, body.error];
  } finally {
    await app.close();
  }
}

describe("genre error boundaries", () => {
  it.each(["genre:?", "genre: jazz"])("preserves database failures from %s", async (query) => {
    mocks.query.mockRejectedValueOnce(Object.assign(new Error("private details"), { code: "08006" }));
    expect(await resolveGenre(query)).toEqual([503, "MC-DB-0003"]);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rejects malformed queries before lookup", async () => {
    expect(await resolveGenre("genre: jazz, count: 0")).toEqual([400, "MC-URL-0003"]);
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("does not call providers when Deezer is disabled", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ id: "deezer", enabled: false }] });
    expect(await resolveGenre("genre: jazz")).toEqual([503, "MC-API-0001"]);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("classifies transport failure after a radio-cache miss", async () => {
    mocks.fetch.mockRejectedValueOnce(new Error("private details"));
    expect(await resolveGenre("genre: jazz")).toEqual([503, "MC-API-0001"]);
    expect(writes()).toEqual([]);
  });

  it.each([
    null,
    { data: {} },
    { error: "private details" },
  ])("rejects malformed radio responses (%j) without caching", async (payload) => {
    mocks.fetch.mockResolvedValueOnce(Response.json(payload));
    expect(await resolveGenre("genre: jazz")).toEqual([503, "MC-API-0001"]);
    expect(writes()).toEqual([]);
    expect((await runGenreSearch("genre: jazz")).results.tracks).toHaveLength(1);
  });

  it("propagates album refusal after track lookup without storing the match", async () => {
    mockPool([hit]);
    mocks.fetch.mockResolvedValueOnce(Response.json(song)).mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect(await resolveGenre("genre: jazz")).toEqual([503, "MC-API-0001"]);
    expect(paths()).toEqual([`/track/isrc:${song.isrc}`, "/album/67"]);
    expect(writes()).toEqual([]);
  });
});
