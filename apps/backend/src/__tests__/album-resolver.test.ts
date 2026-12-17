import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const providerRequest = vi.fn();
vi.mock("../lib/infra/fetch", () => ({
  fetchWithTimeout: (...args: unknown[]) => providerRequest(...args),
}));

// ─── Mock: repository ─────────────────────────────────────────────────────────

const mockRepo = {
  findAlbumByUrl: vi.fn().mockResolvedValue(null),
  findAlbumByServiceLink: vi.fn().mockResolvedValue(null),
  findAlbumByUpc: vi.fn().mockResolvedValue(null),
  findExistingAlbumByUpc: vi.fn().mockResolvedValue(null),
  persistAlbumWithLinks: vi.fn().mockResolvedValue({ albumId: "test-album-id", shortId: "ab1234" }),
  addLinksToAlbum: vi.fn().mockResolvedValue(undefined),
  replaceRecordingArtwork: vi.fn().mockResolvedValue(true),
  loadAlbumByShortId: vi.fn().mockResolvedValue(null),
  findTrackPreviews: vi.fn().mockResolvedValue([]),
  upsertTrackPreview: vi.fn().mockResolvedValue(undefined),
  findAlbumPreviews: vi.fn().mockResolvedValue([]),
  upsertAlbumPreview: vi.fn().mockResolvedValue(undefined),
  // track methods (required by interface)
  findTrackByUrl: vi.fn(),
  findTrackByIsrc: vi.fn(),
  persistTrackWithLinks: vi.fn(),
  addLinksToTrack: vi.fn(),
  loadTrackByShortId: vi.fn(),
  getStats: vi.fn(),
};

vi.mock("../db/index.js", () => ({
  getRepository: vi.fn().mockResolvedValue(mockRepo),
}));

// ─── Mock: adapters ───────────────────────────────────────────────────────────

const MOCK_SOURCE_ALBUM = {
  upc: "094638246428",
  sourceService: "spotify" as const,
  sourceId: "6dVIqQ8qmQ5GBnJ9shOYGE",
  title: "Random Access Memories",
  artists: ["Daft Punk"],
  releaseDate: "2013-05-17",
  totalTracks: 13,
  artworkUrl: "https://example.com/artwork.jpg",
  label: "Columbia",
  webUrl: "https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE",
  tracks: [
    { title: "Give Life Back to Music", isrc: "GBUM71301166", trackNumber: 1, durationMs: 269000 },
    { title: "Giorgio by Moroder", isrc: "GBUM71301167", trackNumber: 2, durationMs: 540000 },
    { title: "Get Lucky", isrc: "GBUM71301168", trackNumber: 8, durationMs: 369000 },
  ],
};

const MOCK_DEEZER_ALBUM = {
  upc: "094638246428",
  sourceService: "deezer" as const,
  sourceId: "302127",
  title: "Random Access Memories",
  artists: ["Daft Punk"],
  releaseDate: "2013-05-17",
  totalTracks: 13,
  artworkUrl: "https://example.com/deezer-artwork.jpg",
  webUrl: "https://www.deezer.com/album/302127",
};

const mockSpotifyAdapter = {
  id: "spotify" as const,
  displayName: "Spotify",
  detectUrl: vi.fn().mockReturnValue(null),
  detectAlbumUrl: vi
    .fn()
    .mockImplementation((url: string) => (url.includes("spotify.com/album") ? "6dVIqQ8qmQ5GBnJ9shOYGE" : null)),
  getAlbum: vi.fn().mockResolvedValue(MOCK_SOURCE_ALBUM),
  findAlbumByUpc: vi.fn().mockResolvedValue(null),
  searchAlbum: vi.fn().mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" }),
  albumCapabilities: { supportsUpc: true, supportsAlbumSearch: true, supportsTrackListing: true },
  capabilities: { supportsIsrc: true, supportsPreview: false, supportsArtwork: true },
  getTrack: vi.fn(),
  findByIsrc: vi.fn().mockResolvedValue(null),
  searchTrack: vi.fn().mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" }),
};

const mockDeezerAdapter = {
  id: "deezer" as const,
  displayName: "Deezer",
  detectUrl: vi.fn().mockReturnValue(null),
  detectAlbumUrl: vi.fn().mockReturnValue(null),
  getAlbum: vi.fn(),
  findAlbumByUpc: vi.fn().mockResolvedValue(MOCK_DEEZER_ALBUM),
  searchAlbum: vi.fn().mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" }),
  albumCapabilities: { supportsUpc: true, supportsAlbumSearch: true, supportsTrackListing: true },
  capabilities: { supportsIsrc: true, supportsPreview: true, supportsArtwork: true },
  getTrack: vi.fn(),
  findByIsrc: vi.fn().mockResolvedValue(null),
  searchTrack: vi.fn().mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" }),
};

