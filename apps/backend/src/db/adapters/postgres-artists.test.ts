import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { findArtistCache, findArtistInfoEntity, saveArtistCache } from "./postgres-artists.js";

describe("artist-info entity repository helpers", () => {
  it("reads an exact entity through its preferred persisted name", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{ artist_entity_id: "artist-entity-1", artist_name: "Canonical Artist" }],
    });
    const pool = { query } as unknown as Pool;

    await expect(findArtistInfoEntity(pool, "artist-entity-1")).resolves.toEqual({
      artistEntityId: "artist-entity-1",
      artistName: "Canonical Artist",
    });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("FROM artist_entities ae"), ["artist-entity-1"]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("name_type = 'canonical'"), ["artist-entity-1"]);
  });

  it("uses a namespace disjoint from legacy artist-name cache rows", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const pool = { query } as unknown as Pool;

    await findArtistCache(pool, { kind: "name", artistName: "entity:artist-entity-1" });
    await findArtistCache(pool, { kind: "entity", artistEntityId: "artist-entity-1" });

    expect(query.mock.calls[0]?.[1]).toEqual(["artist-entity:artist-entity-1"]);
    expect(query.mock.calls[1]?.[1]).toEqual(["artistEntity:artist-entity-1"]);
  });

  it("persists an entity cache row in its entity namespace", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const pool = { query } as unknown as Pool;

    await saveArtistCache(pool, {
      identity: { kind: "entity", artistEntityId: "artist-entity-1" },
      artistName: "Canonical Artist",
      topTracks: [],
    });

    expect(query.mock.calls[0]?.[1]?.[0]).toBe("artistEntity:artist-entity-1");
  });

  it("returns the providers persisted with the profile section", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [
        {
          artist_name: "Canonical Artist",
          profile: null,
          profile_providers: ["spotify", "lastfm"],
          top_tracks: null,
          events: null,
          profile_updated_at: null,
          tracks_updated_at: null,
          events_updated_at: null,
        },
      ],
    });
    const pool = { query } as unknown as Pool;

    await expect(findArtistCache(pool, { kind: "entity", artistEntityId: "artist-entity-1" })).resolves.toMatchObject({
      profileProviders: ["spotify", "lastfm"],
    });
    expect(query.mock.calls[0]?.[0]).toContain("profile_providers");
  });

  it("reads a profile stored without bioUrl with the key set to null", async () => {
    const storedProfile = {
      imageUrl: null,
      genres: ["shoegaze"],
      popularity: 1200,
      followers: 300,
      bioSummary: "A stored biography",
      scrobbles: 9000,
      similarArtists: [],
    };
    const query = vi.fn().mockResolvedValue({
      rows: [
        {
          artist_name: "Canonical Artist",
          profile: JSON.stringify(storedProfile),
          profile_providers: ["lastfm"],
          top_tracks: null,
          events: null,
          profile_updated_at: null,
          tracks_updated_at: null,
          events_updated_at: null,
        },
      ],
    });
    const pool = { query } as unknown as Pool;

    const cached = await findArtistCache(pool, { kind: "entity", artistEntityId: "artist-entity-1" });

    expect(cached?.profile).toEqual({ ...storedProfile, bioUrl: null });
  });

  it("timestamps supplied sections and rejects an older section write", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const pool = { query } as unknown as Pool;

    await saveArtistCache(pool, {
      identity: { kind: "entity", artistEntityId: "artist-entity-1" },
      artistName: "Canonical Artist",
      profile: null,
      profileProviders: ["spotify", "lastfm"],
      profileUpdatedAt: 1_000,
    });

    const [sql, params] = query.mock.calls[0] ?? [];
    expect(sql).toContain("profile_updated_at <= EXCLUDED.profile_updated_at");
    expect(sql).toContain("profile_providers = CASE WHEN");
    expect(params?.[3]).toEqual(["spotify", "lastfm"]);
    expect(params?.[6]).toEqual(new Date(1_000));
  });

  it("reads the completeness of each section", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [
        {
          artist_name: "Canonical Artist",
          profile: null,
          profile_providers: [],
          top_tracks: null,
          events: null,
          profile_updated_at: null,
          tracks_updated_at: null,
          events_updated_at: null,
          profile_complete: false,
          tracks_complete: true,
          events_complete: false,
        },
      ],
    });
    const pool = { query } as unknown as Pool;

    await expect(findArtistCache(pool, { kind: "entity", artistEntityId: "artist-entity-1" })).resolves.toMatchObject({
      profileComplete: false,
      tracksComplete: true,
      eventsComplete: false,
    });
  });

  it("writes a section's completeness with the section and under its date condition", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const pool = { query } as unknown as Pool;

    await saveArtistCache(pool, {
      identity: { kind: "entity", artistEntityId: "artist-entity-1" },
      artistName: "Canonical Artist",
      profile: null,
      profileUpdatedAt: 1_000,
      profileComplete: false,
    });

    const [sql, params] = query.mock.calls[0] ?? [];
    expect(sql).toContain(
      "profile_complete = CASE WHEN $12 AND (artist_cache.profile_updated_at IS NULL OR artist_cache.profile_updated_at <= EXCLUDED.profile_updated_at) THEN EXCLUDED.profile_complete",
    );
    expect(params?.slice(14)).toEqual([false, true, true]);
  });

  it("does not update profile provenance for a sibling section write", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const pool = { query } as unknown as Pool;

    await saveArtistCache(pool, {
      identity: { kind: "entity", artistEntityId: "artist-entity-1" },
      artistName: "Canonical Artist",
      topTracks: [],
      tracksUpdatedAt: 2_000,
    });

    const [sql, params] = query.mock.calls[0] ?? [];
    expect(sql).toContain("profile_providers = CASE WHEN $12");
    expect(params?.[3]).toEqual([]);
    expect(params?.[11]).toBe(false);
  });
});
