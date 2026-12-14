import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchWithTimeoutMock = vi.fn();

vi.mock("../../lib/infra/fetch.js", () => ({
  fetchWithTimeout: (url: string, init?: RequestInit, timeoutMs?: number) => fetchWithTimeoutMock(url, init, timeoutMs),
}));

import { UpstreamUnavailableError } from "../../lib/infra/upstream-unavailable";
import { fetchDeezerArtist } from "../../services/artist-composition/sources/deezer-source";

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
    headers: new Headers(),
  } as unknown as Response;
}

const SEARCH_HIT = {
  id: 12345,
  name: "Slowdive",
  picture_xl: "https://e-cdns-images.dzcdn.net/images/artist/abc/1000x1000.jpg",
  picture_big: "https://e-cdns-images.dzcdn.net/images/artist/abc/500x500.jpg",
};

const FAN_RESPONSE = { id: 12345, nb_fan: 250000 };

const TOP_TRACK = {
  title: "Alison",
  duration: 215,
  link: "https://www.deezer.com/track/123",
  album: { title: "Souvlaki", cover_medium: "https://cdn/cover.jpg" },
  artist: { name: "Slowdive" },
};

const RELATED_ARTISTS = { data: [{ name: "Ride" }, { name: "Lush" }], total: 2 };

function routeDeezerCalls(opts: {
  search?: unknown;
  searchStatus?: number;
  fans?: unknown;
  fansStatus?: number;
  topTracks?: unknown;
  topTracksStatus?: number;
  related?: unknown;
  relatedStatus?: number;
}): void {
  fetchWithTimeoutMock.mockImplementation(async (url: string) => {
    if (url.includes("/search/artist")) {
      return jsonResponse(opts.search ?? { data: [] }, opts.searchStatus ?? 200);
    }
    if (url.includes("/top")) {
      return jsonResponse(opts.topTracks ?? { data: [] }, opts.topTracksStatus ?? 200);
    }
    if (url.includes("/related")) {
      return jsonResponse(opts.related ?? { data: [], total: 0 }, opts.relatedStatus ?? 200);
    }
    if (url.includes("/artist/")) {
      return jsonResponse(opts.fans ?? FAN_RESPONSE, opts.fansStatus ?? 200);
    }
    throw new Error(`unexpected URL: ${url}`);
  });
}

beforeEach(() => {
  fetchWithTimeoutMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fetchDeezerArtist", () => {
  it("returns the Deezer artist id and a partial with imageUrl, followers and topTracks", async () => {
    routeDeezerCalls({
      search: { data: [SEARCH_HIT] },
      fans: FAN_RESPONSE,
      topTracks: { data: [TOP_TRACK] },
    });

    const artist = await fetchDeezerArtist("Slowdive");
    const topTracksUrl = String(fetchWithTimeoutMock.mock.calls.find(([url]) => String(url).includes("/top"))?.[0]);

    expect(topTracksUrl).toContain("limit=5");
    expect(artist?.id).toBe(SEARCH_HIT.id);
    expect(artist?.partial).toMatchObject({
      __source: "deezer",
      imageUrl: SEARCH_HIT.picture_xl,
      followers: 250000,
      topTracks: [
        {
          title: "Alison",
          artists: ["Slowdive"],
          albumName: "Souvlaki",
          deezerUrl: "https://www.deezer.com/track/123",
        },
      ],
    });
  });

  it("names the artists Deezer lists as related", async () => {
    routeDeezerCalls({ search: { data: [SEARCH_HIT] }, related: RELATED_ARTISTS });

    const partial = (await fetchDeezerArtist("Slowdive"))?.partial;
    const relatedUrl = String(fetchWithTimeoutMock.mock.calls.find(([url]) => String(url).includes("/related"))?.[0]);

    expect(relatedUrl).toContain(`/artist/${SEARCH_HIT.id}/related?limit=5`);
    expect(partial?.similarArtists).toEqual(["Ride", "Lush"]);
  });

  it("rejects when Deezer answers the related artists without their list", async () => {
    routeDeezerCalls({ search: { data: [SEARCH_HIT] }, related: { id: SEARCH_HIT.id } });

    await expect(fetchDeezerArtist("Slowdive")).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });

  it("returns null when search yields no hit", async () => {
    routeDeezerCalls({ search: { data: [] } });
    expect(await fetchDeezerArtist("Nobody")).toBeNull();
  });

  it("returns Partial with null followers when Deezer has no fan count", async () => {
    routeDeezerCalls({
      search: { data: [SEARCH_HIT] },
      fans: { id: 12345 },
      topTracks: { data: [] },
    });

    const partial = (await fetchDeezerArtist("Slowdive"))?.partial;
    expect(partial?.followers).toBeNull();
    expect(partial?.imageUrl).toBe(SEARCH_HIT.picture_xl);
  });

  /**
   * A failed request is not a missing value: answering with a partial here
   * would let the cache store an artist without followers or top tracks.
   */
  it("rejects when one of its requests fails", async () => {
    routeDeezerCalls({
      search: { data: [SEARCH_HIT] },
      fansStatus: 500,
      topTracks: { data: [] },
    });

    await expect(fetchDeezerArtist("Slowdive")).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });
});
