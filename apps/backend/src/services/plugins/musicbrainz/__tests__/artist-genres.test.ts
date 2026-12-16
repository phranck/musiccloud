import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchWithTimeoutMock = vi.fn();

vi.mock("../../../../lib/infra/fetch.js", () => ({
  fetchWithTimeout: (url: string, init?: RequestInit, timeoutMs?: number) => fetchWithTimeoutMock(url, init, timeoutMs),
}));

// The request gate has its own tests in `musicbrainz.test.ts`.
vi.mock("../rate-limit.js", () => ({
  acquireMusicBrainzSlot: () => Promise.resolve(),
}));

import { fetchMusicBrainzArtistGenres } from "../artist-genres";

const ARTIST_MBID = "a74b1b7f-71a5-4011-9441-d0b5e4122711";

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
    headers: new Headers(),
  } as unknown as Response;
}

const LOOKUP = {
  id: ARTIST_MBID,
  name: "Radiohead",
  genres: [
    { name: "rock", count: 12 },
    { name: "alternative rock", count: 40 },
    { name: "electronic", count: 9 },
    { name: "art rock", count: 31 },
  ],
};

beforeEach(() => {
  fetchWithTimeoutMock.mockReset();
});

describe("fetchMusicBrainzArtistGenres", () => {
  it("returns the genres of the artist, the most voted first", async () => {
    fetchWithTimeoutMock.mockResolvedValue(jsonResponse(LOOKUP));

    const genres = await fetchMusicBrainzArtistGenres(ARTIST_MBID);

    expect(String(fetchWithTimeoutMock.mock.calls[0]?.[0])).toContain(
      `/ws/2/artist/${ARTIST_MBID}?inc=genres&fmt=json`,
    );
    expect(genres).toEqual(["alternative rock", "art rock", "rock", "electronic"]);
  });

  it("returns no genres when MusicBrainz records none", async () => {
    fetchWithTimeoutMock.mockResolvedValue(jsonResponse({ id: ARTIST_MBID, name: "Radiohead", genres: [] }));

    expect(await fetchMusicBrainzArtistGenres(ARTIST_MBID)).toEqual([]);
  });

  it("returns no genres when MusicBrainz knows no artist of the id", async () => {
    fetchWithTimeoutMock.mockResolvedValue(jsonResponse({ error: "Not Found" }, 404));

    expect(await fetchMusicBrainzArtistGenres(ARTIST_MBID)).toEqual([]);
  });

  it("rejects when the lookup fails", async () => {
    fetchWithTimeoutMock.mockResolvedValue(jsonResponse({}, 500));

    await expect(fetchMusicBrainzArtistGenres(ARTIST_MBID)).rejects.toThrow(/500/);
  });
});
