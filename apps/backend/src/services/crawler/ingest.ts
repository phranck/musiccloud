/**
 * @file Crawler ingest — runs one candidate through the existing resolver
 * pipeline and persists via the shared `persistResolution` helper.
 *
 * Persistence reuses the same `persistResolution` core that the route
 * layer calls, so cross-service ID aggregation, MusicBrainz canonicalisation,
 * and per-service preview persistence all happen identically.
 */
import { log } from "../../lib/infra/logger.js";
import { persistResolution } from "../persist-resolution.js";
import { resolveUrl } from "../resolver.js";
import type { Candidate } from "./types.js";

export type IngestStatus = "ingested" | "error";

/** Resolve the exact source URL and persist the result. */
export async function ingestCandidate(c: Candidate): Promise<IngestStatus> {
  try {
    const result = await resolveUrl(c.url);
    await persistResolution(result);
    return "ingested";
  } catch (err) {
    log.error("Crawler", `Ingest failed: ${err instanceof Error ? err.message : String(err)}`);
    return "error";
  }
}