const mockTidalAdapter = {
  id: "tidal" as const,
  displayName: "Tidal",
  detectUrl: vi.fn().mockReturnValue(null),
  detectAlbumUrl: vi.fn().mockReturnValue(null),
  getAlbum: vi.fn(),
  findAlbumByUpc: vi.fn().mockResolvedValue(null),
  searchAlbum: vi.fn().mockResolvedValue({
    found: true,
    album: {
      upc: "094638246428",
      sourceService: "tidal",
      sourceId: "123456",
      title: "Random Access Memories",
      artists: ["Daft Punk"],
      webUrl: "https://tidal.com/browse/album/123456",
    },
    confidence: 0.92,
    matchMethod: "search",
  }),
  albumCapabilities: { supportsUpc: true, supportsAlbumSearch: true, supportsTrackListing: true },
  capabilities: { supportsIsrc: true, supportsPreview: false, supportsArtwork: true },
  getTrack: vi.fn(),
  findByIsrc: vi.fn().mockResolvedValue(null),
  searchTrack: vi.fn().mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" }),
};

// Mock adapter list
vi.mock("../services/index.js", () => ({
  getActiveAdapters: vi.fn().mockResolvedValue([mockDeezerAdapter, mockSpotifyAdapter, mockTidalAdapter]),
  identifyService: vi.fn(),
  findInactiveServiceFor: vi.fn().mockResolvedValue(null),
  filterDisabledLinks: vi.fn(async <T>(links: T[]) => links),
}));

