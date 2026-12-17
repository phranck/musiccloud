import type { ArtistProfile } from "@musiccloud/shared";
import { describe, expect, it } from "vitest";
import type { ArtistPartial } from "../artist-composition/types.js";
import {
  type ArtistProfileSnapshot,
  composeArtistProfileSnapshot,
  fillUnansweredProfileFields,
} from "../artist-info.js";

describe("artist profile provenance", () => {
  it("records only providers that contribute selected usable profile fields", () => {
    const partials: ArtistPartial[] = [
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
      genres: ["house"],
      followers: 420,
      bioSummary: "A useful biography",
      bioUrl: "https://en.wikipedia.org/wiki/Artist_One",
    });
    expect(snapshot?.providers).toEqual(["deezer", "musicbrainz", "wikipedia"]);
  });

  it("credits only MusicBrainz for a profile with genres alone", () => {
    expect(
      composeArtistProfileSnapshot([{ __source: "musicbrainz", genres: ["house"] }], "Artist One")?.providers,
    ).toEqual(["musicbrainz"]);
  });

  it("omits available providers that do not win any profile field", () => {
    const partials: ArtistPartial[] = [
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

describe("unanswered profile fields", () => {
  it("names the empty fields a failed source supplies", () => {
    const partials: Array<ArtistPartial | null> = [null, { __source: "deezer", followers: 420 }, null, null];

    expect(
      composeArtistProfileSnapshot(partials, "Artist One", ["musicbrainz", "wikipedia"])?.unansweredFields,
    ).toEqual(["genres", "bioSummary"]);
  });

  it("names no field a source filled or whose sources all answered", () => {
    const partials: Array<ArtistPartial | null> = [
      null,
      { __source: "deezer", imageUrl: "https://deezer.test/image.jpg" },
      { __source: "musicbrainz", genres: ["house"] },
      null,
    ];

    expect(composeArtistProfileSnapshot(partials, "Artist One", [])?.unansweredFields).toEqual([]);
  });

  /** A profile as an earlier fetch stored it, every field filled. */
  const STORED_PROFILE: ArtistProfile = {
    imageUrl: "https://stored.test/image.jpg",
    genres: ["stored genre"],
    popularity: null,
    followers: 100,
    bioSummary: "The stored biography",
    bioUrl: "https://en.wikipedia.org/wiki/Stored",
    scrobbles: null,
    similarArtists: ["Stored Neighbor"],
  };

  /** A fetch in which Deezer and Wikipedia answered, MusicBrainz failed. */
  const FETCHED: ArtistProfileSnapshot = {
    profile: {
      imageUrl: "https://deezer.test/image.jpg",
      genres: [],
      popularity: null,
      followers: 420,
      bioSummary: null,
      bioUrl: null,
      scrobbles: null,
      similarArtists: [],
    },
    providers: ["deezer"],
    unansweredFields: ["genres"],
  };

  it("fills an unanswered field from the stored profile and keeps every answered one as fetched", () => {
    const filled = fillUnansweredProfileFields(FETCHED, {
      profile: STORED_PROFILE,
      providers: ["deezer", "musicbrainz", "wikipedia"],
    });

    expect(filled.profile).toEqual({ ...FETCHED.profile, genres: ["stored genre"] });
    expect(filled.providers).toEqual(["deezer", "musicbrainz"]);
    expect(filled.unansweredFields).toEqual(["genres"]);
  });

  it("cannot restore genres from mixed Spotify profiles or rows without provenance", () => {
    expect(
      fillUnansweredProfileFields(FETCHED, { profile: STORED_PROFILE, providers: ["deezer", "spotify", "wikipedia"] }),
    ).toBe(FETCHED);
    expect(fillUnansweredProfileFields(FETCHED, { profile: STORED_PROFILE, providers: [] })).toBe(FETCHED);
  });

  it("takes the article address from the profile the biography comes from", () => {
    const filled = fillUnansweredProfileFields(
      { ...FETCHED, unansweredFields: ["bioSummary"] },
      { profile: STORED_PROFILE, providers: ["deezer", "musicbrainz", "wikipedia"] },
    );

    expect(filled.profile.bioSummary).toBe("The stored biography");
    expect(filled.profile.bioUrl).toBe("https://en.wikipedia.org/wiki/Stored");
  });

  it("returns the fetched snapshot when the stored profile has nothing for the unanswered fields", () => {
    const stored = { profile: { ...STORED_PROFILE, genres: [] }, providers: ["deezer" as const, "wikipedia" as const] };

    expect(fillUnansweredProfileFields(FETCHED, stored)).toBe(FETCHED);
    expect(fillUnansweredProfileFields(FETCHED, null)).toBe(FETCHED);
  });
});
