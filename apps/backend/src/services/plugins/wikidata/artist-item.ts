/**
 * @file The Wikidata item of a Deezer artist, and the two links Artist Info
 * reads from it: the artist's English Wikipedia article and its MusicBrainz
 * id. The biography and the genres are found through these links, so both
 * belong to the artist Deezer shows and not to another artist of the same
 * name.
 *
 * Every request goes to Wikidata's action API with the contact `User-Agent`.
 */

import { contactUserAgent } from "../../../lib/infra/contact-user-agent.js";
import { fetchWithTimeout } from "../../../lib/infra/fetch.js";
import { UpstreamUnavailableError } from "../../../lib/infra/upstream-unavailable.js";

/** The Wikidata action API. */
const WIKIDATA_API = "https://www.wikidata.org/w/api.php";

/** The source name a failed Wikidata request is reported under. */
const WIKIDATA_SOURCE = "wikidata";

/**
 * How long one request may take before it counts as failed. A cold artist
 * column waits for these requests, so they give up early. The profile is then
 * stored as incomplete and fetched again later.
 */
const TIMEOUT_MS = 3000;

/** The Wikidata property that records an item's Deezer artist id. */
const DEEZER_ARTIST_ID_PROPERTY = "P2722";

/** The Wikidata property that records an item's MusicBrainz artist id. */
const MUSICBRAINZ_ARTIST_ID_PROPERTY = "P434";

/** The Wikidata site key of the English Wikipedia, the only edition read. */
const ENGLISH_WIKIPEDIA_SITE = "enwiki";

/**
 * How the address of an English Wikipedia article begins. The address is shown
 * as a link, so an article is only accepted with an address of this form.
 */
const ENGLISH_WIKIPEDIA_ARTICLE_PREFIX = "https://en.wikipedia.org/wiki/";

/** The error code Wikidata answers with for an item id that does not exist. */
const NO_SUCH_ENTITY_CODE = "no-such-entity";

/**
 * What every action API answer can contain instead of its result.
 *
 * @property error - Present when Wikidata refused the request, with its code.
 */
interface WikidataErrorAnswer {
  error?: { code?: string };
}

/**
 * The part of a `list=search` answer this module reads.
 *
 * @property query - The hits in `search`, empty when nothing matched. A hit's
 *   `title` is the item id, such as `Q44190`.
 */
interface WikidataSearchAnswer extends WikidataErrorAnswer {
  query?: { search?: { title?: string }[] };
}

/**
 * The part of a `wbgetentities` answer this module reads.
 *
 * @property entities - The requested items by id. An item's `sitelinks` is an
 *   object keyed by site, or an empty array when the item has no article on
 *   the requested site.
 */
interface WikidataEntitiesAnswer extends WikidataErrorAnswer {
  entities?: Record<string, { sitelinks?: Partial<Record<string, { title?: string; url?: string }>> | [] }>;
}

/**
 * The part of a `wbgetclaims` answer this module reads.
 *
 * @property claims - The item's statements by property. A statement's value
 *   is in `mainsnak.datavalue.value`, absent for a statement without a value.
 */
interface WikidataClaimsAnswer extends WikidataErrorAnswer {
  claims?: Partial<Record<string, { mainsnak?: { datavalue?: { value?: unknown } } }[]>>;
}

/**
 * An article of the English Wikipedia.
 *
 * @property title - The article title, which Wikipedia's API looks the article up by.
 * @property url - The address of the article.
 */
export interface WikipediaArticleLink {
  title: string;
  url: string;
}

/**
 * Sends one request to the Wikidata action API and parses the JSON answer.
 *
 * @param params - The query parameters; `format=json` is added.
 * @returns The parsed body, which may contain Wikidata's `error` instead of a result.
 * @throws {UpstreamUnavailableError} for an error status or a body that is not JSON.
 */
async function wikidataGet<Answer>(params: Record<string, string>): Promise<Answer> {
  const query = new URLSearchParams({ ...params, format: "json" });
  const response = await fetchWithTimeout(
    `${WIKIDATA_API}?${query}`,
    { headers: { "User-Agent": contactUserAgent(), Accept: "application/json" } },
    TIMEOUT_MS,
  );
  if (!response.ok) {
    throw new UpstreamUnavailableError(WIKIDATA_SOURCE, `${params.action} answered HTTP ${response.status}`);
  }

  try {
    return (await response.json()) as Answer;
  } catch (error) {
    throw new UpstreamUnavailableError(
      WIKIDATA_SOURCE,
      `${params.action} answered with a body that is not JSON`,
      error,
    );
  }
}

