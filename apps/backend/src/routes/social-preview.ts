import { SOCIAL_PREVIEW, socialPreviewPath } from "@musiccloud/shared";
import type { FastifyInstance } from "fastify";
import { shareCodeSchema } from "../docs/public-response-schema.js";
import { replyWithApiError } from "../lib/infra/api-error-handler.js";
import { createPreviewService } from "../services/social-preview/index.js";

/** Public site asset, separate from the audio preview and share request accounting. */
export default async function socialPreviewRoutes(app: FastifyInstance) {
  const getPreview = createPreviewService();
  app.get<{ Params: { shortId: string } }>(
    socialPreviewPath(":shortId"),
    {
      schema: {
        hide: true,
        params: {
          type: "object",
          required: ["shortId"],
          properties: { shortId: shareCodeSchema("Public share code.") },
        },
      },
    },
    async (request, reply) => {
      const preview = await getPreview(request.params.shortId, request.id);
      if (!preview) return replyWithApiError(reply, "MC-RES-0003");
      const remaining = Math.floor((preview.expires - Date.now()) / 1000);
      return reply
        .header("Cache-Control", remaining > 0 ? `public, max-age=${remaining}` : "no-store")
        .type(SOCIAL_PREVIEW.mime)
        .send(preview.jpeg);
    },
  );
}
