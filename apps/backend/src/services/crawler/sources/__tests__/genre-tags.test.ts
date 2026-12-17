import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchWithTimeoutMock = vi.fn();
const deviationMock = vi.fn();

vi.mock("../../../../lib/infra/fetch.js", () => ({
  fetchWithTimeout: (url: string, init?: RequestInit, timeoutMs?: number) => fetchWithTimeoutMock(url, init, timeoutMs),
}));

vi.mock("../../../../lib/infra/logger.js", () => ({
  log: { deviation: (...args: unknown[]) => deviationMock(...args) },
}));

import { resetCategories } from "../../../genre-search/deezer-api.js";
import { CrawlerSourceConfigurationError } from "../../types.js";
import { genreTagsSource } from "../genre-tags.js";

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    headers: new Headers(),
  } as unknown as Response;
}

beforeEach(() => {
  fetchWithTimeoutMock.mockReset();
  resetCategories();
  fetchWithTimeoutMock.mockResolvedValueOnce(
    jsonResponse({
      data: [
        { id: 152, name: "Rock" },
        { id: 132, name: "Pop" },
      ],
    }),
  );
  deviationMock.mockReset();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("genreTagsSource manifest and configuration", () => {
  it("declares the disabled production defaults", () => {
    expect(genreTagsSource).toMatchObject({
      id: "lastfm-tags",
      displayName: "Deezer Genre Tracks",
      defaultIntervalMinutes: 360,
      defaultEnabled: false,
      defaultConfig: { tags: [], limit: 50 },
    });
  });

  it("normalizes tags before persisting the source configuration", () => {
    expect(genreTagsSource.parseConfig({ tags: [" Rock ", "Dream   Pop"], limit: 12 })).toEqual({
      tags: ["rock", "dream pop"],
      limit: 12,
    });
  });

  it("keeps the disabled default configuration valid but rejects it for execution", () => {
    const config = genreTagsSource.parseConfig({});

    expect(config).toEqual({ tags: [], limit: 50 });
    expect(() => genreTagsSource.assertAvailable(config)).toThrow(CrawlerSourceConfigurationError);
  });

  it.each([
    { tags: "rock", limit: 50 },
    { tags: [""], limit: 50 },
    { tags: ["x".repeat(101)], limit: 50 },
    { tags: Array.from({ length: 21 }, (_, index) => `tag-${index}`), limit: 50 },
    { tags: ["rock", " ROCK "], limit: 50 },
    { tags: ["rock"], limit: 0 },
    { tags: ["rock"], limit: 101 },
    { tags: ["rock"], limit: 1.5 },
    { tags: ["rock"], limit: "50" },
    { tags: ["rock"], limit: 50, extra: true },
  ])("rejects invalid source configuration %#", (config) => {
    expect(() => genreTagsSource.parseConfig(config)).toThrow(CrawlerSourceConfigurationError);
  });

  it("runs without credentials", () => {
    expect(() => genreTagsSource.assertAvailable(genreTagsSource.parseConfig({ tags: ["rock"] }))).not.toThrow();
  });
});

describe("genreTagsSource.fetch", () => {
  it("emits distinct recording URLs for matching titles, deduplicates them across tags, and counts skipped rows", async () => {
    fetchWithTimeoutMock
      .mockResolvedValueOnce(
        jsonResponse({
          data: [
            { id: 1, isrc: "USRC11111111", title: " Song A ", artist: { name: " Artist X " } },
            { title: "", artist: { name: "Artist X" } },
            { id: 2, title: "Song A", artist: { name: "Artist X" } },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: [
            { id: 1, title: "song   a", artist: { name: "artist x" } },
            { id: 3, title: "Song C", artist: { name: "Artist Z" } },
            { title: "Song D", artist: {} },
          ],
        }),
      );

    const result = await genreTagsSource.fetch({ tags: ["rock", "pop"], limit: 3 }, null);

    expect(result).toEqual({
      candidates: [
        { kind: "url", url: "https://www.deezer.com/track/1", isrc: "USRC11111111" },
        { kind: "url", url: "https://www.deezer.com/track/2" },
        { kind: "url", url: "https://www.deezer.com/track/3" },
      ],
      skipped: 3,
      nextCursor: null,
    });
    expect(fetchWithTimeoutMock).toHaveBeenCalledTimes(3);
    for (const [url, init, timeoutMs] of fetchWithTimeoutMock.mock.calls.slice(1)) {
      const requestUrl = new URL(url as string);
      expect(requestUrl.pathname).toMatch(/^\/chart\/(132|152)\/tracks$/);
      expect(requestUrl.searchParams.get("limit")).toBe("3");
      expect(init).toEqual({});
      expect(timeoutMs).toBe(5000);
    }
  });

  it("honors the configured per-tag limit even when Deezer returns a larger page", async () => {
    fetchWithTimeoutMock.mockResolvedValueOnce(
      jsonResponse({
        data: [
          { id: 1, title: "First", artist: { name: "Artist" } },
          { id: 2, title: "Second", artist: { name: "Artist" } },
        ],
      }),
    );

    const result = await genreTagsSource.fetch({ tags: ["rock"], limit: 1 }, null);

    expect(result.candidates).toEqual([{ kind: "url", url: "https://www.deezer.com/track/1" }]);
    expect(result.skipped).toBe(0);
    expect(new URL(fetchWithTimeoutMock.mock.calls[1]?.[0] as string).searchParams.get("limit")).toBe("1");
  });

  it("returns an empty page for an empty Deezer result", async () => {
    fetchWithTimeoutMock.mockResolvedValueOnce(jsonResponse({ data: [] }));

    await expect(genreTagsSource.fetch({ tags: ["rock"], limit: 50 }, null)).resolves.toEqual({
      candidates: [],
      skipped: 0,
      nextCursor: null,
    });
  });

  it("reads a tag Deezer does not know as a tag without tracks", async () => {
    fetchWithTimeoutMock.mockResolvedValueOnce(jsonResponse({ data: [] }));

    await expect(genreTagsSource.fetch({ tags: ["unheardof"], limit: 50 }, null)).resolves.toEqual({
      candidates: [],
      skipped: 0,
      nextCursor: null,
    });
    expect(deviationMock).not.toHaveBeenCalled();
  });

  it.each([
    ["HTTP failure", () => jsonResponse({ message: "upstream details" }, 503)],
    ["Deezer refusal inside a 200 answer", () => jsonResponse({ error: { code: 4, message: "upstream details" } })],
    ["timeout", () => Promise.reject(new Error("request timed out"))],
  ])("fails the complete source fetch safely on %s", async (_label, response) => {
    fetchWithTimeoutMock.mockImplementationOnce(response);

    await expect(genreTagsSource.fetch({ tags: ["rock"], limit: 50 }, null)).rejects.toThrow(
      "Crawler source request failed.",
    );
    expect(deviationMock).toHaveBeenCalledWith({
      component: "GenreTagCrawler",
      errorCode: "MC-API-0004",
      operation: "tag_top_tracks_fetch",
      outcome: "source_fetch_failed",
    });
    expect(JSON.stringify(deviationMock.mock.calls)).not.toContain("test-key");
    expect(JSON.stringify(deviationMock.mock.calls)).not.toContain("upstream details");
  });
});