// Import AFTER mocks are set up
const { resolveAlbumUrl, resolveAlbumTextSearch } = await import("../services/album-resolver.js");
const { findInactiveServiceFor, getActiveAdapters } = await import("../services/index.js");
const { youtubeAdapter } = await import("../services/plugins/youtube/adapter.js");

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("AlbumResolver: resolveAlbumUrl", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRepo.findAlbumByUrl.mockResolvedValue(null);
    mockRepo.findAlbumByServiceLink.mockResolvedValue(null);
    mockRepo.findAlbumByUpc.mockResolvedValue(null);
    mockRepo.findAlbumPreviews.mockResolvedValue([]);
    mockSpotifyAdapter.getAlbum.mockResolvedValue(MOCK_SOURCE_ALBUM);
    mockSpotifyAdapter.findAlbumByUpc.mockResolvedValue(null);
    mockDeezerAdapter.findAlbumByUpc.mockResolvedValue(MOCK_DEEZER_ALBUM);
    mockTidalAdapter.findAlbumByUpc.mockResolvedValue(null);
    mockTidalAdapter.searchAlbum.mockResolvedValue({
      found: true,
      album: {
        upc: "094638246428",
        sourceService: "tidal",
        sourceId: "123456",
        title: "Random Access Memories",
        artists: ["Daft Punk"],
        webUrl: "https://tidal.com/browse/album/123456",
      },
      confidence: 0.92,
      matchMethod: "search",
    });
  });

  it("should resolve an album URL and return cross-service links", async () => {
    const result = await resolveAlbumUrl("https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE");

    expect(result.sourceAlbum.title).toBe("Random Access Memories");
    expect(result.sourceAlbum.artists).toEqual(["Daft Punk"]);
    expect(result.sourceAlbum.upc).toBe("094638246428");
    expect(result.links.length).toBeGreaterThan(0);
  });

  /**
   * The source link is the address the request came in on, so it is the album
   * by definition rather than something a UPC lookup found. Reporting `upc`
   * here made the field say a lookup happened that never did.
   */
  it("reports the source service as the source, at the top of the scale", async () => {
    const result = await resolveAlbumUrl("https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE");

    const spotifyLink = result.links.find((l) => l.service === "spotify");
    expect(spotifyLink).toBeDefined();
    expect(spotifyLink?.confidence).toBe(1.0);
    expect(spotifyLink?.matchMethod).toBe("source");
  });

  it("should use UPC lookup for cross-service resolution", async () => {
    const result = await resolveAlbumUrl("https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE");

    const deezerLink = result.links.find((l) => l.service === "deezer");
    expect(deezerLink).toBeDefined();
    expect(deezerLink?.matchMethod).toBe("upc");
    expect(deezerLink?.confidence).toBe(1.0);
  });

  it("should fall back to search when UPC lookup returns null", async () => {
    const result = await resolveAlbumUrl("https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE");

    const tidalLink = result.links.find((l) => l.service === "tidal");
    expect(tidalLink).toBeDefined();
    expect(tidalLink?.matchMethod).toBe("search");
    expect(tidalLink?.confidence).toBeGreaterThan(0.6);
  });

  it("should return cached result when cache hit", async () => {
    const cachedAlbum = {
      album: MOCK_SOURCE_ALBUM,
      albumId: "cached-id",
      links: [{ service: "deezer", url: "https://www.deezer.com/album/302127", confidence: 1.0, matchMethod: "upc" }],
      updatedAt: Date.now() - 1000,
    };
    mockRepo.findAlbumByUrl.mockResolvedValue(cachedAlbum);

    const result = await resolveAlbumUrl("https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE");

    expect(result.albumId).toBe("cached-id");
    expect(mockSpotifyAdapter.getAlbum).not.toHaveBeenCalled();
  });

  it("does not refresh Deezer when a cached album has a fresh preview row", async () => {
    const cachedAlbum = {
      album: MOCK_SOURCE_ALBUM,
      albumId: "cached-id",
      links: [
        {
          service: "spotify",
          url: "https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE",
          confidence: 1.0,
          matchMethod: "upc",
        },
        { service: "deezer", url: "https://www.deezer.com/album/302127", confidence: 1.0, matchMethod: "upc" },
        { service: "tidal", url: "https://tidal.com/browse/album/123456", confidence: 0.9, matchMethod: "search" },
      ],
      updatedAt: Date.now() - 365 * 24 * 60 * 60 * 1000,
    };
    mockRepo.findAlbumByUrl.mockResolvedValue(cachedAlbum);
    mockRepo.findAlbumPreviews.mockResolvedValue([
      {
        service: "deezer",
        url: "https://cdnt-preview.dzcdn.net/api/1/1/foo.mp3?hdnea=exp=4102444800~hmac=abc",
        expiresAt: new Date("2100-01-01T00:00:00Z"),
        observedAt: new Date(),
      },
    ]);

    await resolveAlbumUrl("https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE");

    expect(mockRepo.findAlbumPreviews).toHaveBeenCalledWith("cached-id");
    expect(mockDeezerAdapter.findAlbumByUpc).not.toHaveBeenCalled();
    expect(mockDeezerAdapter.searchAlbum).not.toHaveBeenCalled();
    expect(mockRepo.upsertAlbumPreview).not.toHaveBeenCalled();
  });

  it("refreshes and persists Deezer preview when the cached album preview row is expired", async () => {
    const freshPreviewUrl = "https://cdnt-preview.dzcdn.net/api/1/1/fresh.mp3?hdnea=exp=4102444800~hmac=abc";
    const cachedAlbum = {
      album: MOCK_SOURCE_ALBUM,
      albumId: "cached-id",
      links: [
        {
          service: "spotify",
          url: "https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE",
          confidence: 1.0,
          matchMethod: "upc",
        },
        { service: "deezer", url: "https://www.deezer.com/album/302127", confidence: 1.0, matchMethod: "upc" },
        { service: "tidal", url: "https://tidal.com/browse/album/123456", confidence: 0.9, matchMethod: "search" },
      ],
      updatedAt: Date.now() - 365 * 24 * 60 * 60 * 1000,
    };
    mockRepo.findAlbumByUrl.mockResolvedValue(cachedAlbum);
    mockRepo.findAlbumPreviews.mockResolvedValue([
      {
        service: "deezer",
        url: "https://cdnt-preview.dzcdn.net/api/1/1/old.mp3?hdnea=exp=946684800~hmac=abc",
        expiresAt: new Date("2000-01-01T00:00:00Z"),
        observedAt: new Date("1999-12-31T00:00:00Z"),
      },
    ]);
    mockDeezerAdapter.findAlbumByUpc.mockResolvedValue({
      ...MOCK_DEEZER_ALBUM,
      topTrackPreviewUrl: freshPreviewUrl,
    });

    const result = await resolveAlbumUrl("https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE");

    expect(mockDeezerAdapter.findAlbumByUpc).toHaveBeenCalledWith("094638246428");
    expect(mockRepo.addLinksToAlbum).not.toHaveBeenCalled();
    expect(mockRepo.upsertAlbumPreview).toHaveBeenCalledWith(
      "cached-id",
      expect.objectContaining({ service: "deezer", url: freshPreviewUrl }),
    );
    expect(result.sourceAlbum.topTrackPreviewUrl).toBe(freshPreviewUrl);
  });

  it("answers a link the database already holds without asking its service", async () => {
    mockRepo.findAlbumByServiceLink.mockResolvedValue({
      album: MOCK_SOURCE_ALBUM,
      albumId: "known-id",
      links: [{ service: "deezer", url: "https://www.deezer.com/album/302127", confidence: 1.0, matchMethod: "upc" }],
      updatedAt: Date.now() - 1000,
    });
    mockSpotifyAdapter.getAlbum.mockRejectedValue(new Error("Spotify is down"));

    const result = await resolveAlbumUrl("https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE");

    expect(result.albumId).toBe("known-id");
    expect(mockRepo.findAlbumByServiceLink).toHaveBeenCalledWith("spotify", "6dVIqQ8qmQ5GBnJ9shOYGE");
    expect(mockSpotifyAdapter.getAlbum).not.toHaveBeenCalled();
  });

  it("should throw NOT_MUSIC_LINK for unrecognized album URL", async () => {
    await expect(resolveAlbumUrl("https://www.example.com/album/123")).rejects.toThrow("Unrecognized album URL");
  });

  it("names the service when the album link belongs to one that is inactive", async () => {
    vi.mocked(findInactiveServiceFor).mockResolvedValueOnce("musicbrainz");

    await expect(
      resolveAlbumUrl("https://musicbrainz.org/release/b84ee12a-09ef-421b-82de-0441a926375b"),
    ).rejects.toMatchObject({ code: "SERVICE_DISABLED", context: { service: "musicbrainz" } });
  });

  it("should throw SERVICE_DOWN when getAlbum fails", async () => {
    mockSpotifyAdapter.getAlbum.mockRejectedValue(new Error("API error"));

    await expect(resolveAlbumUrl("https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE")).rejects.toThrow(
      "Failed to fetch album from spotify",
    );
  });
});

