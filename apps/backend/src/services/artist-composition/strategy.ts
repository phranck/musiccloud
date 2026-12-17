// Commercial profile fields have one source each. Keep this policy shared
// with attribution so a missing field never triggers a Spotify lookup.
import { ARTIST_PROFILE_FIELD_SOURCES as sources } from "@musiccloud/shared";
import type { ArtistSource, CanonicalArtist } from "./types.js";

/** Which sources supply each field of a `CanonicalArtist`, the preferred one first. */
export const ARTIST_MERGE_STRATEGY: Record<keyof CanonicalArtist, ArtistSource[]> = {
  name: [],
  imageUrl: [sources.imageUrl],
  genres: [sources.genres],
  followers: [sources.followers],
  bioSummary: [sources.bioSummary],
  bioUrl: [sources.bioSummary],
  similarArtists: [sources.similarArtists],
  topTracks: ["deezer"],
};
