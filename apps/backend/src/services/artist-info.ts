/**
 * Artist Info service.
 *
 * Profile + top-tracks come from the generic artist-composition layer:
 * each source (Spotify, Deezer, MusicBrainz, Wikipedia) returns a tagged
 * Partial of a canonical record, the merge strategy picks per-field winners,
 * and a trivial mapper translates the canonical record into the public
 * ArtistProfile shape. No field depends on a single source being up except
 * the ones only that source has.
 *
 * Tour dates (Bandsintown + Ticketmaster) keep their own pipeline; that
 * is a different data domain (event listings, not artist identity).
 *
 * Every section fetch reports whether all of its sources answered. A source
 * that failed is not the same as a source that has nothing, and the cache
 * (`artist-info-cache.ts`) must not store the first as if it were the second.
 */

import {
  ARTIST_PROFILE_PROVIDERS,
  type ArtistEvent,
  type ArtistProfile,
  type ArtistProfileProvider,
  type ArtistTopTrack,
} from "@musiccloud/shared";
import { createSingleFlight } from "../lib/concurrency.js";
import { fetchWithTimeout } from "../lib/infra/fetch.js";
import { log } from "../lib/infra/logger.js";
import { UpstreamUnavailableError } from "../lib/infra/upstream-unavailable.js";
import { mergeArtistPartials, pickSourceForField } from "./artist-composition/merge.js";
import { type DeezerArtist, fetchDeezerArtist } from "./artist-composition/sources/deezer-source.js";
import { fetchMusicBrainzArtistPartial } from "./artist-composition/sources/musicbrainz-source.js";
import { fetchSpotifyArtistPartial } from "./artist-composition/sources/spotify-source.js";
import { fetchWikipediaArtistPartial } from "./artist-composition/sources/wikipedia-source.js";
import { ARTIST_MERGE_STRATEGY } from "./artist-composition/strategy.js";
import type { ArtistPartial, ArtistSource, CanonicalArtist } from "./artist-composition/types.js";
import { cacheArtistImage } from "./artist-images.js";
import { findWikidataArtistItem } from "./plugins/wikidata/artist-item.js";

const BANDSINTOWN_BASE = "https://rest.bandsintown.com";
const TICKETMASTER_BASE = "https://app.ticketmaster.com/discovery/v2";

interface BandsintownEvent {
  datetime: string;
  venue: { name: string; city: string; country: string };
  offers?: { type: string; url: string }[];
}

interface TicketmasterEvent {
  dates: { start: { localDate: string } };
  _embedded?: {
    venues?: { name: string; city: { name: string }; country: { countryCode: string } }[];
  };
  url?: string;
}

interface TicketmasterResponse {
  _embedded?: { events?: TicketmasterEvent[] };
}

/**
 * What one artist-info section fetch produced.
 *
 * @property value - The section data, as complete as the sources allowed.
 * @property complete - False when a source failed rather than answered. The
 *   value may then lack data a later fetch would have, so it must not be
 *   remembered as the artist's real state.
 */
export interface ArtistInfoFetch<Value> {
  value: Value;
  complete: boolean;
}

/**
 * Waits for every source and reports which ones failed. A failed source
 * contributes `null` and is logged as a deviation.
 *
 * @param sources - Each source's name and its pending answer.
 * @param operation - The section being fetched, for the log.
 * @returns The answers in source order, and whether every source answered.
 */
async function settleSources<Value>(
  sources: ReadonlyArray<readonly [source: string, answer: Promise<Value>]>,
  operation: string,
): Promise<{ values: Array<Value | null>; complete: boolean }> {
  const settled = await Promise.allSettled(sources.map(([, answer]) => answer));
  let complete = true;
  const values = settled.map((result, index) => {
    if (result.status === "fulfilled") return result.value;
    complete = false;
    log.deviation(
      {
        component: "ArtistInfo",
        errorCode: "MC-API-0004",
        operation,
        outcome: "section_incomplete",
        source: sources[index][0],
      },
      result.reason,
    );
    return null;
  });
  return { values, complete };
}

// ─── Profile + Top Tracks (generic composition) ──────────────────────────────

/**
 * Profile and top tracks both read the Deezer artist, and a cold artist
 * column fetches both sections at once. Sharing the running fetch per artist
 * name means the artist is requested once for that column, not twice.
 */
const deezerArtistOnce = createSingleFlight<string, DeezerArtist | null>();

/**
 * Reads the Deezer artist of a name, joining a fetch already running for the
 * same name.
 *
 * @param name - The artist name.
 * @returns The Deezer artist, or `null` when Deezer knows no such artist.
 */
function sharedDeezerArtist(name: string): Promise<DeezerArtist | null> {
  return deezerArtistOnce(name, () => fetchDeezerArtist(name));
}

/**
 * Reads the partial out of a Deezer artist.
 *
 * @param artist - The Deezer artist, or `null` when Deezer knows none of the name.
 * @returns The artist's partial, or `null` for no artist.
 */