describe("AlbumResolver: resolveAlbumTextSearch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRepo.findAlbumByUpc.mockResolvedValue(null);
    mockSpotifyAdapter.searchAlbum.mockResolvedValue({
      found: true,
      album: MOCK_SOURCE_ALBUM,
      confidence: 0.95,
      matchMethod: "search",
    });
    mockDeezerAdapter.findAlbumByUpc.mockResolvedValue(MOCK_DEEZER_ALBUM);
    mockTidalAdapter.findAlbumByUpc.mockResolvedValue(null);
    mockTidalAdapter.searchAlbum.mockResolvedValue({
      found: true,
      album: {
        upc: "094638246428",
        sourceService: "tidal",
        sourceId: "123456",
        title: "Random Access Memories",
        artists: ["Daft Punk"],
        webUrl: "https://tidal.com/browse/album/123456",
      },
      confidence: 0.88,
      matchMethod: "search",
    });
  });

  it("should resolve a text query to an album", async () => {
    const result = await resolveAlbumTextSearch("Random Access Memories Daft Punk");

    expect(result.sourceAlbum.title).toBe("Random Access Memories");
    expect(result.links.length).toBeGreaterThan(0);
  });

  it("skips Spotify for album discovery even when it would match", async () => {
    mockTidalAdapter.searchAlbum.mockResolvedValue({ found: false });
    await expect(resolveAlbumTextSearch("Random Access Memories")).rejects.toThrow();
    expect(mockSpotifyAdapter.searchAlbum).not.toHaveBeenCalled();
  });

  it("should iterate adapters in registry order (Deezer first)", async () => {
    await resolveAlbumTextSearch("Random Access Memories");

    expect(mockDeezerAdapter.searchAlbum).toHaveBeenCalled();
  });

  it("reports a search without result when no adapter finds an album", async () => {
    mockSpotifyAdapter.searchAlbum.mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" });
    mockDeezerAdapter.searchAlbum.mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" });
    mockTidalAdapter.searchAlbum.mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" });

    await expect(resolveAlbumTextSearch("Nonexistent Album Nobody")).rejects.toThrow(
      "No album found for the search query",
    );
  });

  it("should use UPC cache dedup when search finds an album with known UPC", async () => {
    const cachedResult = {
      album: MOCK_SOURCE_ALBUM,
      albumId: "cached-upc-id",
      links: [{ service: "deezer", url: "https://www.deezer.com/album/302127", confidence: 1.0, matchMethod: "upc" }],
      updatedAt: Date.now() - 5000,
    };
    mockRepo.findAlbumByUpc.mockResolvedValue(cachedResult);

    const result = await resolveAlbumTextSearch("Random Access Memories");
    expect(result.albumId).toBe("cached-upc-id");
  });
});

