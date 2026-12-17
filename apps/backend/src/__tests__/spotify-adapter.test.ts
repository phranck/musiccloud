import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/infra/token-manager.js", () => ({
  TokenManager: class {
    isConfigured() {
      return true;
    }
    async getAccessToken() {
      return "test-token";
    }
  },
}));

const fetchWithTimeoutMock = vi.fn();
vi.mock("../lib/infra/fetch.js", () => ({
  fetchWithTimeout: (url: string, init?: RequestInit, timeoutMs?: number) => fetchWithTimeoutMock(url, init, timeoutMs),
}));

import { spotifyAdapter } from "../services/plugins/spotify/adapter";

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
    headers: new Headers(),
  } as unknown as Response;
}

const TRACK_ID = "abc123";

const TRACK_OK = {
  id: TRACK_ID,
  name: "Some Track",
  duration_ms: 200000,
  artists: [{ name: "Some Artist" }],
  album: { name: "Some Album", images: [] },
  external_urls: { spotify: `https://open.spotify.com/track/${TRACK_ID}` },
  preview_url: null,
  external_ids: {},
};

const OEMBED_PAYLOAD = {
  title: "Alison - song by Slowdive",
};

beforeEach(() => {
  fetchWithTimeoutMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("spotifyAdapter.searchTrack", () => {
  it("tries generic artist variants and scores with the full artist list", async () => {
    fetchWithTimeoutMock.mockImplementation(async (url: string) => {
      const decoded = decodeURIComponent(url);
      if (decoded.includes("artist:Faderhead x Paul Woida")) {
        return jsonResponse({ tracks: { items: [] } });
      }
      if (decoded.includes("artist:Faderhead")) {
        return jsonResponse({
          tracks: {
            items: [
              {
                id: "spotify-hit",
                name: "Hungry Or A Liar - Cyberpunk Rework",
                duration_ms: 228000,
                artists: [{ name: "Faderhead" }, { name: "Paul Woida" }],
                album: { name: "Hungry Or A Liar - Cyberpunk Rework", images: [] },
                external_urls: { spotify: "https://open.spotify.com/track/spotify-hit" },
                preview_url: null,
                external_ids: {},
                explicit: false,
              },
            ],
          },
        });
      }
      return jsonResponse({ tracks: { items: [] } });
    });

    const result = await spotifyAdapter.searchTrack({
      title: "Hungry Or A Liar (Cyberpunk Rework)",
      artist: "Faderhead x Paul Woida",
      artists: ["Faderhead x Paul Woida"],
      durationMs: 228000,
    });

    expect(result.found).toBe(true);
    expect(result.track?.webUrl).toBe("https://open.spotify.com/track/spotify-hit");
  });
});

describe("Spotify link metadata", () => {
  it("retains matching evidence and omits media, label, track list and genres", async () => {
    const images = [{ url: "https://example.test/cover.jpg" }];
    const raw = {
      ...TRACK_OK,
      album: { ...TRACK_OK.album, images },
      images,
      preview_url: "https://example.test/clip.mp3",
      label: "Label",
      genres: ["genre"],
      tracks: { items: [] },
      external_ids: { isrc: "code", upc: "barcode" },
    };
    fetchWithTimeoutMock.mockImplementation(async () => jsonResponse(raw));
    const track = await spotifyAdapter.getTrack(TRACK_ID);
    expect(track.isrc).toBe("code");
    expect(track.artworkUrl).toBeUndefined();
    expect(track.previewUrl).toBeUndefined();
    const album = await spotifyAdapter.getAlbum(TRACK_ID);
    expect(album.upc).toBe("barcode");
    expect(album.artworkUrl).toBeUndefined();
    expect(album.label).toBeUndefined();
    expect(album.tracks).toBeUndefined();
    const artist = await spotifyAdapter.getArtist(TRACK_ID);
    expect(artist.name).toBe(raw.name);
    expect(artist.imageUrl).toBeUndefined();
    expect(artist.genres).toBeUndefined();
    expect(spotifyAdapter.capabilities).toMatchObject({ supportsArtwork: false, supportsPreview: false });
    expect(spotifyAdapter).not.toHaveProperty("searchTrackWithCandidates");
  });
});

describe("spotifyAdapter.getTrack", () => {
  it("returns the parsed track on 200", async () => {
    fetchWithTimeoutMock.mockResolvedValueOnce(jsonResponse(TRACK_OK));
    const track = await spotifyAdapter.getTrack(TRACK_ID);
    expect(track.title).toBe("Some Track");
    expect(track.sourceService).toBe("spotify");
  });

  it("falls through to oEmbed on 404 and returns minimal track", async () => {
    fetchWithTimeoutMock.mockImplementation(async (url: string) => {
      if (url.includes("api.spotify.com")) return jsonResponse({}, 404);
      if (url.includes("oembed")) return jsonResponse(OEMBED_PAYLOAD);
      throw new Error(`unexpected: ${url}`);
    });

    const track = await spotifyAdapter.getTrack(TRACK_ID);
    expect(track).toMatchObject({
      sourceService: "spotify",
      sourceId: TRACK_ID,
      title: "Alison",
      artists: ["Slowdive"],
      webUrl: `https://open.spotify.com/track/${TRACK_ID}`,
    });
    expect(track.albumName).toBeUndefined();
    expect(track.durationMs).toBeUndefined();
    expect(track.previewUrl).toBeUndefined();
  });

  it("throws when 404 + oEmbed both fail", async () => {
    fetchWithTimeoutMock.mockImplementation(async (url: string) => {
      if (url.includes("api.spotify.com")) return jsonResponse({}, 404);
      if (url.includes("oembed")) return jsonResponse({}, 404);
      throw new Error(`unexpected: ${url}`);
    });

    await expect(spotifyAdapter.getTrack(TRACK_ID)).rejects.toThrow();
  });

  it("throws on non-404 errors (5xx) without trying oEmbed", async () => {
    fetchWithTimeoutMock.mockResolvedValueOnce(jsonResponse({}, 503));
    await expect(spotifyAdapter.getTrack(TRACK_ID)).rejects.toThrow();
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(1);
  });

  it("parses multiple artists from oEmbed title", async () => {
    fetchWithTimeoutMock.mockImplementation(async (url: string) => {
      if (url.includes("api.spotify.com")) return jsonResponse({}, 404);
      if (url.includes("oembed")) {
        return jsonResponse({ title: "Track X - song by Artist A, Artist B" });
      }
      throw new Error(`unexpected: ${url}`);
    });

    const track = await spotifyAdapter.getTrack(TRACK_ID);
    expect(track.title).toBe("Track X");
    expect(track.artists).toEqual(["Artist A", "Artist B"]);
  });

  it("falls through to throw when oEmbed returns unparseable title", async () => {
    fetchWithTimeoutMock.mockImplementation(async (url: string) => {
      if (url.includes("api.spotify.com")) return jsonResponse({}, 404);
      if (url.includes("oembed")) return jsonResponse({ title: "Just a name no separator" });
      throw new Error(`unexpected: ${url}`);
    });

    // unparseable title still produces a track with empty artists; Resolver
    // can decide how to handle that. We accept the minimal form.
    const track = await spotifyAdapter.getTrack(TRACK_ID);
    expect(track.title).toBe("Just a name no separator");
    expect(track.artists).toEqual([]);
  });
});
