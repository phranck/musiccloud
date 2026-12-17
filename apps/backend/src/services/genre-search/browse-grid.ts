/** Commercial browse tiles reuse the provider's category pictures as color seeds. */
import type { ApiGenreTile } from "@musiccloud/shared";
import { createSingleFlight } from "../../lib/concurrency.js";
import { log } from "../../lib/infra/logger.js";
import { genreArtworkTileUrl, genreDisplayName } from "../genre-artwork/genre-key.js";
import { getStoredArtworkSummaries, type StoredArtworkSummary } from "../genre-artwork/index.js";
import { categories, cover, DIRECTORY_TTL_MS, genreRecordings, resetCategories } from "./deezer-api.js";

const build = createSingleFlight<string, ApiGenreTile[]>();
const covers = new Map<string, string>();
let grid: { tiles: ApiGenreTile[]; expires: number } | undefined;
export function resetBrowseCache() {
  grid = undefined;
  covers.clear();
  resetCategories();
}
export function getCachedGenreCoverUrl(key: string) {
  return covers.get(key) ?? null;
}
export async function getGenreCoverUrl(key: string) {
  try {
    const item = (await categories()).get(key);
    return (
      item?.picture_big || item?.picture_medium || (await genreRecordings(key, 5)).map(cover).find(Boolean) || null
    );
  } catch (error) {
    log.deviation(
      {
        component: "GenreSearch",
        errorCode: "MC-API-0004",
        operation: "genre_cover_lookup",
        outcome: "default_accent_fallback",
      },
      error,
    );
    return null;
  }
}
export async function getGenreBrowseGrid(): Promise<ApiGenreTile[]> {
  if (grid && grid.expires > Date.now()) return grid.tiles;
  return build("grid", async () => {
    const catalog = await categories();
    const names = [...catalog.keys()];
    let stored = new Map<string, StoredArtworkSummary>();
    try {
      stored = await getStoredArtworkSummaries(names);
    } catch (error) {
      log.deviation(
        {
          component: "GenreSearch",
          errorCode: "MC-DB-0004",
          operation: "browse_stored_artwork_lookup",
          outcome: "tiles_without_accents",
        },
        error,
      );
    }
    covers.clear();
    const tiles = names
      .map((name) => {
        const item = catalog.get(name);
        const url = item?.picture_big || item?.picture_medium;
        if (url) covers.set(name, url);
        return {
          name,
          displayName: genreDisplayName(name),
          artworkUrl: genreArtworkTileUrl(name),
          accentColor: stored.get(name)?.accentColor,
        };
      })
      .sort((a, b) => a.displayName.localeCompare(b.displayName, "en"));
    grid = { tiles, expires: Date.now() + DIRECTORY_TTL_MS };
    return tiles;
  });
}
