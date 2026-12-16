// Per-field source preference order. Reading top to bottom: image first try
// Deezer, then Spotify; genres first Spotify, then MusicBrainz; etc.
// No source is a hard dependency: a field whose sources have nothing stays empty.
//
// To add a new source: extend ArtistSource in types.ts, add the source name
// to the relevant arrays here. No merge.ts change needed.

import type { ArtistSource, CanonicalArtist } from "./types.js";

/** Which sources supply each field of a `CanonicalArtist`, the preferred one first. */
export const ARTIST_MERGE_STRATEGY: Record<keyof CanonicalArtist, ArtistSource[]> = {
  name: [],
  imageUrl: ["deezer", "spotify"],
  genres: ["spotify", "musicbrainz"],
  followers: ["deezer"],
  bioSummary: ["wikipedia"],
  bioUrl: ["wikipedia"],
  similarArtists: ["deezer"],
  topTracks: ["deezer"],
};
