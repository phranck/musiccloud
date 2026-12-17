import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import {
  findTrackByExternalId,
  findTrackByIsrc,
  findTrackByServiceLink,
  loadByShortId,
  persistTrackWithLinks,
} from "../postgres-tracks.js";

const album = {
  id: "a",
  short_id: "Jazz7",
  album_name: "Jazz ist anders",
  artwork_url: "striped",
  service: "spotify",
  url: "album",
  source_url: "album",
  artists: "[]",
  artist_credits: "[]",
};
const single = {
  ...album,
  id: "s",
  short_id: "Redn8",
  album_name: "Lasse redn",
  artwork_url: "dark",
  url: "single",
  source_url: "single",
};

describe("one release per track share", () => {
  it("keeps links with their owning row for both identifier lookups", async () => {
    const pool = { query: async () => ({ rows: [album, single] }) } as unknown as Pool;
    for (const result of [
      await findTrackByIsrc(pool, "DEAAA0700001"),
      await findTrackByExternalId(pool, "isrc", "DEAAA0700001"),
    ]) {
      expect(result).toMatchObject({ shortId: "Jazz7", links: [{ url: "album" }] });
    }
  });

  it.each([
    [album, single],
    [single, album],
  ])("does not overwrite $album_name when the other release arrives", async (stored, incoming) => {
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("FROM tracks t")) return { rows: params.includes("DEAAA0700001") ? [stored] : [] };
      if (sql.includes("INSERT INTO short_urls")) return { rows: [{ id: params[0] }] };
      return { rows: [] };
    });
    const pool = { connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
    const result = await persistTrackWithLinks(pool, {
      sourceTrack: {
        title: "Lasse redn",
        artists: [],
        albumName: incoming.album_name,
        sourceUrl: incoming.source_url,
        isrc: "DEAAA0700001",
      },
      links: [],
    });
    expect(result.trackId).not.toBe(stored.id);
    expect(result.shortId).not.toBe(stored.short_id);
    expect(query.mock.calls.some(([sql]) => sql.includes("UPDATE tracks"))).toBe(false);
  });

  it.each([
    "LASSE REDN",
    "Lasse – redn",
    "Lasse reden",
    "Lasse rden",
  ])("reuses the matching release for %s", async (name) => {
    const pool = { query: async () => ({ rows: [{ ...album, album_name: null }, album, single] }) } as unknown as Pool;
    expect(await findTrackByIsrc(pool, "DEAAA0700001", name)).toMatchObject({
      trackId: "s",
      shortId: "Redn8",
      links: [{ url: "single" }],
    });
  });

  it("keeps the original canonical link behind an alias", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "Jazz7" }] })
      .mockResolvedValueOnce({ rows: [album] });
    const result = await loadByShortId({ query } as unknown as Pool, "alias");
    expect(query.mock.calls[2][1]).toEqual(["Jazz7"]);
    expect(result).toMatchObject({
      shortId: "Jazz7",
      track: { albumName: album.album_name, artworkUrl: album.artwork_url },
    });
  });

  it("rechecks the release under both locks and retains the concurrent winner", async () => {
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("WHERE t.id = $1")) return { rows: [single] };
      if (sql.includes("FROM tracks t")) {
        expect(sql).toContain("track_external_ids");
        expect(params).toEqual(["DEAAA0700001", "single"]);
        return { rows: [album, single] };
      }
      return { rows: [] };
    });
    const pool = { connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
    const result = await persistTrackWithLinks(pool, {
      sourceTrack: {
        sourceUrl: "single",
        title: "Lasse redn",
        artists: [],
        albumName: single.album_name,
        isrc: "DEAAA0700001",
      },
      links: [],
    });
    expect(result).toMatchObject({ trackId: "s", shortId: "Redn8" });
    expect(query.mock.calls.map(([sql]) => sql.trim().split(/\s+/)[0])).toEqual([
      "BEGIN",
      "SELECT",
      "SELECT",
      "SELECT",
      "SELECT",
      "COMMIT",
    ]);
    expect(query.mock.calls.slice(1, 3).map(([, params]) => params)).toEqual([
      ["track-id:DEAAA0700001"],
      ["track-url:single"],
    ]);
  });

  it("does not merge named releases into an unidentified recording", async () => {
    const old = { ...album, source_url: "old", album_name: null };
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("FROM tracks t")) return { rows: [old] };
      if (sql.includes("INSERT INTO short_urls")) return { rows: [{ id: params[0] }] };
      return { rows: [] };
    });
    const pool = { query, connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
    for (const release of [album, single]) {
      expect.soft(await findTrackByIsrc(pool, "DEAAA0700001", release.album_name)).toBeNull();
      const saved = await persistTrackWithLinks(pool, {
        sourceTrack: {
          title: "Lasse redn",
          artists: [],
          albumName: release.album_name,
          isrc: "DEAAA0700001",
          sourceUrl: release.source_url,
        },
        links: [],
      });
      expect.soft(saved.shortId).not.toBe(old.short_id);
    }
  });

  it("rejects a borrowed ID and prefers its unique owner regardless of age", async () => {
    const borrowed = {
      ...album,
      source_service: "deezer",
      url: "single",
      match_method: "isrc",
      known_url: "single",
      known_method: "isrc",
    };
    const owner = {
      ...single,
      source_service: "spotify",
      match_method: "search",
      known_url: "single",
      known_method: "search",
    };
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [borrowed] })
      .mockResolvedValueOnce({ rows: [borrowed, owner] })
      .mockResolvedValueOnce({ rows: [owner, { ...owner, id: "other" }] });
    const pool = { query } as unknown as Pool;
    expect.soft(await findTrackByServiceLink(pool, "spotify", "single")).toBeNull();
    expect.soft((await findTrackByServiceLink(pool, "spotify", "single"))?.shortId).toBe("Redn8");
    expect.soft(await findTrackByServiceLink(pool, "spotify", "single")).toBeNull();
  });

  it("adds missing services to the concurrent winner without replacing its destinations", async () => {
    const added = { ...single, service: "deezer", url: "other" };
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("FROM tracks t")) return { rows: sql.includes("WHERE t.id = $1") ? [single, added] : [single] };
      return { rows: [] };
    });
    const pool = { connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
    const saved = await persistTrackWithLinks(pool, {
      sourceTrack: {
        title: "Lasse redn",
        artists: [],
        albumName: single.album_name,
        sourceUrl: "other",
        isrc: "DEAAA0700001",
      },
      links: [{ service: "deezer", url: "other", confidence: 1, matchMethod: "source" }],
    });
    expect
      .soft(query.mock.calls.find(([sql]) => sql.includes("INSERT INTO service_links"))?.[0])
      .toContain("DO NOTHING");
    expect(saved).toMatchObject({
      shortId: "Redn8",
      canonical: { track: { artworkUrl: "dark" }, links: [{ url: "single" }, { url: "other" }] },
    });
  });
});
