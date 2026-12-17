import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CachedTrackResult, PersistTrackData } from "../../db/repository.js";
import type { NormalizedTrack } from "../types.js";

const { repository, adapters } = vi.hoisted(() => ({
  adapters: vi.fn(),
  repository: {
    findTrackByUrl: vi.fn(),
    findTrackByServiceLink: vi.fn(),
    findTrackByIsrc: vi.fn(),
    persistTrackWithLinks: vi.fn(),
    readVinylLayout: async () => null,
    readServiceLinkMisses: async () => [],
    findTrackPreviews: async () => [],
    addTrackExternalIds: vi.fn(),
    upsertTrackPreview: vi.fn(),
    updateTrackTimestamp: async () => {},
  },
}));

vi.mock("../../db/index.js", () => ({ getRepository: async () => repository }));
vi.mock("../index.js", () => ({
  getActiveAdapters: adapters,
  identifyService: async () => (await adapters())[0],
  findInactiveServiceFor: async () => null,
  filterDisabledLinks: async <T>(links: T[]) => links,
}));

import type { Pool } from "pg";
import { findTrackByServiceLink } from "../../db/adapters/postgres-tracks.js";
import { persistTrackAndRespond } from "../resolve-response.js";
import { resolveSelectedCandidate, resolveTextSearchWithDisambiguation, resolveUrl } from "../resolver.js";
import { completeFreshResolution } from "../track-resolver/completion.js";

const album: NormalizedTrack = {
  sourceService: "spotify",
  sourceId: "album",
  title: "Lasse redn",
  artists: ["Die Ärzte"],
  isrc: "DEAAA0700001",
  albumName: "Jazz ist anders",
  artworkUrl: "https://example.test/striped.jpg",
  webUrl: "https://open.spotify.com/track/album",
  previewUrl: "https://example.test/preview.mp3",
};
const single = {
  ...album,
  sourceId: "single",
  albumName: "Lasse redn",
  artworkUrl: "https://example.test/dark.jpg",
  webUrl: "https://open.spotify.com/track/single",
};
const tracks = [album, single];
const store = new Map<string, CachedTrackResult>();

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
  adapters.mockResolvedValue([
    {
      id: "spotify",
      displayName: "Spotify",
      getTrack: async (id: string) => tracks.find((t) => t.sourceId === id),
      searchTrackWithCandidates: async () => ({ candidates: tracks.map((track) => ({ track, confidence: 0.7 })) }),
    },
  ]);
  repository.findTrackByUrl.mockImplementation((url: string) => store.get(url));
  repository.findTrackByServiceLink.mockResolvedValue(null);
  repository.findTrackByIsrc.mockImplementation((isrc: string) =>
    [...store.values()].find((row) => row.track.isrc === isrc),
  );
  repository.persistTrackWithLinks.mockImplementation(({ sourceTrack, links }: PersistTrackData) => {
    const track = tracks.find((t) => t.webUrl === sourceTrack.sourceUrl);
    if (!track) throw new Error("Unexpected source");
    const row = { trackId: track.sourceId, shortId: `id-${track.sourceId}`, track, links, updatedAt: 0 };
    store.set(track.webUrl, row);
    return { ...row, artistCredits: [] };
  });
});

describe("selected release of one recording", () => {
  it.each([
    [album, single],
    [single, album],
  ])("preserves both releases starting with $albumName", async (first, second) => {
    const { candidates } = await resolveTextSearchWithDisambiguation("Lasse reden");
    for (const track of [first, second, first, second]) {
      const selected = candidates?.find((c) => c.albumName === track.albumName);
      if (!selected) throw new Error("Missing candidate");
      const result = await resolveSelectedCandidate(selected.id);
      const response = await persistTrackAndRespond(result, "https://example.test");
      expect(response).toMatchObject({
        shortUrl: `https://example.test/id-${track.sourceId}`,
        track: { albumName: track.albumName, artworkUrl: track.artworkUrl },
        links: expect.arrayContaining([expect.objectContaining({ url: track.webUrl })]),
      });
    }
    expect(repository.persistTrackWithLinks).toHaveBeenCalledTimes(2);
  });

  it("does not accept a borrowed service link to another release", async () => {
    repository.findTrackByServiceLink.mockResolvedValue({
      track: album,
      links: [],
      trackId: "album",
      shortId: "existing",
    });
    expect((await resolveSelectedCandidate("spotify:single")).sourceTrack).toEqual(single);
  });

  it("does not offer an album destination for a single with the same ISRC", async () => {
    const [spotify] = await adapters();
    adapters.mockResolvedValue([
      spotify,
      {
        id: "deezer",
        capabilities: { supportsIsrc: true },
        findByIsrc: async () => ({ ...album, sourceService: "deezer", webUrl: "https://www.deezer.com/track/1" }),
        searchTrack: async () => ({ found: false }),
      },
    ]);
    const result = await resolveSelectedCandidate("spotify:single");
    expect(result.links.map((link) => link.service)).not.toContain("deezer");
  });

  it("never fills a missing single cover from the album by ISRC", async () => {
    adapters.mockResolvedValue([{ id: "deezer", findByIsrc: async () => album }]);
    const result = await completeFreshResolution({ ...single, artworkUrl: undefined }, [], undefined);
    expect(result.sourceTrack.artworkUrl).toBeUndefined();
  });

  it("answers from the concurrent winner with both providers and its protected cover", async () => {
    const links = ["spotify", "deezer"].map((service) => ({
      service,
      url: `https://example.test/${service}`,
      matchMethod: "source",
      confidence: 1,
    }));
    repository.persistTrackWithLinks.mockResolvedValueOnce({
      trackId: "winner",
      shortId: "Redn8",
      artistCredits: [],
      canonical: { track: { ...single, artworkUrl: "https://example.test/protected" }, links },
    });
    const response = await persistTrackAndRespond(
      await resolveSelectedCandidate("spotify:single"),
      "https://example.test",
    );
    expect(response).toMatchObject({
      shortUrl: "https://example.test/Redn8",
      track: { artworkUrl: "https://example.test/protected" },
      links: [{ service: "spotify" }, { service: "deezer" }],
    });
  });

  it.each([true, false])("opens a provider URL through a confirmed source or metadata (owner=%s)", async (hasOwner) => {
    const borrowed = {
      id: "a",
      source_service: "deezer",
      source_url: "old",
      known_method: "isrc",
      known_url: single.webUrl,
      album_name: album.albumName,
    };
    const owner = {
      ...borrowed,
      id: "s",
      source_service: "spotify",
      source_url: single.webUrl,
      known_method: "search",
      album_name: single.albumName,
      artwork_url: single.artworkUrl,
      service: "spotify",
      url: single.webUrl,
      confidence: 1,
      match_method: "search",
      short_id: "Redn8",
      artists: "[]",
      artist_credits: "[]",
    };
    const pool = { query: async () => ({ rows: hasOwner ? [borrowed, owner] : [borrowed] }) } as unknown as Pool;
    repository.findTrackByServiceLink.mockImplementation((service, id) => findTrackByServiceLink(pool, service, id));
    const getTrack = vi.fn(async () => single);
    adapters.mockResolvedValue([{ id: "spotify", detectUrl: () => single.sourceId, getTrack }]);
    const result = await resolveUrl("https://open.spotify.com/intl-de/track/single");
    expect(getTrack).toHaveBeenCalledTimes(hasOwner ? 0 : 1);
    expect(result.sourceTrack).toMatchObject({ albumName: single.albumName, artworkUrl: single.artworkUrl });
    expect(result.links[0].url).toBe(single.webUrl);
  });
});
