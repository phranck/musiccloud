import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchWithTimeoutMock = vi.fn();

vi.mock("../../../../lib/infra/fetch.js", () => ({
  fetchWithTimeout: (url: string, init?: RequestInit, timeoutMs?: number) => fetchWithTimeoutMock(url, init, timeoutMs),
}));

import { UpstreamUnavailableError } from "../../../../lib/infra/upstream-unavailable";
import { fetchWikipediaIntro } from "../article-intro";

const ARTICLE_TITLE = "Yin Yin (band)";

const FIRST_PARAGRAPH = "Yin Yin, stylized as YĪN YĪN, is a Dutch band formed in Maastricht.";

const WIKIPEDIA_EXTRACT = {
  batchcomplete: true,
  query: {
    pages: [{ pageid: 1, title: ARTICLE_TITLE, extract: `\n${FIRST_PARAGRAPH}\nA second paragraph follows.` }],
  },
};

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
    headers: new Headers(),
  } as unknown as Response;
}

beforeEach(() => {
  fetchWithTimeoutMock.mockReset();
});

describe("fetchWikipediaIntro", () => {
  it("returns the first paragraph of the article", async () => {
    fetchWithTimeoutMock.mockResolvedValue(jsonResponse(WIKIPEDIA_EXTRACT));

    const intro = await fetchWikipediaIntro(ARTICLE_TITLE);
    const [url, init] = fetchWithTimeoutMock.mock.calls[0] ?? [];
    const params = new URL(String(url)).searchParams;

    expect(String(url)).toMatch(/^https:\/\/en\.wikipedia\.org\/w\/api\.php\?/);
    expect(params.get("titles")).toBe(ARTICLE_TITLE);
    expect(params.get("exintro")).toBe("1");
    expect(params.get("explaintext")).toBe("1");
    expect((init as RequestInit).headers).toMatchObject({ "User-Agent": expect.stringContaining("musiccloud/") });
    expect(intro).toBe(FIRST_PARAGRAPH);
  });

  it.each([
    ["Mogwai () are a Scottish post-rock band.", "Mogwai are a Scottish post-rock band."],
    ["Portishead ( PORT-iss-HED) are an English band.", "Portishead (PORT-iss-HED) are an English band."],
    ["Messer  is an American hard rock band.", "Messer is an American hard rock band."],
  ])("closes the gap a dropped pronunciation leaves in %j", async (extract, expected) => {
    fetchWithTimeoutMock.mockResolvedValue(
      jsonResponse({ batchcomplete: true, query: { pages: [{ title: ARTICLE_TITLE, extract }] } }),
    );

    expect(await fetchWikipediaIntro(ARTICLE_TITLE)).toBe(expected);
  });

  it("returns null when the article is missing", async () => {
    fetchWithTimeoutMock.mockResolvedValue(
      jsonResponse({ batchcomplete: true, query: { pages: [{ title: ARTICLE_TITLE, missing: true }] } }),
    );

    expect(await fetchWikipediaIntro(ARTICLE_TITLE)).toBeNull();
  });

  it("returns null when the article has no text", async () => {
    fetchWithTimeoutMock.mockResolvedValue(
      jsonResponse({ batchcomplete: true, query: { pages: [{ title: ARTICLE_TITLE, extract: "" }] } }),
    );

    expect(await fetchWikipediaIntro(ARTICLE_TITLE)).toBeNull();
  });

  it("rejects when Wikipedia answers an error status", async () => {
    fetchWithTimeoutMock.mockResolvedValue(jsonResponse({}, 429));

    await expect(fetchWikipediaIntro(ARTICLE_TITLE)).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });

  it("rejects when the answer is not JSON", async () => {
    fetchWithTimeoutMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.reject(new SyntaxError("Unexpected token <")),
      headers: new Headers(),
    } as unknown as Response);

    await expect(fetchWikipediaIntro(ARTICLE_TITLE)).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });
});
