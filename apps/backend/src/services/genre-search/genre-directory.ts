/** The fixed browse directory is independent of live recommendations and provider availability. */
import { type ApiGenreTile, ENDPOINTS } from "@musiccloud/shared";
import { getDatabasePool } from "../../db/pool.js";
import { genreDisplayName } from "../genre-artwork/genre-key.js";
import { isMbid } from "./release-cache.js";

export const ILLUSTRATION_PREFIX = "tile-";

export async function getGenreBrowseGrid(): Promise<ApiGenreTile[]> {
  const { rows } = await getDatabasePool().query<{ name: string; id: string; sha256: string | null }>(
    `SELECT d.name, d.mbid AS id, i.sha256 FROM genre_directory d
     LEFT JOIN genre_tile_images i ON i.genre_mbid = d.mbid`,
  );
  if (!rows.length) throw new Error("Genre directory has not been imported");
  return rows
    .map(({ name, id, sha256 }) => {
      if (!sha256) throw new Error("Genre directory is missing an illustration");
      return {
        name,
        displayName: genreDisplayName(name),
        // Keep immutable browser caches tied to the exact illustration, independent of the genre name.
        artworkUrl: `${ENDPOINTS.frontend.genreArtwork(ILLUSTRATION_PREFIX + id)}?v=${sha256}`,
      };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName, "en"));
}

export async function getGenreIllustration(id: string): Promise<Buffer | undefined> {
  if (!isMbid(id)) return undefined;
  const { rows } = await getDatabasePool().query<{ jpeg: Buffer }>(
    "SELECT jpeg FROM genre_tile_images WHERE genre_mbid = $1",
    [id],
  );
  return rows[0]?.jpeg;
}
