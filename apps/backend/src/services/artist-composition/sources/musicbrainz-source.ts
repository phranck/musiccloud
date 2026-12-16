/**
 * MusicBrainz composition source. Contributes the artist's genres.
 *
 * The artist is read by the MusicBrainz id the Deezer artist's Wikidata item
 * records, so the genres belong to the artist Deezer shows and not to another
 * artist of the same name.
 */

import { fetchMusicBrainzArtistGenres } from "../../plugins/musicbrainz/artist-genres.js";
import { fetchWikidataMusicBrainzId } from "../../plugins/wikidata/artist-item.js";
import type { ArtistPartial } from "../types.js";

/**
 * Reads the MusicBrainz genres of the artist a Wikidata item describes.
 *
 * @param wikidataItemId - The artist's Wikidata item id, or `null` when
 *   Wikidata does not know the artist.
 * @returns The partial with the artist's genres, the most voted first, or
 *   `null` when there is no item or it records no MusicBrainz id.
 * @throws {UpstreamUnavailableError} when Wikidata did not answer.
 * @throws A `ResolveError` with a MusicBrainz code when the lookup failed.
 */
export async function fetchMusicBrainzArtistPartial(wikidataItemId: string | null): Promise<ArtistPartial | null> {
  if (wikidataItemId === null) return null;

  const musicBrainzId = await fetchWikidataMusicBrainzId(wikidataItemId);
  if (musicBrainzId === null) return null;
  return { __source: "musicbrainz", genres: await fetchMusicBrainzArtistGenres(musicBrainzId) };
}
