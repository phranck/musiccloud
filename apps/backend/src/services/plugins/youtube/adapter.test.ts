import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.fn();
vi.mock("../../../lib/infra/fetch", () => ({
  fetchWithTimeout: (...args: unknown[]) => request(...args),
}));

import { youtubeAdapter } from "./adapter.js";

beforeEach(() => {
  request.mockReset();
  vi.stubEnv("YOUTUBE_API_KEY", "unit-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("YouTube recording and portrait boundaries", () => {
  it("never labels a video thumbnail as a recording cover", async () => {
    request.mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [
            {
              id: "ImX2w6Ufj4w",
              snippet: {
                title: "DARKK - Hurt People",
                channelTitle: "DARKK",
                description: "",
                publishedAt: "2026-10-16",
                thumbnails: { maxres: { url: "https://i.ytimg.com/vi/ImX2w6Ufj4w/maxresdefault.jpg" } },
              },
              contentDetails: { duration: "PT3M20S" },
            },
          ],
        }),
      ),
    );
    const track = await youtubeAdapter.getTrack("ImX2w6Ufj4w");
    expect(track.artworkUrl).toBeUndefined();
    expect(track.durationMs).toBe(200000);
    expect(youtubeAdapter.capabilities.supportsArtwork).toBe(false);
  });

  it("retains the separate channel-portrait policy", async () => {
    const portrait = "https://yt3.ggpht.com/channel-portrait";
    request.mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [
            {
              id: "channel-id",
              snippet: {
                title: "DARKK",
                description: "",
                customUrl: "@darkk",
                thumbnails: { high: { url: portrait } },
              },
            },
          ],
        }),
      ),
    );
    const artist = await youtubeAdapter.getArtist!("channel-id");
    expect(artist.imageUrl).toBe(portrait);
  });

  it("reads a video id independently of query-parameter order", () => {
    expect(youtubeAdapter.detectUrl("https://www.youtube.com/watch?si=tracking&v=ImX2w6Ufj4w")).toBe("ImX2w6Ufj4w");
  });

  it.each([
    "https://example.com/youtube.com/watch?v=ImX2w6Ufj4w",
    "https://www.youtube.com/search?v=ImX2w6Ufj4w",
    "https://www.youtube.com/watch?v=short",
  ])("does not turn a non-recording URL into a video id: %s", (url) => {
    expect(youtubeAdapter.detectUrl(url)).toBeNull();
  });
});

const recording = { artist: "Die Ärzte", title: "Schrei nach Liebe", durationMs: 253000 };
const artistVideo = {
  id: "6X9CEi8wkBc",
  snippet: {
    title: "die ärzte - Schrei nach Liebe (Offizielles Video - Refurbished 2025)",
    channelTitle: "bademeisterTV",
  },
  contentDetails: { duration: "PT4M13S" },
};
const reupload = {
  id: "kLQnBlr2Oxs",
  snippet: { title: "Die Ärzte - Schrei Nach Liebe (official music video)", channelTitle: "Ricky_Rickert" },
  contentDetails: { duration: "PT4M12S" },
};

function musicSearch(artist = recording.artist, videoType = "MUSIC_VIDEO_TYPE_OMV") {
  const watchEndpoint = {
    videoId: artistVideo.id,
    watchEndpointMusicSupportedConfigs: { watchEndpointMusicConfig: { musicVideoType: videoType } },
  };
  const browseEndpoint = {
    browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: "MUSIC_PAGE_TYPE_ARTIST" } },
  };
  const musicCardShelfRenderer = {
    title: { runs: [{ text: recording.title, navigationEndpoint: { watchEndpoint } }] },
    subtitle: { runs: [{ text: artist, navigationEndpoint: { browseEndpoint } }] },
  };
  const sectionListRenderer = { contents: [{ musicCardShelfRenderer }] };
  const data = {
    contents: { tabbedSearchResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer } } }] } },
  };
  const body = JSON.stringify(data).replaceAll('"', "\\x22");
  return `<script>initialData.push({path: '/search', params: JSON.parse('{}'), data: '${body}'});</script>`;
}

