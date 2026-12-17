// Generic composition layer for artist data aggregated from multiple sources.
// Each source returns a Partial<CanonicalArtist> tagged with __source; the
// merge function applies a declarative per-field strategy to pick a value.
//
// Why a separate canonical shape (instead of @musiccloud/shared ArtistProfile):
// the composition layer must be source-agnostic and also holds the top tracks,
// which the public API serves as their own section. A trivial mapper
// translates CanonicalArtist -> ArtistProfile at the edge.

import type { ArtistTopTrack, CommercialArtistProfileProvider } from "@musiccloud/shared";

/** A source an artist partial can come from. */
export type ArtistSource = CommercialArtistProfileProvider;

/**
 * Everything the composition knows about one artist, each field taken from the
 * source `ARTIST_MERGE_STRATEGY` prefers for it.
 *
 * @property name - The artist name the caller asked for.
 * @property imageUrl - The artist picture, or `null` when no source has one.
 * @property genres - Genre names, empty when no source has any.
 * @property followers - How many users follow the artist at the source, or `null`.
 * @property bioSummary - A short biography as plain text, or `null`.
 * @property bioUrl - The address of the article `bioSummary` comes from, or `null`.
 * @property similarArtists - Names of related artists, empty when no source lists any.
 * @property topTracks - The artist's most played tracks, empty when no source has any.
 */
export interface CanonicalArtist {
  name: string;
  imageUrl: string | null;
  genres: string[];
  followers: number | null;
  bioSummary: string | null;
  bioUrl: string | null;
  similarArtists: string[];
  topTracks: ArtistTopTrack[];
}

/** What one source contributes to a {@link CanonicalArtist}, tagged with the source it came from. */
export type ArtistPartial = Partial<CanonicalArtist> & {
  __source: ArtistSource;
};
