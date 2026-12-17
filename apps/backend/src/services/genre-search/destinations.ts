import { createConcurrencyLimiter, createSingleFlight } from "../../lib/concurrency.js";
import { createMinIntervalThrottle } from "../../lib/infra/throttle.js";
import { UpstreamUnavailableError } from "../../lib/infra/upstream-unavailable.js";
import { pickDeezerArtistImage } from "../plugins/deezer/artist-image.js";
import { deezerFetch, readDeezerJson } from "../plugins/deezer/deezer-response.js";
import type { ServiceAdapter } from "../types.js";
import type { Recording } from "./deezer-api.js";
import { dedupeBy } from "./list-utils.js";

export interface Identity {
  id: string;
  title: string;
  albumName: string;
  artists: { name: string; artist_mbid: string }[];
  releaseId?: string;
  isrcs: string[];
  durationMs?: number;
  votes?: number;
}

/** All IDs, labels and pictures in a match belong to the same Deezer result. */
export interface Destination {
  track: number;
  title: string;
  durationMs: number;
  isrc?: string;
  album: number;
  albumName: string;
  albumArtist: string;
  isAlbum: boolean;
  artist: number;
  artistName: string;
  picture?: string;
  cover?: string;
}

const throttle = createMinIntervalThrottle(135);
const gate = createConcurrencyLimiter(4);
const flight = createSingleFlight<string, Destination | null>();
const albumFlight = createSingleFlight<number, Album | null>();
const normalize = (s: string) => s.normalize("NFC").toLowerCase().replace(/[’‘]/g, "'").trim().replace(/\s+/g, " ");
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const same = (a: string, b: string) => !!a && !!b && normalize(a) === normalize(b);

interface Album {
  id: number;
  title: string;
  record_type: string;
  artist: { name: string };
  cover_medium?: string;
}

function request<T>(path: string) {
  return gate(async () => {
    await throttle.acquire();
    const response = await deezerFetch(path).catch((cause) => {
      throw new UpstreamUnavailableError("deezer", "Genre catalogue transport failed", cause);
    });
    return readDeezerJson<T>(response, "genre catalogue");
  });
}

// Keep version words, numbers and artist punctuation. Catalogue titles can
// differ in their separators even when the recording and timing agree.
const titleKey = (s: string) =>
  normalize(s)
    .replace(/[,:;]\s+/g, " ")
    .replace(/[!.]+$/, "");
const sameTitle = (a: string, b: string) => !!a && !!b && titleKey(a) === titleKey(b);

function recordingMatches(
  t: Identity,
  title: string,
  artist: string,
  album: string,
  durationMs: number,
  isrc?: string,
) {
  if (!same(t.artists[0].name, artist) || !sameTitle(t.title, title) || !sameTitle(t.albumName, album)) return false;
  if (isrc && t.isrcs.length) return t.isrcs.includes(isrc);
  return !!t.durationMs && Math.abs(t.durationMs - durationMs) <= 2000;
}

export function accepts(t: Identity, d: Destination, adapter: ServiceAdapter) {
  return (
    recordingMatches(t, d.title, d.artistName, d.albumName, d.durationMs, d.isrc) &&
    adapter.detectUrl(deezerUrl("track", d.track)) === String(d.track) &&
    adapter.detectAlbumUrl?.(deezerUrl("album", d.album)) === String(d.album) &&
    adapter.detectArtistUrl?.(deezerUrl("artist", d.artist)) === String(d.artist)
  );
}

export function deezerUrl(kind: "track" | "album" | "artist", id: number) {
  return `https://www.deezer.com/${kind}/${id}`;
}

function matches(t: Identity, item: Recording) {
  return (
    positive(item?.id) &&
    positive(item.artist?.id) &&
    positive(item.album?.id) &&
    positive(item.duration) &&
    recordingMatches(t, item.title, item.artist.name, item.album.title, item.duration * 1000, item.isrc)
  );
}

export function destination(t: Identity) {
  return flight(`${t.id}:${t.releaseId}`, async () => {
    // An ISRC alone can point at a reissue, a compilation or a single.
    let track: Recording | undefined;
    if (t.isrcs.length === 1) {
      const row = await request<Recording>(`/track/isrc:${t.isrcs[0]}`);
      if (row?.isrc && matches(t, row)) track = row;
    }
    if (!track && t.durationMs) {
      const query = encodeURIComponent(normalize(`${t.artists[0].name} ${t.title}`));
      const data = await request<{ data: Recording[] }>(`/search/track?q=${query}&limit=25`);
      if (!data) return null;
      if (!Array.isArray(data.data)) throw new UpstreamUnavailableError("deezer", "Invalid genre track list");
      const candidates = dedupeBy(
        data.data.filter((r) => matches(t, r)),
        (r) => String(r.id),
      );
      if (candidates.length !== 1) return null;
      track = candidates[0];
    }
    if (!track) return null;
    const id = track.album.id;
    const album = await albumFlight(id, () => request<Album>(`/album/${id}`));
    if (album?.id !== id || !same(album.title, track.album.title) || !album.artist?.name) return null;
    const cover = [album.cover_medium, track.album.cover_medium].find(
      (url) =>
        url?.startsWith("https://") && !url.includes("/cover//") && !url.includes("d41d8cd98f00b204e9800998ecf8427e"),
    );
    return {
      track: track.id,
      title: track.title,
      durationMs: track.duration * 1000,
      isrc: track.isrc,
      artist: track.artist.id,
      artistName: track.artist.name,
      picture: pickDeezerArtistImage(track.artist) ?? undefined,
      album: id,
      albumName: album.title,
      albumArtist: album.artist.name,
      isAlbum: album.record_type === "album",
      cover,
    };
  });
}
