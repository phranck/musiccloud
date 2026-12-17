import { ID_PATTERN, SHORT_ID_MAX_LENGTH, visitorAddress } from "@musiccloud/shared";
import type { APIRoute } from "astro";
import { fetchSocialPreview } from "@/api/client";
import { badRequestResponse, relayImage } from "@/api/proxy-response";

export const prerender = false;

/** Only a share code crosses the proxy. The backend owns the artwork address. */
export const GET: APIRoute = ({ params, request, clientAddress }) => {
  const { shortId } = params;
  if (!shortId || shortId.length > SHORT_ID_MAX_LENGTH || !ID_PATTERN.test(shortId)) return badRequestResponse();
  return relayImage(fetchSocialPreview(shortId, visitorAddress({ request, clientAddress })), "social_preview_proxy");
};
