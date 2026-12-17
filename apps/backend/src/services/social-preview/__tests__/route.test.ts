import Fastify from "fastify";
import { Jimp } from "jimp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerApiErrorHandling } from "../../../lib/infra/api-error-handler.js";
import { log } from "../../../lib/infra/logger.js";
import type { RenderInput } from "../render.js";

const repository = {
  loadByShortId: vi.fn(),
  loadAlbumByShortId: vi.fn(),
  loadArtistByShortId: vi.fn(),
  findCcShortId: vi.fn(),
  loadCcTrackByShortId: vi.fn(),
  loadCcAlbumByShortId: vi.fn(),
  loadCcArtistByShortId: vi.fn(),
};
const render = vi.fn(async (input: RenderInput) => ({ jpeg: Buffer.from("JPEG"), usedArtwork: !!input.artwork }));
vi.mock("../../../db/index.js", () => ({
  getRepository: async () => repository,
  getCcRepository: async () => repository,
}));
vi.mock("../worker.js", () => ({ renderOffThread: render }));
const { default: route } = await import("../../../routes/social-preview.js");
const { loadPreviewSource } = await import("../source.js");

const url = "/og/share/qU0qKD8J.jpg";
const artworkUrl = "https://cdn-images.dzcdn.net/fixture.jpg";
function appForTest() {
  const app = Fastify();
  registerApiErrorHandling(app);
  app.register(route);
  return app;
}
let app: ReturnType<typeof appForTest>;
beforeEach(() => {
  app = appForTest();
  for (const mock of Object.values(repository)) mock.mockReset().mockResolvedValue(null);
  vi.mocked(fetch).mockReset();
  render.mockClear();
  vi.spyOn(log, "deviation").mockImplementation(() => {});
});
afterEach(async () => {
  await app.close();
  vi.restoreAllMocks();
});

function track(image: string | null) {
  return { track: { title: "Hounds of Kuenring", artworkUrl: image }, artists: ["Küenring"] };
}

