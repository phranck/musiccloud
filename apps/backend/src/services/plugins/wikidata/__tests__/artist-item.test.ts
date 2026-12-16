import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchWithTimeoutMock = vi.fn();

vi.mock("../../../../lib/infra/fetch.js", () => ({
  fetchWithTimeout: (url: string, init?: RequestInit, timeoutMs?: number) => fetchWithTimeoutMock(url, init, timeoutMs),
}));

import { UpstreamUnavailableError } from "../../../../lib/infra/upstream-unavailable";
import { fetchWikidataEnglishArticle, fetchWikidataMusicBrainzId, findWikidataArtistItem } from "../artist-item";

const DEEZER_ARTIST_ID = 399;
const ITEM_ID = "Q44190";
const ARTICLE_URL = "https://en.wikipedia.org/wiki/Radiohead";
const ARTIST_MBID = "a74b1b7f-71a5-4011-9441-d0b5e4122711";

const NO_SUCH_ENTITY = { error: { code: "no-such-entity", info: "Could not find an entity" } };
const RATE_LIMITED = { error: { code: "ratelimited", info: "Too many requests" } };

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
    headers: new Headers(),
  } as unknown as Response;
}

/** The query parameters of the request the module sent. */
function sentParams(): URLSearchParams {
  return new URL(String(fetchWithTimeoutMock.mock.calls[0]?.[0])).searchParams;
}

beforeEach(() => {
  fetchWithTimeoutMock.mockReset();
});

describe("findWikidataArtistItem", () => {
  it("returns the item that records the Deezer artist id", async () => {
    fetchWithTimeoutMock.mockResolvedValue(
      jsonResponse({ batchcomplete: "", query: { search: [{ ns: 0, title: ITEM_ID, pageid: 46333 }] } }),
    );

    const itemId = await findWikidataArtistItem(DEEZER_ARTIST_ID);
    const [url, init] = fetchWithTimeoutMock.mock.calls[0] ?? [];

    expect(String(url)).toMatch(/^https:\/\/www\.wikidata\.org\/w\/api\.php\?/);
    expect(sentParams().get("list")).toBe("search");
    expect(sentParams().get("srsearch")).toBe(`haswbstatement:P2722=${DEEZER_ARTIST_ID}`);
    expect((init as RequestInit).headers).toMatchObject({ "User-Agent": expect.stringContaining("musiccloud/") });
    expect(itemId).toBe(ITEM_ID);
  });

  it("returns null when no item records the Deezer artist id", async () => {
    fetchWithTimeoutMock.mockResolvedValue(jsonResponse({ batchcomplete: "", query: { search: [] } }));

    expect(await findWikidataArtistItem(DEEZER_ARTIST_ID)).toBeNull();
  });

  it("returns null without a request for an id that is not an integer", async () => {
    expect(await findWikidataArtistItem(Number.NaN)).toBeNull();
    expect(fetchWithTimeoutMock).not.toHaveBeenCalled();
  });

  it("rejects when Wikidata refuses the search", async () => {
    fetchWithTimeoutMock.mockResolvedValue(jsonResponse(RATE_LIMITED));

    await expect(findWikidataArtistItem(DEEZER_ARTIST_ID)).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });

  it("rejects when Wikidata answers an error status", async () => {
    fetchWithTimeoutMock.mockResolvedValue(jsonResponse({}, 429));

    await expect(findWikidataArtistItem(DEEZER_ARTIST_ID)).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });

  it("rejects when the answer is not JSON", async () => {
    fetchWithTimeoutMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.reject(new SyntaxError("Unexpected token <")),
      headers: new Headers(),
    } as unknown as Response);

    await expect(findWikidataArtistItem(DEEZER_ARTIST_ID)).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });
});

describe("fetchWikidataEnglishArticle", () => {
  it("returns the title and address of the English article", async () => {
    fetchWithTimeoutMock.mockResolvedValue(
      jsonResponse({
        entities: {
          [ITEM_ID]: { id: ITEM_ID, sitelinks: { enwiki: { site: "enwiki", title: "Radiohead", url: ARTICLE_URL } } },
        },
        success: 1,
      }),
    );

    const article = await fetchWikidataEnglishArticle(ITEM_ID);

    expect(sentParams().get("ids")).toBe(ITEM_ID);
    expect(sentParams().get("sitefilter")).toBe("enwiki");
    expect(article).toEqual({ title: "Radiohead", url: ARTICLE_URL });
  });

  it("returns null when the article address is not one of the English Wikipedia", async () => {
    fetchWithTimeoutMock.mockResolvedValue(
      jsonResponse({
        entities: {
          [ITEM_ID]: {
            id: ITEM_ID,
            sitelinks: { enwiki: { site: "enwiki", title: "Radiohead", url: "javascript:alert(1)" } },
          },
        },
        success: 1,
      }),
    );

    expect(await fetchWikidataEnglishArticle(ITEM_ID)).toBeNull();
  });

  it("returns null when the item has no English article", async () => {
    fetchWithTimeoutMock.mockResolvedValue(
      jsonResponse({ entities: { [ITEM_ID]: { id: ITEM_ID, sitelinks: [] } }, success: 1 }),
    );

    expect(await fetchWikidataEnglishArticle(ITEM_ID)).toBeNull();
  });

  it("returns null when Wikidata has no such item", async () => {
    fetchWithTimeoutMock.mockResolvedValue(jsonResponse(NO_SUCH_ENTITY));

    expect(await fetchWikidataEnglishArticle("Q999999999999")).toBeNull();
  });

  it("rejects when Wikidata answers another error", async () => {
    fetchWithTimeoutMock.mockResolvedValue(jsonResponse(RATE_LIMITED));

    await expect(fetchWikidataEnglishArticle(ITEM_ID)).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });
});

describe("fetchWikidataMusicBrainzId", () => {
  it("returns the MusicBrainz artist id the item records", async () => {
    fetchWithTimeoutMock.mockResolvedValue(
      jsonResponse({
        claims: {
          P434: [
            {
              mainsnak: { snaktype: "value", property: "P434", datavalue: { value: ARTIST_MBID, type: "string" } },
              type: "statement",
              rank: "normal",
            },
          ],
        },
      }),
    );

    const musicBrainzId = await fetchWikidataMusicBrainzId(ITEM_ID);

    expect(sentParams().get("entity")).toBe(ITEM_ID);
    expect(sentParams().get("property")).toBe("P434");
    expect(musicBrainzId).toBe(ARTIST_MBID);
  });

  it("returns null when the item records no MusicBrainz id", async () => {
    fetchWithTimeoutMock.mockResolvedValue(jsonResponse({ claims: {} }));

    expect(await fetchWikidataMusicBrainzId(ITEM_ID)).toBeNull();
  });

  it("returns null when Wikidata has no such item", async () => {
    fetchWithTimeoutMock.mockResolvedValue(jsonResponse(NO_SUCH_ENTITY));

    expect(await fetchWikidataMusicBrainzId("Q999999999999")).toBeNull();
  });

  it("rejects when Wikidata answers another error", async () => {
    fetchWithTimeoutMock.mockResolvedValue(jsonResponse(RATE_LIMITED));

    await expect(fetchWikidataMusicBrainzId(ITEM_ID)).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });
});
