import { type ArtistProfile, type ArtistProfileProvider, artistProfileProviders } from "@musiccloud/shared";
import { isSpotifyArtworkUrl } from "./artwork.js";

/**
 * Historical profiles may combine Spotify images or genres with other
 * providers' fields. A provider list was stored for the whole profile, so
 * stripping a credit cannot establish the remaining fields' provenance.
 * Only reuse profiles consistent with today's single source per field.
 * Reject uncredited rows, retired providers and legacy Last.fm counters
 * both on direct reads and when filling gaps after an upstream failure.
 */
export function canReuseArtistProfile(profile: ArtistProfile, providers: readonly ArtistProfileProvider[]): boolean {
  if (profile.popularity != null || profile.scrobbles != null) return false;
  if (profile.imageUrl && isSpotifyArtworkUrl(profile.imageUrl)) return false;
  const expected = artistProfileProviders(profile);
  return (
    expected.length > 0 &&
    providers.length === expected.length &&
    expected.every((source) => providers.includes(source))
  );
}
