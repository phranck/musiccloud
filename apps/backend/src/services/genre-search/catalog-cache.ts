import { getDatabasePool } from "../../db/pool.js";
import { log } from "../../lib/infra/logger.js";
import type { Destination, Identity } from "./destinations.js";
import { dedupeBy } from "./list-utils.js";

export function editionKey(t: Pick<Identity, "id" | "releaseId">) {
  return `${t.id}:${t.releaseId}`;
}

// The radio pool changes frequently. Keep its three-minute lifetime across workers.
export async function readRadio(keys: string[], count: number) {
  const { rows } = await getDatabasePool().query<{ key: string; recordings: Identity[] }>(
    `SELECT key, recordings FROM genre_radio_cache
     WHERE key = ANY($1::text[]) AND requested >= $2 AND fetched_at > now() - interval '3 minutes'`,
    [keys, count],
  );
  return new Map(rows.map(({ key, recordings }) => [key, recordings]));
}

// A radio refresh is a sample, not the entire genre. Retain only recent
// verified matches from this same tag and vibe, behind the new selection.
export async function refreshRadio(key: string, count: number, current: Identity[]) {
  if (!current.length) return current;
  const { rows } = await getDatabasePool().query<{ recording: Identity }>(
    `SELECT recording FROM genre_radio_cache AS radio
     CROSS JOIN LATERAL jsonb_array_elements(radio.recordings) WITH ORDINALITY AS item(recording, position)
     JOIN genre_deezer_matches AS d ON d.recording_mbid = (recording->>'id')::uuid
       AND d.release_mbid = (recording->>'releaseId')::uuid
     WHERE radio.key = $1 AND d.fetched_at > now() - interval '1 day'
     ORDER BY position LIMIT $2`,
    [key, count],
  );
  const recordings = dedupeBy([...current, ...rows.map((r) => r.recording)], (t) => t.id);
  await getDatabasePool().query(
    `INSERT INTO genre_radio_cache (key, requested, recordings) VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (key) DO UPDATE SET requested = EXCLUDED.requested,
       recordings = EXCLUDED.recordings, fetched_at = EXCLUDED.fetched_at
     WHERE genre_radio_cache.requested < EXCLUDED.requested
        OR genre_radio_cache.fetched_at <= now() - interval '3 minutes'`,
    [key, count, JSON.stringify(recordings)],
  );
  return recordings;
}

export async function readMatches(hits: Identity[]) {
  const matches = new Map<string, Destination>();
  if (!hits.length) return matches;
  const { rows } = await getDatabasePool().query<{ id: string; releaseId: string; destination: Destination }>(
    `SELECT recording_mbid AS id, release_mbid AS "releaseId", destination FROM genre_deezer_matches
     JOIN unnest($1::uuid[], $2::uuid[]) AS candidates(recording_mbid, release_mbid)
     USING (recording_mbid, release_mbid)`,
    [hits.map((t) => t.id), hits.map((t) => t.releaseId)],
  );
  for (const row of rows) matches.set(editionKey(row), row.destination);
  log.debug("GenreSearch", { operation: "genre_deezer_cache", requested: hits.length, hits: matches.size });
  return matches;
}

export async function rememberMatches(matches: { id: string; releaseId: string; destination: Destination }[]) {
  if (!matches.length) return;
  await getDatabasePool().query(
    `INSERT INTO genre_deezer_matches (recording_mbid, release_mbid, destination)
     SELECT id, "releaseId", destination FROM jsonb_to_recordset($1::jsonb)
       AS r(id uuid, "releaseId" uuid, destination jsonb)
     ON CONFLICT (recording_mbid, release_mbid) DO UPDATE
       SET destination = EXCLUDED.destination, fetched_at = EXCLUDED.fetched_at
       WHERE genre_deezer_matches.destination IS DISTINCT FROM EXCLUDED.destination`,
    [JSON.stringify(matches)],
  );
}