describe("AlbumResolver: recording-cover policy", () => {
  const video = "https://i.ytimg.com/vi/ImX2w6Ufj4w/maxresdefault.jpg";

  beforeEach(() => {
    vi.clearAllMocks();
    mockRepo.findAlbumByUrl.mockResolvedValue(null);
    mockRepo.findAlbumByServiceLink.mockResolvedValue(null);
    mockRepo.findAlbumByUpc.mockResolvedValue(null);
    vi.mocked(getActiveAdapters).mockResolvedValue([mockSpotifyAdapter, mockDeezerAdapter]);
    mockSpotifyAdapter.getAlbum.mockResolvedValue({ ...MOCK_SOURCE_ALBUM, artworkUrl: video });
    mockSpotifyAdapter.findAlbumByUpc.mockResolvedValue(null);
    mockSpotifyAdapter.searchAlbum.mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" });
    mockDeezerAdapter.findAlbumByUpc.mockResolvedValue(MOCK_DEEZER_ALBUM);
  });
  afterEach(() => {
    vi.mocked(getActiveAdapters).mockResolvedValue([mockDeezerAdapter, mockSpotifyAdapter, mockTidalAdapter]);
  });

  it("uses a catalogue cover instead of a video image on a fresh album", async () => {
    const result = await resolveAlbumUrl(MOCK_SOURCE_ALBUM.webUrl);
    expect(result.sourceAlbum.artworkUrl).toBe(MOCK_DEEZER_ALBUM.artworkUrl);
  });

  it("recovers a cached cover from its original catalogue provider", async () => {
    vi.mocked(getActiveAdapters).mockResolvedValue([mockDeezerAdapter]);
    mockRepo.findAlbumByUrl.mockResolvedValue({
      albumId: "cached-id",
      shortId: "existing-album",
      updatedAt: Date.now(),
      album: { ...MOCK_DEEZER_ALBUM, artworkUrl: video },
      links: [{ service: "deezer", url: MOCK_DEEZER_ALBUM.webUrl, confidence: 1, matchMethod: "source" }],
    });
    mockRepo.findAlbumPreviews.mockResolvedValue([
      { service: "deezer", url: "https://example.test/preview.mp3", expiresAt: null, observedAt: new Date() },
    ]);

    const result = await resolveAlbumUrl(MOCK_DEEZER_ALBUM.webUrl);

    expect(result.sourceAlbum.artworkUrl).toBe(MOCK_DEEZER_ALBUM.artworkUrl);
    expect(result.shortId).toBe("existing-album");
    expect(result.links).toHaveLength(1);
  });

  it("recovers a cached album cover even while its existing preview is fresh", async () => {
    mockRepo.findAlbumByUrl.mockResolvedValue({
      albumId: "cached-id",
      updatedAt: Date.now(),
      album: { ...MOCK_SOURCE_ALBUM, artworkUrl: video },
      links: [
        { service: "spotify", url: MOCK_SOURCE_ALBUM.webUrl, confidence: 1, matchMethod: "source" },
        { service: "deezer", url: MOCK_DEEZER_ALBUM.webUrl, confidence: 1, matchMethod: "upc" },
      ],
    });
    mockRepo.findAlbumPreviews.mockResolvedValue([
      { service: "deezer", url: "https://example.test/preview.mp3", expiresAt: null, observedAt: new Date() },
    ]);
    const result = await resolveAlbumUrl(MOCK_SOURCE_ALBUM.webUrl);
    expect(result.sourceAlbum.artworkUrl).toBe(MOCK_DEEZER_ALBUM.artworkUrl);
    expect(result.albumId).toBe("cached-id");
  });
});

describe("AlbumResolver: artwork fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRepo.findAlbumByUrl.mockResolvedValue(null);
    mockRepo.findAlbumByUpc.mockResolvedValue(null);
  });

  it("should fill missing artwork from cross-service result (e.g. Tidal source)", async () => {
    const tidalAlbumNoArtwork = {
      ...MOCK_SOURCE_ALBUM,
      sourceService: "tidal" as const,
      sourceId: "999",
      artworkUrl: undefined,
      webUrl: "https://tidal.com/browse/album/999",
    };

    mockTidalAdapter.detectAlbumUrl.mockImplementation((url: string) =>
      url.includes("tidal.com/album") ? "999" : null,
    );
    mockTidalAdapter.getAlbum.mockResolvedValue(tidalAlbumNoArtwork);

    // Spotify finds the album via UPC with artwork
    mockSpotifyAdapter.findAlbumByUpc.mockResolvedValue({
      ...MOCK_SOURCE_ALBUM,
      artworkUrl: "https://i.scdn.co/image/fallback-artwork.jpg",
    });
    mockDeezerAdapter.findAlbumByUpc.mockResolvedValue(MOCK_DEEZER_ALBUM);

    const result = await resolveAlbumUrl("https://tidal.com/album/999");

    expect(result.sourceAlbum.artworkUrl).toBe(MOCK_DEEZER_ALBUM.artworkUrl);
    const spotify = result.links.find((link) => link.service === "spotify");
    expect(spotify?.matchMethod).toBe("upc");
    expect(spotify?.artworkUrl).toBeUndefined();
    expect(spotify?.label).toBeUndefined();
    expect(spotify?.upc).toBeUndefined();
  });

  it("borrows a permitted cover for a Spotify URL", async () => {
    mockSpotifyAdapter.getAlbum.mockResolvedValue(MOCK_SOURCE_ALBUM);
    mockDeezerAdapter.findAlbumByUpc.mockResolvedValue(MOCK_DEEZER_ALBUM);
    mockTidalAdapter.findAlbumByUpc.mockResolvedValue(null);
    mockTidalAdapter.searchAlbum.mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" });

    const result = await resolveAlbumUrl("https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE");

    expect(result.sourceAlbum.artworkUrl).toBe(MOCK_DEEZER_ALBUM.artworkUrl);
  });
});