describe("social preview route", () => {
  it("loads the stored cover once across concurrent requests, ignores query strings and caches the result", async () => {
    repository.loadByShortId.mockResolvedValue(track(artworkUrl));
    const cover = await new Jimp({ width: 20, height: 20, color: 0xff0000ff }).getBuffer("image/jpeg");
    vi.mocked(fetch).mockResolvedValue(
      new Response(new Uint8Array(cover), { headers: { "Content-Type": "image/jpeg" } }),
    );
    const [image, other] = await Promise.all([app.inject(`${url}?url=https://other.example/x`), app.inject(url)]);
    expect(image.statusCode).toBe(200);
    expect(image.headers["content-type"]).toBe("image/jpeg");
    expect(image.headers["cache-control"]).toMatch(/^public, max-age=\d+$/);
    expect(other.body).toBe(image.body);
    expect((await app.inject({ method: "HEAD", url })).body).toBe("");
    expect(repository.loadByShortId).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(artworkUrl, expect.anything());
    expect(render).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledWith({
      kind: "track",
      title: "Hounds of Kuenring",
      artist: "Küenring",
      artwork: expect.any(Uint8Array),
    });
  });

  it("caches a genuinely artless result until expiry", async () => {
    repository.loadByShortId.mockResolvedValue(track(null));
    const now = vi.spyOn(Date, "now").mockReturnValue(1000);
    expect((await app.inject(url)).headers["cache-control"]).toBe("public, max-age=3600");
    now.mockReturnValue(31000);
    expect((await app.inject(url)).headers["cache-control"]).toBe("public, max-age=3570");
    now.mockReturnValue(3601001);
    await app.inject(url);
    expect(render).toHaveBeenCalledTimes(2);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not fetch private addresses or cache a transient failure", async () => {
    repository.loadByShortId.mockResolvedValue(track("https://127.0.0.1/secret?token=private"));
    expect((await app.inject(url)).headers["cache-control"]).toBe("no-store");
    await app.inject(url);
    expect(fetch).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledTimes(2);
    expect(log.deviation).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "vinyl_placeholder", host: "127.0.0.1" }),
      expect.any(String),
    );
    expect(JSON.stringify(vi.mocked(log.deviation).mock.calls)).not.toContain("private");
  });

  it.each([
    "wrong-type",
    "too-large",
    "too-wide",
    "interrupted",
  ])("refuses %s artwork before decoding", async (reason) => {
    repository.loadByShortId.mockResolvedValue(track(artworkUrl));
    const bytes = new Uint8Array(await new Jimp({ width: 4, height: 4 }).getBuffer("image/png"));
    if (reason === "too-wide") new DataView(bytes.buffer).setUint32(16, 20000);
    const headers = new Headers({ "Content-Type": reason === "wrong-type" ? "image/svg+xml" : "image/png" });
    if (reason === "too-large") headers.set("Content-Length", "6000000");
    const body =
      reason === "interrupted"
        ? new ReadableStream({
            pull(controller) {
              controller.error(new Error("broken"));
            },
          })
        : bytes;
    vi.mocked(fetch).mockResolvedValue(new Response(body, { headers }));
    const image = await app.inject(url);
    expect(image.statusCode).toBe(200);
    expect(image.headers["cache-control"]).toBe("no-store");
    expect(render.mock.calls[0][0].artwork).toBeUndefined();
  });

  it("distinguishes malformed, missing and failed reads with error envelopes", async () => {
    const invalid = await app.inject("/og/share/bad%20code.jpg");
    expect(invalid.statusCode).toBe(400);
    expect(repository.loadByShortId).not.toHaveBeenCalled();
    const missing = await app.inject(url);
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: "MC-RES-0003", errorId: expect.any(String) });
    repository.loadByShortId.mockRejectedValue(new Error("read failed"));
    const failed = await app.inject(url);
    expect(failed.statusCode).toBe(500);
    expect(failed.json()).toMatchObject({ error: "MC-SYS-0001", errorId: expect.any(String) });
    expect(render).not.toHaveBeenCalled();
  });
});

describe("stored artwork selection", () => {
  it("applies the recording policy and keeps artist portraits", async () => {
    repository.loadAlbumByShortId.mockResolvedValueOnce({
      album: { title: "Title", artworkUrl: "https://i.ytimg.com/clip.jpg" },
      artists: ["First", "Second"],
    });
    expect(await loadPreviewSource("album")).toEqual({
      kind: "album",
      title: "Title",
      artist: "First, Second",
      artworkUrl: undefined,
    });
    repository.loadArtistByShortId.mockResolvedValueOnce({ artist: { name: "Artist", imageUrl: artworkUrl } });
    expect(await loadPreviewSource("artist")).toEqual({ kind: "artist", title: "Artist", artworkUrl });
  });
  it("reads Creative Commons entities without calling enrichment services", async () => {
    repository.findCcShortId
      .mockResolvedValueOnce({ kind: "cc-track" })
      .mockResolvedValueOnce({ kind: "cc-album" })
      .mockResolvedValueOnce({ kind: "cc-artist" });
    repository.loadCcTrackByShortId.mockResolvedValue({ title: "Song", artistName: "Name", artworkUrl });
    repository.loadCcAlbumByShortId.mockResolvedValue({ album: { name: "LP", artistName: "Name", artworkUrl } });
    repository.loadCcArtistByShortId.mockResolvedValue({ artist: { name: "Name", imageUrl: artworkUrl } });
    expect(await loadPreviewSource("t")).toEqual({ kind: "track", title: "Song", artist: "Name", artworkUrl });
    expect(await loadPreviewSource("a")).toEqual({ kind: "album", title: "LP", artist: "Name", artworkUrl });
    expect(await loadPreviewSource("p")).toEqual({ kind: "artist", title: "Name", artworkUrl });
    expect(fetch).not.toHaveBeenCalled();
  });
});
