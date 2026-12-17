/** Fixed directory illustrations and the legacy procedural artwork endpoint. */
import { ENDPOINTS, ROUTE_TEMPLATES } from "@musiccloud/shared";
import type { FastifyInstance } from "fastify";
import { GLOBAL_REQUESTS_PER_MINUTE, MINUTE_WINDOW_MS } from "../lib/infra/rate-limit-policy.js";
import { genreArtworkCacheControl, genreDisplayName } from "../services/genre-artwork/index.js";
import { getCachedGenreCoverUrl, getGenreCoverUrl } from "../services/genre-search/browse-grid.js";
import { getGenreIllustration, ILLUSTRATION_PREFIX } from "../services/genre-search/genre-directory.js";
import { type GenreArtworkSource, registerGenreArtworkRoute } from "./_shared/genre-artwork-route.js";

/** The commercial family caches its artworks under the bare genre key. */
const COMMERCIAL_CACHE_KEY_PREFIX = "";

/**
 * Finds the cover and the display name of a commercial genre artwork.
 *
 * Reuse category images from the directory and look up a recording cover for other keys.
 *
 * @param genreKey - The normalized genre key.
 * @returns The cover URL, `null` when Deezer has none, and the title-cased key as display name.
 */
async function loadCommercialSource(genreKey: string): Promise<GenreArtworkSource> {
  const coverUrl = getCachedGenreCoverUrl(genreKey) ?? (await getGenreCoverUrl(genreKey));
  return { coverUrl, displayName: genreDisplayName(genreKey) };
}

/**
 * Registers `GET /api/v1/genre-artwork/:genreKey`.
 *
 * @param app - The Fastify instance to register the route on.
 */
export default async function genreArtworkRoutes(app: FastifyInstance) {
  // A single scroll can load more tiles than the shared 300/minute budget.
  // Limit only the immutable, indexed image reads separately from generated covers.
  app.get<{ Params: { id: string } }>(
    `${ENDPOINTS.v1.genreArtwork(ILLUSTRATION_PREFIX)}:id`,
    {
      schema: { hide: true },
      config: { rateLimit: { max: 3 * GLOBAL_REQUESTS_PER_MINUTE, timeWindow: MINUTE_WINDOW_MS } },
    },
    async (request, reply) => {
      const jpeg = await getGenreIllustration(request.params.id);
      if (!jpeg) return reply.code(404).send({ error: "NOT_FOUND", message: "Genre illustration not found." });
      return reply.type("image/jpeg").header("Cache-Control", genreArtworkCacheControl(false)).send(jpeg);
    },
  );

  registerGenreArtworkRoute(app, {
    path: ROUTE_TEMPLATES.v1.genreArtwork,
    summary: "Procedurally generated genre artwork",
    description:
      "Returns a `512×512` JPEG for a normalized genre. A stable generated image is served with `Cache-Control: public, max-age=31536000, immutable`. If source artwork is temporarily unavailable, the endpoint still returns a fallback JPEG with `Cache-Control: no-store`, allowing a later request to retry generation. This route is subject only to the global limit of `300` requests in a rolling `60`-second window per client IP.",
    genreKeyDescription:
      "Genre name from `GenreBrowseResponse.genres[].name`. URL-encode it when inserting it into the path; the endpoint lowercases and normalizes whitespace before validation.",
    okDescription: "Generated, cached, or transient fallback genre artwork as raw JPEG bytes.",
    cacheKeyPrefix: COMMERCIAL_CACHE_KEY_PREFIX,
    loadSource: loadCommercialSource,
  });
}