describe("AlbumResolver: ISRC-based inference", () => {
  it("should skip ISRC inference when source album has no tracks", async () => {
    const albumWithoutTracks = { ...MOCK_SOURCE_ALBUM, tracks: undefined };
    mockSpotifyAdapter.getAlbum.mockResolvedValue(albumWithoutTracks);
    mockDeezerAdapter.findAlbumByUpc.mockResolvedValue(null);
    mockDeezerAdapter.searchAlbum.mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" });

    mockRepo.findAlbumByUrl.mockResolvedValue(null);
    mockRepo.findAlbumByUpc.mockResolvedValue(null);

    // Should not throw, just return no deezer link
    const result = await resolveAlbumUrl("https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE");
    const deezerLink = result.links.find((l) => l.service === "deezer");
    expect(deezerLink).toBeUndefined();
  });
});

describe("AlbumResolver: Apple artwork", () => {
  const APPLE_COVER = "https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/aa/bb/cc/source/640x640bb.jpg";
  const SPOTIFY_COVER = "https://i.scdn.co/image/ab67616d0000b273";
  const APPLE_ALBUM_URL = "https://music.apple.com/us/album/random-access-memories/617154241";

  const mockAppleAdapter = {
    id: "apple-music" as const,
    displayName: "Apple Music",
    detectUrl: vi.fn().mockReturnValue(null),
    detectAlbumUrl: vi.fn((url: string) => (url.includes("music.apple.com") ? "us:617154241" : null)),
    getAlbum: vi.fn(),
    findAlbumByUpc: vi.fn().mockResolvedValue(null),
    searchAlbum: vi.fn().mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" }),
    albumCapabilities: { supportsUpc: true, supportsAlbumSearch: true, supportsTrackListing: true },
    capabilities: { supportsIsrc: true, supportsPreview: false, supportsArtwork: false },
    getTrack: vi.fn(),
    findByIsrc: vi.fn().mockResolvedValue(null),
    searchTrack: vi.fn().mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" }),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockRepo.findAlbumByUrl.mockResolvedValue(null);
    mockRepo.findAlbumByServiceLink.mockResolvedValue(null);
    mockRepo.findAlbumByUpc.mockResolvedValue(null);
    vi.mocked(getActiveAdapters).mockResolvedValue([
      mockDeezerAdapter,
      mockAppleAdapter,
      mockSpotifyAdapter,
      mockTidalAdapter,
    ] as never);
    mockAppleAdapter.getAlbum.mockResolvedValue({
      ...MOCK_SOURCE_ALBUM,
      sourceService: "apple-music" as const,
      sourceId: "617154241",
      artworkUrl: APPLE_COVER,
      webUrl: APPLE_ALBUM_URL,
    });
    mockTidalAdapter.findAlbumByUpc.mockResolvedValue(null);
    mockTidalAdapter.searchAlbum.mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" });
  });

  afterEach(() => {
    vi.mocked(getActiveAdapters).mockResolvedValue([mockDeezerAdapter, mockSpotifyAdapter, mockTidalAdapter] as never);
  });

  it("borrows Deezer artwork for an Apple album even when Spotify matches", async () => {
    mockSpotifyAdapter.findAlbumByUpc.mockResolvedValue({ ...MOCK_SOURCE_ALBUM, artworkUrl: SPOTIFY_COVER });
    mockDeezerAdapter.findAlbumByUpc.mockResolvedValue(MOCK_DEEZER_ALBUM);

    const result = await resolveAlbumUrl(APPLE_ALBUM_URL);

    expect(result.sourceAlbum.artworkUrl).toBe(MOCK_DEEZER_ALBUM.artworkUrl);
  });

  it("keeps no cover for an Apple album when no other service has one", async () => {
    mockSpotifyAdapter.findAlbumByUpc.mockResolvedValue(null);
    mockSpotifyAdapter.searchAlbum.mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" });
    mockDeezerAdapter.findAlbumByUpc.mockResolvedValue(null);
    mockDeezerAdapter.searchAlbum.mockResolvedValue({ found: false, confidence: 0, matchMethod: "search" });

    const result = await resolveAlbumUrl(APPLE_ALBUM_URL);

    expect(result.sourceAlbum.artworkUrl).toBeUndefined();
  });
});

