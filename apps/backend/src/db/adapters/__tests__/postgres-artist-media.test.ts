import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import { type ArtistWithLinkRow, buildCachedArtistResult, loadArtistByShortId } from "../postgres-artists.js";

const row: ArtistWithLinkRow = {
  id: "artist",
  artist_entity_id: "artist",
  name: "Artist",
  image_url: "https://i.scdn.co/image/portrait",
  genres: '["rock"]',
  source_service: "qobuz",
  source_url: "https://www.qobuz.com/artist/1",
  service: "spotify",
  link_url: "https://open.spotify.com/artist/1",
  match_method: "search",
  confidence: 1,
  short_id: "Artist1",
  created_at: new Date(0),
  updated_at: new Date(0),
};

describe("stored artist metadata", () => {
  it.each([
    "spotify",
    "qobuz",
    "apple-music",
    null,
  ])("filters legacy enrichment from %s but keeps the link", async (source) => {
    const rows = [{ ...row, source_service: source }];
    const pool = { query: vi.fn().mockResolvedValue({ rows }) } as unknown as Pool;
    const share = await loadArtistByShortId(pool, "Artist1");
    const cached = buildCachedArtistResult(rows);
    for (const result of [share, cached]) {
      expect(result?.artist.imageUrl).toBeFalsy();
      expect(result?.artist.genres).toEqual([]);
      expect(result?.links[0].url).toBe(row.link_url);
    }
    expect(rows[0].image_url).toBe(row.image_url);
  });

  it("retains a non-Spotify portrait and native provider genres", () => {
    const image = "https://cdn-images.dzcdn.net/artist/1";
    const native = { ...row, source_service: "musicbrainz", service: "musicbrainz", image_url: image };
    expect(buildCachedArtistResult([native])?.artist).toMatchObject({ imageUrl: image, genres: ["rock"] });
    expect(buildCachedArtistResult([{ ...native, source_service: "spotify" }])?.artist.genres).toEqual([]);
  });
});