/**
 * Tells an item Wikidata does not have apart from a refused request.
 *
 * @param answer - The answer of a request for one item.
 * @param action - The API action, for the error message.
 * @returns `true` when the item does not exist, `false` when the answer holds a result.
 * @throws {UpstreamUnavailableError} when Wikidata refused the request for another reason.
 */
function isUnknownItem(answer: WikidataErrorAnswer, action: string): boolean {
  if (!answer.error) return false;
  if (answer.error.code === NO_SUCH_ENTITY_CODE) return true;
  throw new UpstreamUnavailableError(WIKIDATA_SOURCE, `${action} answered error ${answer.error.code ?? "?"}`);
}

/**
 * Finds the Wikidata item that records a Deezer artist id.
 *
 * @param deezerArtistId - Deezer's artist id, a positive integer.
 * @returns The item id, such as `Q44190`, or `null` when no item records the
 *   Deezer artist id.
 * @throws {UpstreamUnavailableError} when Wikidata did not answer or refused,
 *   so a caller can tell an outage apart from an artist Wikidata does not know.
 */
export async function findWikidataArtistItem(deezerArtistId: number): Promise<string | null> {
  // The id becomes part of the search text, so only a plain integer goes in.
  if (!Number.isSafeInteger(deezerArtistId)) return null;

  const answer = await wikidataGet<WikidataSearchAnswer>({
    action: "query",
    list: "search",
    srsearch: `haswbstatement:${DEEZER_ARTIST_ID_PROPERTY}=${deezerArtistId}`,
    srlimit: "1",
    srprop: "",
  });
  const hits = answer.query?.search;
  if (answer.error || !Array.isArray(hits)) {
    throw new UpstreamUnavailableError(WIKIDATA_SOURCE, `search answered error ${answer.error?.code ?? "?"}`);
  }
  return hits[0]?.title ?? null;
}

/**
 * Asks Wikidata which English Wikipedia article belongs to an item.
 *
 * @param itemId - The item id, such as `Q44190`.
 * @returns The article's title and address, or `null` when the item does not
 *   exist, has no English article, or names an address that does not begin
 *   with `ENGLISH_WIKIPEDIA_ARTICLE_PREFIX`.
 * @throws {UpstreamUnavailableError} when Wikidata did not answer or refused.
 */
export async function fetchWikidataEnglishArticle(itemId: string): Promise<WikipediaArticleLink | null> {
  const action = "wbgetentities";
  const answer = await wikidataGet<WikidataEntitiesAnswer>({
    action,
    ids: itemId,
    props: "sitelinks/urls",
    sitefilter: ENGLISH_WIKIPEDIA_SITE,
  });
  if (isUnknownItem(answer, action)) return null;

  // One item was asked for, so the answer holds one entity. It is read by
  // position, whatever id Wikidata files it under.
  const sitelinks = Object.values(answer.entities ?? {})[0]?.sitelinks;
  const article = Array.isArray(sitelinks) ? undefined : sitelinks?.[ENGLISH_WIKIPEDIA_SITE];
  if (!article?.title || !article.url?.startsWith(ENGLISH_WIKIPEDIA_ARTICLE_PREFIX)) return null;
  return { title: article.title, url: article.url };
}

/**
 * Asks Wikidata for the MusicBrainz artist id an item records.
 *
 * @param itemId - The item id, such as `Q44190`.
 * @returns The MusicBrainz id, the first when the item records several, or
 *   `null` when the item does not exist or records none.
 * @throws {UpstreamUnavailableError} when Wikidata did not answer or refused.
 */
export async function fetchWikidataMusicBrainzId(itemId: string): Promise<string | null> {
  const action = "wbgetclaims";
  const answer = await wikidataGet<WikidataClaimsAnswer>({
    action,
    entity: itemId,
    property: MUSICBRAINZ_ARTIST_ID_PROPERTY,
    props: "",
  });
  if (isUnknownItem(answer, action)) return null;

  const value = answer.claims?.[MUSICBRAINZ_ARTIST_ID_PROPERTY]?.[0]?.mainsnak?.datavalue?.value;
  return typeof value === "string" && value.length > 0 ? value : null;
}