function mockVideos(videos: (typeof artistVideo)[], html = musicSearch(), status = 200) {
  request.mockImplementation(async (input: string) => {
    const url = new URL(input);
    if (url.hostname === "music.youtube.com") return new Response(html);
    if (url.pathname.endsWith("/search")) {
      return Response.json({ items: videos.map(({ id }) => ({ id: { videoId: id } })) }, { status });
    }
    const ids = url.searchParams.get("id")?.split(",");
    return Response.json({ items: videos.filter(({ id }) => ids?.includes(id)) });
  });
}

describe("YouTube artist uploads", () => {
  it.each([
    [reupload, artistVideo],
    [artistVideo, reupload],
  ])("prefers the attributed video with %s first", async (a, b) => {
    mockVideos([a, b]);
    expect(await youtubeAdapter.searchTrack(recording)).toMatchObject({
      found: true,
      confidence: 1,
      track: { sourceId: artistVideo.id, durationMs: 253000 },
    });
  });

  it.each([
    "Die Ärzte - Schrei nach Liebe (feat. Gast)",
    "Die Ärzte feat. Gast - Schrei nach Liebe",
  ])("keeps compatible credits with and without official attribution: %s", async (title) => {
    for (const type of ["MUSIC_VIDEO_TYPE_UGC", "MUSIC_VIDEO_TYPE_OMV"]) {
      mockVideos([{ ...artistVideo, snippet: { ...artistVideo.snippet, title } }], musicSearch(recording.artist, type));
      expect(await youtubeAdapter.searchTrack(recording)).toMatchObject({
        found: true,
        confidence: 1,
        track: { sourceId: artistVideo.id },
      });
    }
  });

  it("does not grant artist preference to a guest alone", async () => {
    const title = "Gast feat. Die Ärzte - Schrei nach Liebe";
    mockVideos([{ ...artistVideo, snippet: { ...artistVideo.snippet, title } }, reupload]);
    expect((await youtubeAdapter.searchTrack(recording)).track?.sourceId).toBe(reupload.id);
  });

  it("discovers the official video even when Data API search is quota-limited", async () => {
    mockVideos([artistVideo], musicSearch(), 429);
    expect((await youtubeAdapter.searchTrack(recording)).track?.sourceId).toBe(artistVideo.id);
  });

  it("does not turn a failed discovery and an empty response into a cached miss", async () => {
    mockVideos([], "<html>Consent</html>");
    await expect(youtubeAdapter.searchTrack(recording)).rejects.toThrow(/search document/);
  });

  it.each([
    { title: "Schrei nach Liebe (live)" },
    { title: "Schrei nach Liebe (Remix)" },
    { title: "Schrei nach Liebe 2" },
    { title: "Lasse redn" },
    { title: "Schrei nach Liebe", duration: "PT3M40S" },
  ])("rejects a conflicting video detail %j despite artist attribution", async ({ title, duration }) => {
    mockVideos([
      {
        ...artistVideo,
        snippet: { ...artistVideo.snippet, title: `Die Ärzte - ${title}` },
        contentDetails: { duration: duration ?? "PT4M13S" },
      },
      reupload,
    ]);
    expect((await youtubeAdapter.searchTrack(recording)).track?.sourceId).toBe(reupload.id);
  });

  it.each([
    musicSearch("Another Artist"),
    musicSearch(recording.artist, "MUSIC_VIDEO_TYPE_UGC"),
    "<html>Consent</html>",
  ])("keeps a valid match without official artist evidence (%#)", async (html) => {
    mockVideos([reupload, artistVideo], html);
    expect((await youtubeAdapter.searchTrack(recording)).track?.sourceId).toBe(reupload.id);
  });
});
