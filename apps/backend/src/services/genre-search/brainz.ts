/** Live genre tags and recording credits published by ListenBrainz. */
import { createConcurrencyLimiter, createSingleFlight } from "../../lib/concurrency.js";
import { contactUserAgent } from "../../lib/infra/contact-user-agent.js";
import { fetchWithTimeout } from "../../lib/infra/fetch.js";
import { log } from "../../lib/infra/logger.js";
import { UpstreamUnavailableError } from "../../lib/infra/upstream-unavailable.js";
import { getArtistImages } from "../image-cache.js";
import { getActiveAdapters } from "../plugins/registry.js";
import type { GenreSearchResult } from "../types.js";
import { editionKey, readMatches, readRadio, refreshRadio, rememberMatches } from "./catalog-cache.js";
import { accepts, type Destination, deezerUrl, destination, type Identity } from "./destinations.js";
import { dedupeBy, interleave } from "./list-utils.js";
import { MAX_PER_TYPE } from "./parser.js";
import { enrichEditions, isMbid as valid } from "./release-cache.js";
import { stratifiedSample } from "./sampler.js";
import type { GenreSearchInput } from "./search.js";

interface Tag {
  genre_mbid?: string;
  tag: string;
  count: number;
}
interface Credit {
  name: string;
  artist_mbid: string;
}
interface Metadata {
  artist?: { name: string; artists: Credit[] };
  recording?: { name: string; length?: number; isrcs?: string[] };
  release?: { mbid?: string; name: string; release_group_mbid: string; type?: string };
  tag?: { recording?: Tag[]; release_group?: Tag[] };
}
type Hit = Identity;
type Catalog = Map<string, Hit[]>;
const key = (name: string) => name.toLowerCase().trim().replace(/\s+/g, " ");
const gate = createConcurrencyLimiter(2);
let blockedUntil = 0;
function unavailable(reason: string, cause?: unknown) {
  return new UpstreamUnavailableError("listenbrainz", reason, cause);
}
async function request<T>(path: string, body?: object): Promise<T> {
  return gate(async () => {
    if (Date.now() < blockedUntil) throw unavailable("Provider cooldown");
    const response = await fetchWithTimeout(
      `https://api.listenbrainz.org/1/${path}`,
      {
        method: body ? "POST" : "GET",
        headers: {
          "User-Agent": contactUserAgent(),
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
      },
      15000,
    ).catch((cause) => {
      throw unavailable("Metadata transport failed", cause);
    });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
      blockedUntil = Date.now() + 1000 * Math.max(60, Number(response.headers.get("retry-after")) || 0);
      throw unavailable(`Unexpected provider response: ${response.status}`);
    }
    if (response.headers.get("x-ratelimit-remaining") === "0")
      blockedUntil = Date.now() + 1000 * (Number(response.headers.get("x-ratelimit-reset-in")) || 5);
    const result = await response.json().catch((cause) => {
      throw unavailable("Invalid metadata JSON", cause);
    });
    if (!result || typeof result !== "object" || "error" in result) throw unavailable("Missing metadata");
    return result as T;
  });
}
async function recordingGenres(ids: string[]): Promise<Catalog> {
  const catalog: Catalog = new Map();
  if (!ids.length) return catalog;
  const rows = await request<Record<string, Metadata>>("metadata/recording/", {
    recording_mbids: ids,
    inc: "artist release tag",
  });
  for (const id of ids) {
    const row = rows[id];
    const artists = row?.artist?.artists?.filter((a) => valid(a.artist_mbid) && a.name);
    const release = row?.release;
    if (!row?.recording?.name || !artists?.length || !valid(release?.release_group_mbid)) continue;
    const hit: Hit = {
      id: id.toLowerCase(),
      releaseId: valid(release.mbid) ? release.mbid.toLowerCase() : undefined,
      isrcs: row.recording.isrcs?.filter((code) => /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(code)) ?? [],
      title: row.recording.name,
      artists,
      albumName: release.name,
      durationMs: row.recording.length,
    };
    // Only tags attached to this recording or its release group can qualify it.
    const seen = new Set<string>();
    for (const tag of [...(row.tag?.recording ?? []), ...(row.tag?.release_group ?? [])]) {
      if (!valid(tag.genre_mbid) || !tag.tag || !(tag.count > 0) || seen.has(tag.genre_mbid)) continue;
      seen.add(tag.genre_mbid);
      const name = key(tag.tag);
      if (!name || /[,|]/.test(name)) continue;
      const genre = catalog.get(name) ?? [];
      genre.push({ ...hit, votes: tag.count });
      catalog.set(name, genre);
    }
  }
  return catalog;
}
// Do not queue more edition lookups once only the artist-image and
// response margin remains in the frontend's 15-second resolve window.
const MAPPING_WINDOW_MS = 13000;
const radioFlight = createSingleFlight<string, string[]>();
// A recording tag alone may be a sparse secondary association. Keep radio
// membership and explicit recording/group tags as independent requirements.
async function matching(
  names: string[],
  target: number,
  vibe: GenreSearchInput["vibe"],
  onFirst: (rows: Hit[]) => Promise<void>,
) {
  const cacheKey = (name: string) => `${vibe}:${name}`;
  const count = Math.min(MAX_PER_TYPE, Math.max(20, target * 10));
  const radioCache = await readRadio(names.map(cacheKey), count);
  const result = new Map<string, Hit[]>();
  const needed = names.filter((name) => {
    const cached = radioCache.get(cacheKey(name));
    if (!cached) return true;
    result.set(name, cached);
    return false;
  });
  const radioFor = (name: string) =>
    radioFlight(`${cacheKey(name)}:${count}`, async () => {
      const query = new URLSearchParams({
        tag: name,
        pop_begin: vibe === "hot" ? "90" : "0",
        pop_end: "100",
        count: String(count),
      });
      const radioStart = Date.now();
      const radio = await request<{ recording_mbid: string }[]>(`lb-radio/tags?${query}`);
      log.debug("GenreSearch", { operation: "genre_radio_request", radioMs: Date.now() - radioStart });
      if (!Array.isArray(radio)) throw unavailable("Invalid radio response");
      return radio
        .map((t) => t.recording_mbid)
        .filter(valid)
        .map((id) => id.toLowerCase());
    });
  // Process the first completed radio independently. Keep the remaining
  // responses in one batch, reusing metadata for any shared recording.
  const seen = new Set<string>();
  const batches: Catalog[] = [];
  async function collect(entries: { name: string; ids: string[] }[]) {
    const unique = [...new Set(entries.flatMap((e) => e.ids))].filter((id) => !seen.has(id));
    for (let i = 0; i < unique.length; i += 1000) batches.push(await recordingGenres(unique.slice(i, i + 1000)));
    for (const id of unique) seen.add(id);
    for (const { name, ids } of entries) {
      const rows = new Map(batches.flatMap((b) => b.get(name) ?? []).map((t) => [t.id, t]));
      const ordered = dedupeBy(
        ids.flatMap((id) => rows.get(id) ?? []),
        (t) => t.id,
      );
      ordered.sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0));
      result.set(name, await refreshRadio(cacheKey(name), count, ordered));
    }
  }
  const pending = needed.map(async (name) => ({ name, ids: await radioFor(name) }));
  if (pending.length > 1) {
    const firstBatch = Promise.race(pending).then(async (first) => {
      await collect([first]);
      return result.get(first.name)!;
    });
    await Promise.all([
      firstBatch.then(onFirst),
      Promise.all([firstBatch, Promise.all(pending)]).then(([, all]) =>
        collect(all.filter((e) => !result.has(e.name))),
      ),
    ]);
  } else await collect(await Promise.all(pending));
  return names.map((name) => result.get(name)!);
}
function source(kind: "track" | "album" | "artist", id: number) {
  return { sourceService: "deezer" as const, sourceId: String(id), webUrl: deezerUrl(kind, id) };
}

