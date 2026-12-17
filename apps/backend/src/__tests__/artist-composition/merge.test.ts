import { describe, expect, it } from "vitest";

import { mergeArtistPartials } from "../../services/artist-composition/merge.js";
import { ARTIST_MERGE_STRATEGY } from "../../services/artist-composition/strategy.js";
import type { ArtistPartial } from "../../services/artist-composition/types.js";

const NAME = "Radiohead";
const testStrategy: typeof ARTIST_MERGE_STRATEGY = {
  ...ARTIST_MERGE_STRATEGY,
  imageUrl: ["deezer", "wikipedia"],
  genres: ["deezer", "musicbrainz"],
};

describe("mergeArtistPartials", () => {
  it("respects per-field source priority (Deezer wins imageUrl)", () => {
    const partials: ArtistPartial[] = [
      { __source: "wikipedia", imageUrl: "https://other/a.jpg" },
      { __source: "deezer", imageUrl: "https://deezer/b.jpg" },
    ];
    const merged = mergeArtistPartials(partials, ARTIST_MERGE_STRATEGY, NAME);
    expect(merged.imageUrl).toBe("https://deezer/b.jpg");
  });

  it("falls back to lower-priority source when higher is missing", () => {
    const partials: ArtistPartial[] = [{ __source: "wikipedia", imageUrl: "https://other/a.jpg" }];
    const merged = mergeArtistPartials(partials, testStrategy, NAME);
    expect(merged.imageUrl).toBe("https://other/a.jpg");
  });

  it("returns null when no source provides the field", () => {
    const partials: ArtistPartial[] = [{ __source: "musicbrainz", genres: ["shoegaze"] }];
    const merged = mergeArtistPartials(partials, ARTIST_MERGE_STRATEGY, NAME);
    expect(merged.imageUrl).toBeNull();
    expect(merged.followers).toBeNull();
  });

  it("returns empty array for missing array-typed fields", () => {
    const merged = mergeArtistPartials([], ARTIST_MERGE_STRATEGY, NAME);
    expect(merged.genres).toEqual([]);
    expect(merged.similarArtists).toEqual([]);
    expect(merged.topTracks).toEqual([]);
  });

  it("filters out null entries from input partials", () => {
    const partials = [null, { __source: "deezer" as const, imageUrl: "https://deezer/x.jpg" }, null];
    const merged = mergeArtistPartials(partials, ARTIST_MERGE_STRATEGY, NAME);
    expect(merged.imageUrl).toBe("https://deezer/x.jpg");
  });

  it("treats empty arrays as missing and falls through to next source", () => {
    const partials: ArtistPartial[] = [
      { __source: "deezer", genres: [] },
      { __source: "musicbrainz", genres: ["alt-rock"] },
    ];
    const merged = mergeArtistPartials(partials, testStrategy, NAME);
    expect(merged.genres).toEqual(["alt-rock"]);
  });

  it("treats explicit null values as missing and falls through", () => {
    const partials: ArtistPartial[] = [
      { __source: "deezer", imageUrl: null },
      { __source: "wikipedia", imageUrl: "https://other/a.jpg" },
    ];
    const merged = mergeArtistPartials(partials, testStrategy, NAME);
    expect(merged.imageUrl).toBe("https://other/a.jpg");
  });

  it("keeps name from caller, ignoring source partials", () => {
    const partials: ArtistPartial[] = [{ __source: "deezer", name: "Other" }];
    const merged = mergeArtistPartials(partials, ARTIST_MERGE_STRATEGY, NAME);
    expect(merged.name).toBe(NAME);
  });

  it("with all sources present, returns fully populated CanonicalArtist", () => {
    const partials: ArtistPartial[] = [
      {
        __source: "deezer",
        imageUrl: "https://deezer/img",
        followers: 2_000_000,
        similarArtists: ["The Smiths"],
        topTracks: [],
      },
      { __source: "musicbrainz", genres: ["art rock"] },
      {
        __source: "wikipedia",
        bioSummary: "british band",
        bioUrl: "https://en.wikipedia.org/wiki/Radiohead",
      },
    ];
    const merged = mergeArtistPartials(partials, ARTIST_MERGE_STRATEGY, NAME);
    expect(merged).toEqual({
      name: NAME,
      imageUrl: "https://deezer/img",
      genres: ["art rock"],
      followers: 2_000_000,
      bioSummary: "british band",
      bioUrl: "https://en.wikipedia.org/wiki/Radiohead",
      similarArtists: ["The Smiths"],
      topTracks: [],
    });
  });

  it("ignores duplicate source entries (last write wins per source)", () => {
    const partials: ArtistPartial[] = [
      { __source: "deezer", imageUrl: "https://first" },
      { __source: "deezer", imageUrl: "https://second" },
    ];
    const merged = mergeArtistPartials(partials, ARTIST_MERGE_STRATEGY, NAME);
    expect(merged.imageUrl).toBe("https://second");
  });
});