function deezerPartialOf(artist: DeezerArtist | null): ArtistPartial | null {
  return artist?.partial ?? null;
}

/** How many genres a profile shows. */
const PROFILE_GENRE_LIMIT = 3;

/** How many similar artists a profile lists. */
const PROFILE_SIMILAR_ARTIST_LIMIT = 5;

/**
 * Translates the merged canonical artist into the public profile shape.
 *
 * @param canonical - The merged artist.
 * @returns The profile. `popularity` and `scrobbles` are `null`, because no
 *   source supplies them.
 */
function mapCanonicalToArtistProfile(canonical: CanonicalArtist): ArtistProfile {
  return {
    imageUrl: canonical.imageUrl,
    genres: canonical.genres.slice(0, PROFILE_GENRE_LIMIT),
    popularity: null,
    followers: canonical.followers,
    bioSummary: canonical.bioSummary,
    bioUrl: canonical.bioUrl,
    scrobbles: null,
    similarArtists: canonical.similarArtists.slice(0, PROFILE_SIMILAR_ARTIST_LIMIT),
  };
}

/**
 * A composed profile together with the sources it was taken from.
 *
 * @property profile - The profile as the public API serves it.
 * @property providers - The sources that supplied at least one shown field,
 *   in the order of `ARTIST_PROFILE_PROVIDERS`.
 */
export interface ArtistProfileSnapshot {
  profile: ArtistProfile;
  providers: ArtistProfileProvider[];
}

/** The profile fields whose source counts as a provider of the profile. */
const PROFILE_FIELDS = [
  "imageUrl",
  "genres",
  "followers",
  "bioSummary",
  "similarArtists",
] as const satisfies ReadonlyArray<keyof CanonicalArtist>;

/**
 * Merges the partials of an artist into a profile and names the sources that
 * supplied its fields.
 *
 * @param partials - One entry per source, `null` for a source that has
 *   nothing or failed.
 * @param artistName - The artist name the partials were fetched for.
 * @returns The snapshot, or `null` when no source supplied a usable field.
 */
export function composeArtistProfileSnapshot(
  partials: Array<ArtistPartial | null>,
  artistName: string,
): ArtistProfileSnapshot | null {
  if (partials.every((partial) => partial === null)) return null;

  const merged = mergeArtistPartials(partials, ARTIST_MERGE_STRATEGY, artistName);
  const profile = mapCanonicalToArtistProfile(merged);
  const selectedProviders = new Set<ArtistProfileProvider>(
    PROFILE_FIELDS.filter((field) => isUsableProfileValue(profile[field]))
      .map((field) => pickSourceForField(partials, ARTIST_MERGE_STRATEGY, field))
      .filter((source): source is ArtistSource => source !== null),
  );
  if (selectedProviders.size === 0) return null;

  return {
    profile,
    providers: ARTIST_PROFILE_PROVIDERS.filter((provider) => selectedProviders.has(provider)),
  };
}

function isUsableProfileValue(value: ArtistProfile[keyof ArtistProfile]): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

/**
 * Composes an artist's profile from Spotify, Deezer, MusicBrainz and
 * Wikipedia.
 *
 * Spotify and Deezer find the artist by name. The Wikidata item of the Deezer
 * artist then names the MusicBrainz artist and the Wikipedia article, so the
 * genres and the biography describe the artist whose picture and songs the
 * profile shows. The MusicBrainz and Wikipedia sources fail together when
 * Deezer or the search for the item does.
 *
 * @param artistName - The artist name sent to Spotify and Deezer.
 * @returns The snapshot, `null` when no source knows the artist, and whether
 *   every source answered.
 */
export async function fetchArtistProfileSnapshot(
  artistName: string,
): Promise<ArtistInfoFetch<ArtistProfileSnapshot | null>> {
  try {
    const deezerArtist = sharedDeezerArtist(artistName);
    const wikidataItem = deezerArtist.then((artist) => (artist ? findWikidataArtistItem(artist.id) : null));
    const { values: partials, complete } = await settleSources(
      [
        ["spotify", fetchSpotifyArtistPartial(artistName)],
        ["deezer", deezerArtist.then(deezerPartialOf)],
        ["musicbrainz", wikidataItem.then(fetchMusicBrainzArtistPartial)],
        ["wikipedia", wikidataItem.then(fetchWikipediaArtistPartial)],
      ],
      "artist_profile_fetch",
    );
    const snapshot = composeArtistProfileSnapshot(partials, artistName);

    if (snapshot?.profile.imageUrl) {
      const source = pickSourceForField(partials, ARTIST_MERGE_STRATEGY, "imageUrl");
      if (source) {
        cacheArtistImage(artistName, snapshot.profile.imageUrl, source).catch((error) =>
          log.deviation(
            {
              component: "ArtistInfo",
              errorCode: "MC-DB-0004",
              operation: "artist_image_cache_write",
              outcome: "profile_without_cache_update",
              source,
            },
            error,
          ),
        );
      }
    }

    return { value: snapshot, complete };
  } catch (err) {
    log.debug("ArtistInfo", "fetchArtistProfileSnapshot error:", err instanceof Error ? err.message : String(err));
    return { value: null, complete: false };
  }
}

