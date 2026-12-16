/**
 * Wikipedia composition source. Contributes the biography: the opening
 * paragraph of the artist's English Wikipedia article, with the article's
 * address as its source.
 *
 * The article is the one the Deezer artist's Wikidata item names, so the
 * biography belongs to the artist Deezer shows and not to whatever article
 * has the same name.
 */

import { fetchWikidataEnglishArticle } from "../../plugins/wikidata/artist-item.js";
import { fetchWikipediaIntro } from "../../plugins/wikipedia/article-intro.js";
import type { ArtistPartial } from "../types.js";

/**
 * Reads the Wikipedia biography of the artist a Wikidata item describes.
 *
 * @param wikidataItemId - The artist's Wikidata item id, or `null` when
 *   Wikidata does not know the artist.
 * @returns The partial with the biography and its article address, or `null`
 *   when there is no item, no English article or no introduction.
 * @throws {UpstreamUnavailableError} when Wikidata or Wikipedia did not answer.
 */
export async function fetchWikipediaArtistPartial(wikidataItemId: string | null): Promise<ArtistPartial | null> {
  if (wikidataItemId === null) return null;

  const article = await fetchWikidataEnglishArticle(wikidataItemId);
  if (article === null) return null;

  const intro = await fetchWikipediaIntro(article.title);
  if (intro === null) return null;
  return { __source: "wikipedia", bioSummary: intro, bioUrl: article.url };
}
