import { getDatabasePool } from "../../db/pool.js";
import { createSingleFlight } from "../../lib/concurrency.js";
import { log } from "../../lib/infra/logger.js";
import { UpstreamUnavailableError } from "../../lib/infra/upstream-unavailable.js";
import { mbFetch, parseMusicBrainzJson } from "../plugins/musicbrainz/transport.js";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const isMbid = (id: unknown): id is string => typeof id === "string" && uuid.test(id);

interface MusicBrainzRelease {
  id: string;
  barcode?: string;
  media?: { format?: string }[];
  "release-group"?: { id: string; "primary-type"?: string };
  "artist-credit"?: { artist: { id: string } }[];
}

export interface Release {
  id: string;
  groupId: string;
  primaryType: string | null;
  artistIds: string[];
  digital: boolean;
  barcode: string | null;
}

function edition(row: MusicBrainzRelease): Release | undefined {
  const group = row?.["release-group"];
  const credits = row?.["artist-credit"];
  if (!isMbid(row?.id) || !isMbid(group?.id) || !Array.isArray(credits) || !credits.length) return;
  const artistIds = credits.map((credit) => credit?.artist?.id);
  if (!artistIds.every(isMbid)) return;
  return {
    id: row.id.toLowerCase(),
    groupId: group.id.toLowerCase(),
    primaryType: typeof group["primary-type"] === "string" ? group["primary-type"] : null,
    artistIds: artistIds.map((id) => id.toLowerCase()),
    digital: Array.isArray(row.media) && row.media.some((m) => m?.format === "Digital Media"),
    barcode: typeof row.barcode === "string" ? row.barcode : null,
  };
}

let blockedUntil = 0;
const batchFlight = createSingleFlight<string, Release[]>();

// Only the specific release MBID establishes edition identity. A group can
// include different masterings, track lists and regional editions.
export async function readEditions(ids: string[], result: Map<string, Release>) {
  if (!ids.length) return [];
  const { rows } = await getDatabasePool().query<Release>(
    `SELECT release_mbid AS id, release_group_mbid AS "groupId", primary_type AS "primaryType",
            artist_mbids AS "artistIds", digital, barcode
       FROM musicbrainz_releases WHERE release_mbid = ANY($1::uuid[])`,
    [ids],
  );
  for (const row of rows) result.set(row.id, row);
  const missing = ids.filter((id) => !result.has(id));
  log.debug("GenreSearch", {
    operation: "release_cache_read",
    requested: ids.length,
    hits: rows.length,
    misses: missing.length,
  });
  return missing;
}

export async function loadMissingEditions(missing: string[], result: Map<string, Release>) {
  if (!missing.length) return;
  const needed = [...missing].sort();
  const query = `reid:(${needed.join(" OR ")})`;
  const rows = await batchFlight(query, async () => {
    if (blockedUntil > Date.now()) throw new UpstreamUnavailableError("musicbrainz", "Release service cooling down");
    log.debug("GenreSearch", { operation: "release_cache_fetch", requested: needed.length });
    const response = await mbFetch(`/release?fmt=json&limit=${needed.length}&query=${encodeURIComponent(query)}`).catch(
      (cause) => {
        throw new UpstreamUnavailableError("musicbrainz", "Release transport failed", cause);
      },
    );
    if (response.status === 503 || response.status === 429)
      blockedUntil = Date.now() + 1000 * Math.max(60, Number(response.headers.get("retry-after")) || 0);
    if (!response.ok) throw new UpstreamUnavailableError("musicbrainz", `Release lookup HTTP ${response.status}`);
    const data = await parseMusicBrainzJson<{ releases: MusicBrainzRelease[] }>(response, "genre editions");
    if (!Array.isArray(data?.releases)) throw new UpstreamUnavailableError("musicbrainz", "Invalid release list");
    // A partial response must leave the other IDs eligible for a later lookup.
    const found = data.releases.map(edition).filter((row): row is Release => !!row && needed.includes(row.id));
    if (found.length) {
      const { rowCount } = await getDatabasePool().query(
        `INSERT INTO musicbrainz_releases (release_mbid, release_group_mbid, primary_type, artist_mbids, digital, barcode)
         SELECT id, "groupId", "primaryType", "artistIds", digital, barcode
           FROM jsonb_to_recordset($1::jsonb) AS r(id uuid, "groupId" uuid, "primaryType" text, "artistIds" uuid[], digital boolean, barcode text)
         ON CONFLICT (release_mbid) DO NOTHING`,
        [JSON.stringify(found)],
      );
      log.debug("GenreSearch", { operation: "release_cache_fill", returned: found.length, stored: rowCount });
    }
    return found;
  });
  for (const row of rows) result.set(row.id, row);
}

// Enrichment is optional and never participates in resolving a user selection.
export function enrichEditions(ids: string[]) {
  if (!ids.length) return;
  setImmediate(() => {
    void enrich(ids).catch((error: unknown) => {
      const upstream = error instanceof UpstreamUnavailableError;
      log.deviation(
        {
          component: "GenreSearch",
          operation: "release_enrichment",
          errorCode: upstream ? "MC-API-0001" : "MC-SYS-0001",
          provider: upstream ? "musicbrainz" : "postgres",
          outcome: "skipped",
        },
        upstream ? error.message : error instanceof Error ? error.name : "unknown",
      );
    });
  });
}

async function enrich(ids: string[]) {
  const known = new Map<string, Release>();
  const missing = await readEditions(ids, known);
  await loadMissingEditions(missing, known);
}
