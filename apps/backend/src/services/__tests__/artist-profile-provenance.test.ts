import { describe, expect, it } from "vitest";
import type { ArtistPartial } from "../artist-composition/types.js";
import { composeArtistProfileSnapshot } from "../artist-info.js";

describe("artist profile provenance", () => {
  it("records only providers that contribute selected usable profile fields", () => {
    const partials: ArtistPartial[] = [
      {
        __source: "spotify",
        imageUrl: "https://spotify.test/image.jpg",
        genres: ["electronic"],
      },
      {
        __source: "deezer",
        imageUrl: "https://deezer.test/image.jpg",
        followers: 420,
      },
      {
        __source: "musicbrainz",
        genres: ["house"],
      },
      {
        __source: "wikipedia",
        bioSummary: "A useful biography",
        bioUrl: "https://en.wikipedia.org/wiki/Artist_One",
      },
    ];

    const snapshot = composeArtistProfileSnapshot(partials, "Artist One");

    expect(snapshot?.profile).toMatchObject({
      imageUrl: "https://deezer.test/image.jpg",
      genres: ["electronic"],
      followers: 420,
      bioSummary: "A useful biography",
      bioUrl: "https://en.wikipedia.org/wiki/Artist_One",
    });
    expect(snapshot?.providers).toEqual(["spotify", "deezer", "wikipedia"]);
  });

  it("names MusicBrainz when Spotify has no genres", () => {
    const partials: ArtistPartial[] = [
      { __source: "spotify", imageUrl: "https://spotify.test/image.jpg", genres: [] },
      { __source: "musicbrainz", genres: ["house"] },
    ];

    expect(composeArtistProfileSnapshot(partials, "Artist One")?.providers).toEqual(["spotify", "musicbrainz"]);
  });

  it("omits available providers that do not win any profile field", () => {
    const partials: ArtistPartial[] = [
      {
        __source: "spotify",
        imageUrl: "https://spotify.test/image.jpg",
      },
      {
        __source: "deezer",
        imageUrl: "https://deezer.test/image.jpg",
      },
      {
        __source: "musicbrainz",
        genres: [],
      },
    ];

    expect(composeArtistProfileSnapshot(partials, "Artist Two")?.providers).toEqual(["deezer"]);
  });

  it("leaves the listener and play counts empty, which no source supplies", () => {
    const partials: ArtistPartial[] = [{ __source: "deezer", followers: 420 }];

    expect(composeArtistProfileSnapshot(partials, "Artist One")?.profile).toMatchObject({
      popularity: null,
      scrobbles: null,
    });
  });

  it("returns null when partials contain no usable stored profile field", () => {
    const partials: ArtistPartial[] = [
      {
        __source: "deezer",
        topTracks: [],
      },
    ];

    expect(composeArtistProfileSnapshot(partials, "Empty Artist")).toBeNull();
  });

  it("returns null when no provider produced a partial", () => {
    expect(composeArtistProfileSnapshot([null, null, null], "Artist Three")).toBeNull();
  });
});