export async function fetchArtistProfile(artistName: string): Promise<ArtistProfile | null> {
  return (await fetchArtistProfileSnapshot(artistName)).value?.profile ?? null;
}

/**
 * Reads an artist's top tracks from Deezer.
 *
 * @param artistName - The artist name sent to Deezer.
 * @returns The tracks, and whether Deezer answered.
 */
export async function fetchArtistTopTracks(artistName: string): Promise<ArtistInfoFetch<ArtistTopTrack[]>> {
  try {
    const { values: partials, complete } = await settleSources(
      [["deezer", sharedDeezerArtist(artistName).then(deezerPartialOf)]],
      "artist_top_tracks_fetch",
    );
    const merged = mergeArtistPartials(partials, ARTIST_MERGE_STRATEGY, artistName);
    return { value: merged.topTracks, complete };
  } catch (err) {
    log.debug("ArtistInfo", "fetchArtistTopTracks error:", err instanceof Error ? err.message : String(err));
    return { value: [], complete: false };
  }
}

// ─── Tour Dates (Bandsintown + Ticketmaster) ──────────────────────────────────

/**
 * Reads an artist's upcoming concerts from Bandsintown and Ticketmaster.
 *
 * @param artistName - The artist name sent to both sources.
 * @returns Up to five events by date, and whether both sources answered.
 */
export async function fetchArtistEvents(artistName: string): Promise<ArtistInfoFetch<ArtistEvent[]>> {
  const {
    values: [btEvents, tmEvents],
    complete,
  } = await settleSources(
    [
      ["bandsintown", fetchBandsintownEvents(artistName)],
      ["ticketmaster", fetchTicketmasterEvents(artistName)],
    ],
    "artist_events_fetch",
  );

  const seen = new Set<string>();
  const merged: ArtistEvent[] = [];

  for (const event of [...(btEvents ?? []), ...(tmEvents ?? [])]) {
    const key = `${event.date}:${event.city.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(event);
    }
  }

  return { value: merged.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5), complete };
}

/**
 * @throws {UpstreamUnavailableError} when Bandsintown did not answer.
 */
async function fetchBandsintownEvents(artistName: string): Promise<ArtistEvent[]> {
  const appId = process.env.BANDSINTOWN_APP_ID;
  if (!appId) return [];

  const res = await fetchWithTimeout(
    `${BANDSINTOWN_BASE}/artists/${encodeURIComponent(artistName)}/events?app_id=${encodeURIComponent(appId)}&date=upcoming`,
    {},
    5000,
  );
  if (res.status === 404) return [];
  if (!res.ok) throw new UpstreamUnavailableError("bandsintown", `events answered HTTP ${res.status}`);

  const events = (await res.json()) as BandsintownEvent[];
  if (!Array.isArray(events)) return [];

  return events
    .map((e): ArtistEvent | null => {
      const venue = e.venue;
      if (!venue || !venue.name || !venue.city || !venue.country) return null;
      return {
        date: e.datetime.slice(0, 10),
        venueName: venue.name,
        city: venue.city,
        country: venue.country,
        ticketUrl: e.offers?.find((o) => o.type === "Tickets")?.url ?? null,
        source: "bandsintown",
      };
    })
    .filter((e): e is ArtistEvent => e !== null);
}

/**
 * @throws {UpstreamUnavailableError} when Ticketmaster did not answer.
 */
async function fetchTicketmasterEvents(artistName: string): Promise<ArtistEvent[]> {
  const apiKey = process.env.TICKETMASTER_CONSUMER_KEY;
  if (!apiKey) return [];

  const res = await fetchWithTimeout(
    `${TICKETMASTER_BASE}/events.json?keyword=${encodeURIComponent(artistName)}&classificationName=music&apikey=${encodeURIComponent(apiKey)}&size=10&sort=date,asc`,
    {},
    5000,
  );
  if (res.status === 404) return [];
  if (!res.ok) throw new UpstreamUnavailableError("ticketmaster", `events answered HTTP ${res.status}`);

  const data = (await res.json()) as TicketmasterResponse;
  const events = data._embedded?.events ?? [];

  return events
    .map((e): ArtistEvent | null => {
      const venue = e._embedded?.venues?.[0];
      if (!venue || !venue.city?.name || !venue.country?.countryCode) return null;
      return {
        date: e.dates.start.localDate,
        venueName: venue.name,
        city: venue.city.name,
        country: venue.country.countryCode,
        ticketUrl: e.url ?? null,
        source: "ticketmaster",
      };
    })
    .filter((e): e is ArtistEvent => e !== null);
}
