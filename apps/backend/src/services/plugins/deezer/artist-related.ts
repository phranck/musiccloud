/**
 * Related artists of a Deezer artist. Artist Info shows them as the similar
 * artists of a profile.
 */

import { Service } from "@musiccloud/shared";
import { requireProviderCollection } from "../_shared/provider-response.js";
import { deezerArtistPath, deezerGet } from "./deezer-response.js";

/**
 * Deezer's `/artist/{id}/related` answer, of which only the artist names are read.
 *
 * @property data - The related artists in Deezer's order, empty when Deezer
 *   lists none for the artist.
 */
interface DeezerRelatedArtistsResponse {
  data?: { name: string }[];
}

/**
 * Reads the names of the artists Deezer lists as related to one artist.
 *
 * @param artistId - The Deezer artist id.
 * @param limit - How many artists to ask for.
 * @returns The names in Deezer's order, empty when Deezer has no such artist
 *   or lists no related artist.
 * @throws {UpstreamUnavailableError} when Deezer did not answer or answered
 *   without its artist list.
 */
export async function fetchDeezerRelatedArtistNames(artistId: number | string, limit: number): Promise<string[]> {
  const data = await deezerGet<DeezerRelatedArtistsResponse>(
    `${deezerArtistPath(artistId)}/related?limit=${limit}`,
    "related artists",
  );
  if (data === null) return [];
  return requireProviderCollection(data.data, Service.Deezer, "related artists").map((artist) => artist.name);
}