describe("AlbumResolver: YouTube Music album destinations", () => {
  const playlistId = "OLAK5uy_k-hEURafyudUOfdMDqalsXn4G6ci_5yeM";
  const artistCredit = {
    text: "Faderhead",
    navigationEndpoint: {
      browseEndpoint: {
        browseEndpointContextSupportedConfigs: {
          browseEndpointContextMusicConfig: { pageType: "MUSIC_PAGE_TYPE_ARTIST" },
        },
      },
    },
  };

  function hexEncodedJson(value: unknown): string {
    return JSON.stringify(value).replace(/[\s\S]/g, (character) => {
      const code = character.charCodeAt(0);
      return code <= 0xff ? `\\x${code.toString(16).padStart(2, "0")}` : character;
    });
  }

  function hydration(path: "search" | "browse", data: unknown): string {
    const escapedPath = String.raw`\/${path}`;
    return `<script>try {const initialData = [];initialData.push({path: '${escapedPath}', params: JSON.parse('\\x7b\\x7d'), data: '${hexEncodedJson(data)}'});ytcfg.set({'YTMUSIC_INITIAL_DATA': initialData});} catch (e) {}</script>`;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    providerRequest.mockReset();
    vi.stubEnv("YOUTUBE_API_KEY", "unit-key");
    mockRepo.findAlbumByUpc.mockResolvedValue(null);
    mockRepo.findAlbumPreviews.mockResolvedValue([]);
    vi.mocked(getActiveAdapters).mockResolvedValue([mockDeezerAdapter, youtubeAdapter] as never);
    mockDeezerAdapter.searchAlbum.mockResolvedValue({
      found: true,
      album: {
        ...MOCK_DEEZER_ALBUM,
        upc: undefined,
        title: "Legacy Code",
        artists: ["Faderhead"],
        releaseDate: "2026-11-13",
        totalTracks: 12,
        tracks: undefined,
      },
      confidence: 1,
      matchMethod: "search",
    });

    const searchData = {
      contents: {
        tabbedSearchResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        musicCardShelfRenderer: {
                          title: { runs: [{ text: "Legacy Code" }] },
                          subtitle: {
                            runs: [{ text: "Album" }, { text: " • " }, artistCredit, { text: " • " }, { text: "2026" }],
                          },
                          buttons: [{ buttonRenderer: { command: { watchPlaylistEndpoint: { playlistId } } } }],
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    };
    const albumData = {
      contents: {
        musicResponsiveHeaderRenderer: {
          title: { runs: [{ text: "Legacy Code" }] },
          subtitle: { runs: [{ text: "Album" }, { text: " • " }, { text: "2026" }] },
          straplineTextOne: { runs: [artistCredit] },
          secondSubtitle: { runs: [{ text: "12 songs" }, { text: " • " }, { text: "49 minutes" }] },
        },
      },
    };
    const details = {
      id: playlistId,
      snippet: {
        title: "Album - Legacy Code",
        channelId: "UCBR8-60-B28hp2BmDPdntcQ",
        channelTitle: "YouTube",
        description: "",
        publishedAt: "2026-09-28T17:23:21.787872Z",
      },
      contentDetails: { itemCount: 12 },
    };

    providerRequest.mockImplementation(async (input: string) => {
      const url = String(input);
      if (url.startsWith("https://music.youtube.com/search?")) {
        return new Response(hydration("search", searchData), { headers: { "content-type": "text/html" } });
      }
      if (url.startsWith("https://music.youtube.com/playlist?")) {
        return new Response(hydration("browse", albumData), { headers: { "content-type": "text/html" } });
      }
      if (url.startsWith("https://www.googleapis.com/youtube/v3/playlists?")) {
        return Response.json({ kind: "youtube#playlistListResponse", items: [details] });
      }
      throw new Error("Unexpected provider request");
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.mocked(getActiveAdapters).mockResolvedValue([mockDeezerAdapter, mockSpotifyAdapter, mockTidalAdapter] as never);
  });

  it("adds YouTube Music exactly once for a resolved album without unused detail enrichment", async () => {
    const result = await resolveAlbumTextSearch("Faderhead Legacy Code");

    const youtube = result.links.filter((link) => link.service === "youtube");
    const youtubeMusic = result.links.filter((link) => link.service === "youtube-music");
    expect(youtube).toHaveLength(1);
    expect(youtubeMusic).toHaveLength(1);
    expect(youtube[0]).toMatchObject({
      url: `https://www.youtube.com/playlist?list=${playlistId}`,
      externalId: playlistId,
      confidence: 0.99,
      matchMethod: "search",
    });
    expect(youtubeMusic[0]).toMatchObject({
      url: `https://music.youtube.com/playlist?list=${playlistId}`,
      externalId: playlistId,
      confidence: 0.99,
      matchMethod: "search",
    });
    expect(
      providerRequest.mock.calls.filter(([url]) => String(url).startsWith("https://music.youtube.com/playlist?")),
    ).toHaveLength(0);
  });

  it("derives and persists YouTube Music when cached album resolution gains YouTube", async () => {
    vi.mocked(getActiveAdapters).mockResolvedValue([mockSpotifyAdapter, youtubeAdapter] as never);
    mockRepo.findAlbumByUrl.mockResolvedValue({
      album: {
        ...MOCK_SOURCE_ALBUM,
        upc: "700573869966",
        title: "Legacy Code",
        artists: ["Faderhead"],
        releaseDate: "2026-11-13",
        totalTracks: 12,
        tracks: undefined,
      },
      albumId: "cached-youtube-id",
      shortId: "fsdMxeI5",
      updatedAt: Date.now(),
      links: [
        {
          service: "spotify",
          url: "https://open.spotify.com/album/7JmfeMfEH8vNdQJBgj1fLU",
          confidence: 1,
          matchMethod: "source",
        },
      ],
    });

    const result = await resolveAlbumUrl("https://open.spotify.com/album/7JmfeMfEH8vNdQJBgj1fLU");

    expect(result.shortId).toBe("fsdMxeI5");
    expect(result.links.filter((link) => link.service === "youtube")).toHaveLength(1);
    expect(result.links.filter((link) => link.service === "youtube-music")).toHaveLength(1);
    expect(mockRepo.addLinksToAlbum).toHaveBeenCalledWith(
      "cached-youtube-id",
      expect.arrayContaining([
        expect.objectContaining({ service: "youtube", externalId: playlistId }),
        expect.objectContaining({
          service: "youtube-music",
          url: `https://music.youtube.com/playlist?list=${playlistId}`,
          externalId: playlistId,
        }),
      ]),
    );
    expect(vi.mocked(mockRepo.addLinksToAlbum).mock.calls[0]?.[1]).toHaveLength(2);
  });

  it("derives and persists YouTube Music from an already cached YouTube link with no other missing service", async () => {
    vi.mocked(getActiveAdapters).mockResolvedValue([mockSpotifyAdapter, youtubeAdapter] as never);
    mockRepo.findAlbumByUrl.mockResolvedValue({
      album: {
        ...MOCK_SOURCE_ALBUM,
        upc: "700573869966",
        title: "Legacy Code",
        artists: ["Faderhead"],
        releaseDate: "2026-11-13",
        totalTracks: 12,
        tracks: undefined,
      },
      albumId: "cached-youtube-id",
      shortId: "fsdMxeI5",
      updatedAt: Date.now(),
      links: [
        {
          service: "spotify",
          url: "https://open.spotify.com/album/7JmfeMfEH8vNdQJBgj1fLU",
          confidence: 1,
          matchMethod: "source",
        },
        {
          service: "youtube",
          url: `https://www.youtube.com/playlist?list=${playlistId}`,
          confidence: 0.99,
          matchMethod: "search",
        },
      ],
    });

    const result = await resolveAlbumUrl("https://open.spotify.com/album/7JmfeMfEH8vNdQJBgj1fLU");

    expect(result.shortId).toBe("fsdMxeI5");
    expect(result.links.filter((link) => link.service === "youtube-music")).toHaveLength(1);
    expect(mockRepo.addLinksToAlbum).toHaveBeenCalledWith("cached-youtube-id", [
      expect.objectContaining({
        service: "youtube-music",
        url: `https://music.youtube.com/playlist?list=${playlistId}`,
        confidence: 0.99,
        matchMethod: "search",
        externalId: playlistId,
      }),
    ]);
  });

  it("does not derive or persist YouTube Music while its parent service is unavailable", async () => {
    vi.mocked(getActiveAdapters).mockResolvedValue([mockSpotifyAdapter] as never);
    mockRepo.findAlbumByUrl.mockResolvedValue({
      album: { ...MOCK_SOURCE_ALBUM, title: "Legacy Code", artists: ["Faderhead"], tracks: undefined },
      albumId: "cached-youtube-id",
      shortId: "fsdMxeI5",
      updatedAt: Date.now(),
      links: [
        {
          service: "spotify",
          url: "https://open.spotify.com/album/7JmfeMfEH8vNdQJBgj1fLU",
          confidence: 1,
          matchMethod: "source",
        },
        {
          service: "youtube",
          url: `https://www.youtube.com/playlist?list=${playlistId}`,
          confidence: 0.99,
          matchMethod: "search",
        },
      ],
    });

    const result = await resolveAlbumUrl("https://open.spotify.com/album/7JmfeMfEH8vNdQJBgj1fLU");

    expect(result.links.filter((link) => link.service === "youtube-music")).toHaveLength(0);
    expect(mockRepo.addLinksToAlbum).not.toHaveBeenCalled();
  });
});
