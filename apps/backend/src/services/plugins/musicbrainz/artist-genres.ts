/**
 * @file The genres MusicBrainz records for an artist. Artist Info shows them
 * on the artist's profile.
 *
 * The artist is read by its MusicBrainz id with one lookup. The request goes
 * through `mbFetch`, so it waits for the shared request gate.
 */

import { ResourceKind, Service } from "@musiccloud/shared";
import { serviceHttpError } from "../../../lib/resolve/service-errors.js";
import { mbFetch, parseMusicBrainzJson } from "./transport.js";

/** The status a lookup is reported with when its body is not JSON. */
const MALFORMED_BODY_STATUS = 502;

/**
 * The part of `/artist/{mbid}?inc=genres` this module reads.
 *
 * @property genres - The genres users voted for, each with its vote count.
 */
interface MbArtistGenresLookup {
  genres?: { name: string; count?: number }[];
}

/**
 * Reads the genres of a MusicBrainz artist.
 *
 * @param artistId - The artist's MusicBrainz id.
 * @returns The genre names, the most voted first, empty when MusicBrainz
 *   records none or knows no artist of that id.
 * @throws A `ResolveError` with a MusicBrainz code when the lookup failed, so
 *   a caller can tell an outage apart from an artist without genres.
 */
export async function fetchMusicBrainzArtistGenres(artistId: string): Promise<string[]> {
  const response = await mbFetch(`/artist/${encodeURIComponent(artistId)}?inc=genres&fmt=json`);
  if (response.status === 404) return [];
  if (!response.ok) throw serviceHttpError(Service.MusicBrainz, response.status, ResourceKind.Artist, artistId);

  const artist = await parseMusicBrainzJson<MbArtistGenresLookup>(response, `artist/${artistId}`);
  if (!artist) throw serviceHttpError(Service.MusicBrainz, MALFORMED_BODY_STATUS, ResourceKind.Artist, artistId);

  return [...(artist.genres ?? [])]
    .sort((left, right) => (right.count ?? 0) - (left.count ?? 0))
    .map((genre) => genre.name);
}