export async function searchByGenre(input: GenreSearchInput): Promise<GenreSearchResult> {
  const start = Date.now();
  const adapter = (await getActiveAdapters()).find((a) => a.id === "deezer");
  if (!adapter) throw new UpstreamUnavailableError("deezer", "No active genre destination");
  const target = Math.max(input.tracks, input.albums, input.artists);
  const names = [...new Set(input.genres.map(key))];
  const distinct = (rows: Hit[]) => dedupeBy(rows, (t) => t.artists[0].artist_mbid);
  const attempted = new Set<string>();
  const linked = new Map<string, Destination>();
  const fresh: { id: string; releaseId: string; destination: Destination }[] = [];
  const tracks = (rows: Destination[]) => dedupeBy(rows, (d) => String(d.track));
  const albums = (rows: Destination[]) =>
    dedupeBy(
      rows.filter((d) => d.isAlbum),
      (d) => String(d.album),
    );
  const artists = (rows: Destination[]) => dedupeBy(rows, (d) => String(d.artist));
  const maxLookups = Math.min(MAX_PER_TYPE, Math.max(12, target * 8));
  let exhausted = false;
  const resolve = async (rows: Hit[], limit: number, enough: () => boolean) => {
    const pool = rows.filter(
      (t) => t.releaseId && t.albumName && !attempted.has(editionKey(t)) && !linked.has(editionKey(t)),
    );
    const known = await readMatches(pool);
    for (const t of pool) {
      const row = known.get(editionKey(t));
      if (row && accepts(t, row, adapter)) linked.set(editionKey(t), row);
    }
    const missing = pool.filter((t) => !linked.has(editionKey(t))).slice(0, limit);
    for (let i = 0; i < missing.length && !enough(); i += 4) {
      if (Date.now() - start >= MAPPING_WINDOW_MS) {
        exhausted = true;
        break;
      }
      await Promise.all(
        missing.slice(i, i + 4).map(async (t) => {
          attempted.add(editionKey(t));
          const row = await destination(t);
          if (!row || !accepts(t, row, adapter)) return;
          linked.set(editionKey(t), row);
          fresh.push({ id: t.id, releaseId: t.releaseId!, destination: row });
        }),
      );
    }
  };

  // Overlap the first genre's catalogue work with the remaining radio calls.
  const lists = await matching(names, target, input.vibe, async (first) => {
    await resolve(
      distinct(first),
      Math.floor(maxLookups / names.length),
      () => linked.size >= Math.ceil(target / names.length),
    );
  });
  const hits = dedupeBy(interleave(lists), editionKey);
  const pool = dedupeBy([...distinct(hits), ...hits], editionKey);
  const ordered = () => hits.flatMap((t) => linked.get(editionKey(t)) ?? []);
  const complete = () => {
    const rows = ordered();
    return (
      lists.every((list) => !list.length || list.some((t) => linked.has(editionKey(t)))) &&
      tracks(rows).length >= input.tracks &&
      albums(rows).length >= input.albums &&
      artists(rows).length >= input.artists
    );
  };
  await resolve(pool, maxLookups - attempted.size, complete);
  await rememberMatches(fresh);
  if (exhausted && !linked.size) throw new UpstreamUnavailableError("deezer", "Genre mapping budget exhausted");
  if (exhausted)
    log.deviation({
      component: "GenreSearch",
      operation: "genre_mapping",
      errorCode: "MC-API-0005",
      outcome: "partial_results",
      checked: attempted.size,
      elapsed: Date.now() - start,
    });

  const sample = (rows: Destination[], count: number) =>
    input.vibe === "mixed" ? stratifiedSample(rows, count) : rows.slice(0, count);
  const rows = ordered();
  const selectedArtists = sample(artists(rows), input.artists);
  const selectedAlbums = sample(albums(rows), input.albums);
  const selectedTracks = sample(tracks([...artists(rows), ...rows]), input.tracks);
  // A name-only image cache cannot distinguish two different artist IDs.
  const unambiguous = selectedArtists.filter((d) =>
    selectedArtists.every((other) => other.artist === d.artist || key(other.artistName) !== key(d.artistName)),
  );
  const pictures = new Map(unambiguous.flatMap((d) => (d.picture ? [[d.artistName, d.picture] as const] : [])));
  const images = await getArtistImages(
    unambiguous.map((d) => d.artistName),
    pictures,
  );
  log.debug("GenreSearch", {
    operation: "genre_mapping",
    candidates: hits.length,
    checked: attempted.size,
    matched: linked.size,
    stored: fresh.length,
    elapsed: Date.now() - start,
  });
  const displayed = new Set([...selectedTracks, ...selectedAlbums, ...selectedArtists]);
  enrichEditions([
    ...new Set(
      hits.flatMap((t) => {
        const row = linked.get(editionKey(t));
        return row && displayed.has(row) && t.releaseId ? [t.releaseId] : [];
      }),
    ),
  ]);
  return {
    tracks: selectedTracks.map((d) => ({
      ...source("track", d.track),
      title: d.title,
      artists: [d.artistName],
      albumName: d.albumName,
      durationMs: d.durationMs,
      artworkUrl: d.cover,
    })),
    albums: selectedAlbums.map((d) => ({
      ...source("album", d.album),
      title: d.albumName,
      artists: [d.albumArtist],
      artworkUrl: d.cover,
    })),
    artists: selectedArtists.map((d) => ({
      ...source("artist", d.artist),
      name: d.artistName,
      imageUrl: images.get(d.artistName) ?? d.picture,
    })),
  };
}
