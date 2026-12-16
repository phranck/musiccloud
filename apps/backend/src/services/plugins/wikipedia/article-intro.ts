/**
 * @file The opening paragraph of an English Wikipedia article. Artist Info
 * shows it as an artist's biography.
 *
 * The request is sent with the contact `User-Agent`. Wikipedia's text is
 * licensed CC BY-SA, so every caller shows the article address beside the
 * text.
 */

import { contactUserAgent } from "../../../lib/infra/contact-user-agent.js";
import { fetchWithTimeout } from "../../../lib/infra/fetch.js";
import { UpstreamUnavailableError } from "../../../lib/infra/upstream-unavailable.js";

/** The action API of the English Wikipedia. */
const WIKIPEDIA_API = "https://en.wikipedia.org/w/api.php";

/** The source name a failed Wikipedia request is reported under. */
const WIKIPEDIA_SOURCE = "wikipedia";

/** How long the request may take before it counts as failed. */
const TIMEOUT_MS = 5000;

/**
 * The part of a Wikipedia `prop=extracts` answer this module reads.
 *
 * @property query - The pages asked for. A page that does not exist is marked
 *   `missing` and has no `extract`.
 */
interface WikipediaExtractResponse {
  query?: { pages?: { missing?: boolean; extract?: string }[] };
}

/** A pair of brackets with nothing but spaces between them. */
const EMPTY_BRACKETS_PATTERN = /\(\s*\)/g;

/** The spaces after an opening bracket. */
const SPACE_AFTER_OPENING_BRACKET_PATTERN = /\(\s+/g;

/** A run of two or more spaces. */
const REPEATED_SPACES_PATTERN = /\s{2,}/g;

/**
 * Closes the gaps Wikipedia's plain-text extract leaves where it drops a
 * pronunciation: `Mogwai () are` and `Portishead ( PORT-iss-HED) are`.
 *
 * @param paragraph - One paragraph of an extract.
 * @returns The paragraph without empty brackets, without spaces after an
 *   opening bracket and without repeated spaces.
 */
function closeExtractGaps(paragraph: string): string {
  return paragraph
    .replace(EMPTY_BRACKETS_PATTERN, "")
    .replace(SPACE_AFTER_OPENING_BRACKET_PATTERN, "(")
    .replace(REPEATED_SPACES_PATTERN, " ")
    .trim();
}

/**
 * Reads the first paragraph of an English Wikipedia article as plain text.
 *
 * @param title - The article title, such as `Yin Yin (band)`.
 * @returns The paragraph, or `null` when the article does not exist or has no
 *   introduction.
 * @throws {UpstreamUnavailableError} when Wikipedia did not answer, so a caller
 *   can tell an outage apart from an article without an introduction.
 */
export async function fetchWikipediaIntro(title: string): Promise<string | null> {
  const query = new URLSearchParams({
    action: "query",
    prop: "extracts",
    exintro: "1",
    explaintext: "1",
    redirects: "1",
    formatversion: "2",
    titles: title,
    format: "json",
  });
  const response = await fetchWithTimeout(
    `${WIKIPEDIA_API}?${query}`,
    { headers: { "User-Agent": contactUserAgent(), Accept: "application/json" } },
    TIMEOUT_MS,
  );
  if (!response.ok) throw new UpstreamUnavailableError(WIKIPEDIA_SOURCE, `extract answered HTTP ${response.status}`);

  let data: WikipediaExtractResponse;
  try {
    data = (await response.json()) as WikipediaExtractResponse;
  } catch (error) {
    throw new UpstreamUnavailableError(WIKIPEDIA_SOURCE, "extract answered with a body that is not JSON", error);
  }

  const firstParagraph = (data.query?.pages?.[0]?.extract ?? "")
    .split("\n")
    .map(closeExtractGaps)
    .find((paragraph) => paragraph.length > 0);
  return firstParagraph ?? null;
}
