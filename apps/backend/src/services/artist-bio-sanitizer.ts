/**
 * @file Hides the Last.fm disambiguation text a stored artist profile can hold.
 *
 * Last.fm answered a name several artists share with a page that begins
 * "There are at least N artists with this name" and lists them. A profile
 * stored from that answer describes nobody in particular, so its biography,
 * play count and similar artists are not shown. New profiles take their
 * biography from Wikipedia and never hold that text.
 */

import type { ArtistProfile } from "@musiccloud/shared";

/** The opening of a Last.fm biography that lists several artists of one name. */
const AMBIGUOUS_LASTFM_BIO_PATTERN = /^There (?:are|is) at least \d+ artists? with this name\b/i;

/**
 * Whether a biography is a Last.fm disambiguation text.
 *
 * @param summary - The stored biography, or nothing.
 * @returns `true` when it opens the way a Last.fm disambiguation page does.
 */
function hasAmbiguousLastFmBio(summary: string | null | undefined): boolean {
  return AMBIGUOUS_LASTFM_BIO_PATTERN.test(summary?.trim() ?? "");
}

/**
 * Removes what a Last.fm disambiguation page put into a stored profile.
 *
 * @param profile - A profile read from the artist cache, or `null`.
 * @returns The profile unchanged, or without biography, play count and
 *   similar artists when its biography is a disambiguation text.
 * @deprecated Remove after 2027-06-02 together with its calls in
 *   `routes/artist-info.ts`. Last.fm closed its API on 2026-12-01, so by then
 *   every profile stored from it is older than the profile TTL of 183 days
 *   and is composed again without Last.fm when it is requested.
 */
export function sanitizeArtistProfile(profile: ArtistProfile | null): ArtistProfile | null {
  if (!profile || !hasAmbiguousLastFmBio(profile.bioSummary)) return profile;
  return {
    ...profile,
    bioSummary: null,
    scrobbles: null,
    similarArtists: [],
  };
}
