import { getActiveAdapters } from "../index.js";
import type { ServiceAdapter } from "../types.js";

/**
 * Spotify can identify an explicit URL or match a destination for an already
 * identified entity. It cannot supply discovery results or enrichment fields.
 * Apply the same rule to fresh matches, cache gap fills and late results.
 */
export function canSupplyMetadata(adapter: Pick<ServiceAdapter, "id">): boolean {
  return adapter.id !== "spotify";
}

/** Keep registry order and credential checks for all discovery entry points. */
export async function getDiscoveryAdapters(): Promise<readonly ServiceAdapter[]> {
  return (await getActiveAdapters()).filter(canSupplyMetadata);
}
