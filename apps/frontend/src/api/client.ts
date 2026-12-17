import {
  type ApiErrorResponse,
  CORRELATION_ID_HEADER,
  createApiErrorBody,
  DESIGN_TOKENS_DEFAULTS,
  type DesignTokens,
  ENDPOINTS,
  ERROR_CODE_REGISTRY,
  type JamendoAudioFormat,
  MC_ERROR_CODE_PATTERN,
  type McErrorCode,
  type NavId,
  type NavItem,
  type PublicContentPage,
  type PublicContentPageStub,
  parseApiErrorResponse,
  parseDesignTokens,
  type SharePageResponse,
  type SupportPromptPayload,
  socialPreviewPath,
} from "@musiccloud/shared";
import { errorCauseName, logIncident } from "./incident-log";

/** The `component` of every incident this client logs. */
const BACKEND_CLIENT_COMPONENT = "BackendClient";

/** The `operation` of a backend request that failed before an answer arrived. */
const BACKEND_REQUEST_OPERATION = "backend_request";

export type BackendFetchResult<T> =
  | { kind: "success"; data: T }
  | { kind: "not-found"; error: ApiErrorResponse; statusCode: 404 }
  | { kind: "error"; error: ApiErrorResponse; statusCode: number };

const BACKEND_URL: string = (() => {
  const value = (import.meta.env.BACKEND_URL as string | undefined)?.trim() || process.env.BACKEND_URL?.trim();
  if (!value) {
    throw new Error(
      "Missing BACKEND_URL. Set it in the runtime environment. .env.local is only for local development.",
    );
  }
  return value;
})();
const INTERNAL_API_KEY = (import.meta.env.INTERNAL_API_KEY as string | undefined) ?? process.env.INTERNAL_API_KEY ?? "";

function backendUrl(path: string): string {
  return `${BACKEND_URL}${path}`;
}

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 5000): Promise<Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

function internalHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(INTERNAL_API_KEY ? { "X-API-Key": INTERNAL_API_KEY } : {}),
    ...extra,
  };
}

/**
 * Build X-Forwarded-For extras for backend calls. Every backend call passes
 * one, because the backend's limiters are keyed by address: without it a call
 * counts against the frontend container's own address, so the per-route
 * limiters and the global 300-per-minute limit in `server.ts` would count every
 * visitor's genre tiles, navigation and examples against one shared budget.
 * Pass `visitorAddress(Astro)` (or the equivalent in API endpoints) so the
 * backend buckets per real user.
 *
 * This is the canonical helper for a project-wide rule: any SSR proxy or
 * fetch that re-issues a request must forward the visitor IP, or downstream
 * IP consumers (rate limiter, analytics geo, …) see the pod IP.
 */
function forwardedForExtra(clientIp: string | undefined): Record<string, string> | undefined {
  return clientIp ? { "X-Forwarded-For": clientIp } : undefined;
}

const APPLE_MUSIC_STOREFRONT_FORWARD_HEADERS = [
  "cf-ipcountry",
  "x-vercel-ip-country",
  "cloudfront-viewer-country",
  "x-country-code",
  "x-geo-country",
] as const;

/**
 * Forward only the region signals needed for Apple Music storefront filtering.
 *
 * The backend share route cannot infer the viewer's Apple Music region from
 * an internal Astro SSR request unless the BFF forwards it. We intentionally
 * keep this allow-list tiny: Accept-Language helps local/dev and direct
 * browser traffic (`de-AT` -> `at`), while the country headers cover common
 * CDN/proxy deployments. This value selects the Apple Music storefront only;
 * it never selects UI copy. Cookies, auth headers, and arbitrary browser
 * headers must not be copied into backend-internal calls.
 */
function appleMusicStorefrontExtra(requestHeaders?: Headers): Record<string, string> | undefined {
  if (!requestHeaders) return undefined;

  const out: Record<string, string> = {};
  const acceptLanguage = requestHeaders.get("accept-language");
  if (acceptLanguage) out["Accept-Language"] = acceptLanguage;

  for (const name of APPLE_MUSIC_STOREFRONT_FORWARD_HEADERS) {
    const value = requestHeaders.get(name);
    if (value) out[name] = value;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

function shareRequestExtra(
  clientIp: string | undefined,
  requestHeaders: Headers | undefined,
): Record<string, string> | undefined {
  const out = {
    ...(forwardedForExtra(clientIp) ?? {}),
    ...(appleMusicStorefrontExtra(requestHeaders) ?? {}),
  };

  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * How long the site waits for a refreshed share preview: 15 seconds, since the
 * backend may ask Deezer for a fresh preview address first.
 */
const SHARE_PREVIEW_FETCH_TIMEOUT_MS = 15000;

/**
 * Refresh an expired Deezer preview URL for a share, for the Astro proxy at
 * `pages/api/share-preview/[shortId].ts`.
 *
 * @param shortId - The share's short id.
 * @param clientIp - The visitor's address, forwarded for the backend's rate limit.
 * @returns The backend's response, unread: `{ previewUrl }` with `null` when no
 *   preview can be produced, the backend's error envelope for a refusal, or
 *   the error envelope of {@link forwardToBackend} when the backend did not
 *   answer, so "no preview" stays apart from "refresh failed".
 */
export async function fetchSharePreview(shortId: string, clientIp?: string): Promise<Response> {
  return forwardToBackend(
    backendUrl(ENDPOINTS.v1.sharePreview(shortId)),
    { headers: internalHeaders(forwardedForExtra(clientIp)) },
    SHARE_PREVIEW_FETCH_TIMEOUT_MS,
  );
}

/** Stream a CC track's audio from the backend `ccAudio` proxy. Returns the raw
 *  upstream Response (status + headers + body stream) so the Astro handler can
 *  relay it same-origin, passing the visitor's `Range` header through for seeks,
 *  or the error envelope of {@link forwardToBackend} when the backend is unreachable.
 *  An optional `format` selects the Jamendo delivery format; omitted lets the
 *  backend apply its default. No timeout — audio streams are long-lived. */
export async function fetchCcAudio(
  jamendoId: string,
  range: string | null,
  clientIp?: string,
  format?: JamendoAudioFormat,
): Promise<Response> {
  const headers: Record<string, string> = {
    ...(INTERNAL_API_KEY ? { "X-API-Key": INTERNAL_API_KEY } : {}),
    ...(range ? { Range: range } : {}),
    ...(clientIp ? { "X-Forwarded-For": clientIp } : {}),
  };
  return forwardToBackend(backendUrl(ENDPOINTS.v1.ccAudio(jamendoId, format)), { headers });
}

/** Fetch a CC track's audio from the backend `ccDownload` proxy as a named
 *  attachment. Returns the raw upstream Response so the Astro handler can relay
 *  the body + `Content-Disposition` / `Content-Type` headers same-origin, or the
 *  error envelope of {@link forwardToBackend} when the backend is unreachable. An
 *  optional `format` selects the Jamendo delivery format. */
export async function fetchCcDownload(
  jamendoId: string,
  clientIp?: string,
  format?: JamendoAudioFormat,
): Promise<Response> {
  const headers: Record<string, string> = {
    ...(INTERNAL_API_KEY ? { "X-API-Key": INTERNAL_API_KEY } : {}),
    ...(clientIp ? { "X-Forwarded-For": clientIp } : {}),
  };
  return forwardToBackend(backendUrl(ENDPOINTS.v1.ccDownload(jamendoId, format)), { headers });
}

/** Request the social JPEG by share code. A cold render may need to download the cover first. */
export async function fetchSocialPreview(shortId: string, clientIp?: string): Promise<Response> {
  return forwardToBackend(
    backendUrl(socialPreviewPath(shortId)),
    { headers: internalHeaders(forwardedForExtra(clientIp)) },
    10000,
  );
}

/** Fetch share page data (track or album) by shortId from the backend. */
export async function fetchShareData(
  shortId: string,
  clientIp?: string,
  requestHeaders?: Headers,
  correlationId?: string,
): Promise<BackendFetchResult<SharePageResponse>> {
  try {
    const correlationHeader: Record<string, string> = correlationId ? { [CORRELATION_ID_HEADER]: correlationId } : {};
    const res = await fetchWithTimeout(
      backendUrl(ENDPOINTS.v1.share(shortId)),
      {
        headers: internalHeaders({ ...shareRequestExtra(clientIp, requestHeaders), ...correlationHeader }),
        cache: "no-store",
      },
      // CC shares are mirrored live from Jamendo (several throttled API calls per
      // open), so their SSR routinely takes a few seconds — well past a 5s budget
      // under any Jamendo latency. The caller turns a null into a /404 redirect,
      // so a too-tight timeout shows a spurious "not found" for a valid CC track.
      // Commercial shares resolve from the DB in ~20ms, so the wider budget never
      // bites them.
      20000,
    );
    if (!res.ok) return backendFailureResult(res);
    return { kind: "success", data: (await res.json()) as SharePageResponse };
  } catch (error) {
    return transportFailureResult(error);
  }
}

/**
 * Turns a backend error response into the public error envelope for the page.
 *
 * A body that names an `MC-…` code and carries a message passes through as the
 * backend sent it. Anything less, such as a gateway's error page, is built from
 * the registry under the code the body named, or under `MC-RES-0003` for a 404
 * and `MC-SYS-0001` otherwise, so the page always has a code and an error ID.
 *
 * @param response - The backend's response with a status of 400 or above.
 * @returns `not-found` for a 404 and `error` for anything else.
 */
async function backendFailureResult(response: Response): Promise<BackendFetchResult<never>> {
  const body = parseApiErrorResponse(await response.json().catch(() => null));
  const namedCode =
    body.error !== undefined && MC_ERROR_CODE_PATTERN.test(body.error) ? (body.error as McErrorCode) : undefined;
  const errorId = body.errorId ?? crypto.randomUUID();
  const error: ApiErrorResponse =
    namedCode && body.message !== undefined
      ? { error: namedCode, errorId, message: body.message, ...(body.context ? { context: body.context } : {}) }
      : createApiErrorBody(namedCode ?? (response.status === 404 ? "MC-RES-0003" : "MC-SYS-0001"), {
          errorId,
          context: body.context,
        });

  return response.status === 404
    ? { kind: "not-found", error, statusCode: 404 }
    : { kind: "error", error, statusCode: response.status };
}

/**
 * Plain reasons for the transport failures Node reports by a stable code.
 *
 * Only codes whose meaning is unambiguous appear here, because the text is
 * shown to a visitor and a guess is worse than saying nothing. None of them
 * discloses anything internal: they describe the shape of the failure, not the
 * address, the port, or the certificate involved.
 */
const TRANSPORT_FAILURE_REASONS: Record<string, string> = {
  ECONNREFUSED: "The service refused the connection.",
  ECONNRESET: "The connection was closed before the response arrived.",
  ENOTFOUND: "The service address could not be resolved.",
  EAI_AGAIN: "The service address could not be resolved.",
  EHOSTUNREACH: "The service could not be reached over the network.",
  ENETUNREACH: "The service could not be reached over the network.",
  ETIMEDOUT: "The connection timed out.",
  EPIPE: "The connection broke while the request was in flight.",
  CERT_HAS_EXPIRED: "The service presented an expired certificate.",
  DEPTH_ZERO_SELF_SIGNED_CERT: "The service presented a certificate that could not be verified.",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "The service presented a certificate that could not be verified.",
};

/**
 * Reads the stable failure code Node attaches to a rejected fetch.
 *
 * `fetch` rejects with a `TypeError: fetch failed` whose `cause` carries the
 * underlying system error, so the reason is one level down rather than in the
 * message.
 */
function transportFailureCode(error: unknown): string | undefined {
  const cause = (error as { cause?: unknown })?.cause;
  const code = (cause as { code?: unknown })?.code;
  return typeof code === "string" ? code : undefined;
}

function transportFailureResult(error: unknown): Extract<BackendFetchResult<never>, { kind: "error" }> {
  const timedOut = error instanceof Error && error.name === "AbortError";
  const failureCode = transportFailureCode(error);
  const reason = failureCode ? TRANSPORT_FAILURE_REASONS[failureCode] : undefined;
  const code = timedOut ? "MC-API-0005" : "MC-SYS-0002";
  const errorId = crypto.randomUUID();
  // A recognised reason follows the registry sentence, so the visitor learns
  // the shape of the failure and the message still ends with its code.
  const body = createApiErrorBody(code, {
    errorId,
    overrideMessage: reason && !timedOut ? `${ERROR_CODE_REGISTRY[code].userMessage} ${reason}` : undefined,
  });

  // Without this the id shown to the visitor exists only on their screen, so a
  // reported incident has nothing to look up. The cause is logged here and only
  // its recognised shape reaches the message.
  logIncident({
    component: BACKEND_CLIENT_COMPONENT,
    errorCode: code,
    errorId,
    operation: BACKEND_REQUEST_OPERATION,
    outcome: timedOut ? "timed_out" : "transport_failed",
    cause: failureCode ?? errorCauseName(error),
  });

  return { kind: "error", statusCode: timedOut ? 504 : 503, error: body };
}

/**
 * Relays a browser request to the backend for an Astro route, and answers a
 * forward that fails before the backend replies with the public error envelope.
 *
 * The routes under `pages/api` hand the returned `Response` to the browser, so
 * a rejection here would escape them as an unhandled error and the visitor
 * would see a failure with no `MC-*` code and no error ID to quote. A forward
 * that runs out of time becomes `504` with `MC-API-0005`, one that cannot
 * connect becomes `503` with `MC-SYS-0002`, both logged with the error ID by
 * {@link transportFailureResult}. A reply from the backend, whatever its
 * status, is returned unchanged.
 *
 * @param url - The backend URL to request.
 * @param options - Request options; the timeout signal is added when `timeoutMs` is set.
 * @param timeoutMs - Abort budget in milliseconds, or `undefined` for a
 *   long-lived stream such as audio that must not be cut off.
 * @returns The backend's response, or a JSON error envelope when none arrived.
 */
async function forwardToBackend(url: string, options: RequestInit, timeoutMs?: number): Promise<Response> {
  try {
    return timeoutMs === undefined ? await fetch(url, options) : await fetchWithTimeout(url, options, timeoutMs);
  } catch (error) {
    const failure = transportFailureResult(error);
    return new Response(JSON.stringify(failure.error), {
      status: failure.statusCode,
      headers: { "Content-Type": "application/json" },
    });
  }
}

/** Forward a resolve request to the backend. */
export async function resolveTrack(
  body: { query?: string; selectedCandidate?: string },
  clientIp?: string,
  origin?: string,
): Promise<Response> {
  const extra: Record<string, string> = {};
  if (clientIp) extra["X-Forwarded-For"] = clientIp;
  if (origin) extra.Origin = origin;
  return forwardToBackend(
    backendUrl(ENDPOINTS.v1.resolve),
    {
      method: "POST",
      headers: internalHeaders(Object.keys(extra).length > 0 ? extra : undefined),
      body: JSON.stringify(body),
    },
    15000,
  );
}

/**
 * Forward a Creative Commons resolve request to the backend CC resolve endpoint.
 *
 * Exact clone of {@link resolveTrack} but targets `ENDPOINTS.v1.ccResolve`
 * (`/api/v1/cc/resolve`). Separated so the CC and commercial resolve paths
 * are independently typeable and do not accidentally cross-call each other
 * when the mode-aware hook switches endpoints.
 *
 * @param body - Resolve payload: either a free-text `query` or a
 *   `selectedCandidate` short-ID picked from a disambiguation list.
 * @param clientIp - The real visitor IP forwarded as `X-Forwarded-For` so
 *   the backend rate-limiter buckets per user rather than per frontend pod.
 *   Pass `visitorAddress(Astro)` from the proxy handler.
 * @param origin - The `Origin` header from the incoming browser request,
 *   forwarded for CORS audit on the backend side.
 * @returns The raw `Response` from the backend, or the error envelope of
 *   {@link forwardToBackend} when none arrived. The caller (Astro proxy) is
 *   responsible for streaming the body and propagating status / headers.
 */
export async function resolveCcTrack(
  body: { query?: string; selectedCandidate?: string },
  clientIp?: string,
  origin?: string,
): Promise<Response> {
  const extra: Record<string, string> = {};
  if (clientIp) extra["X-Forwarded-For"] = clientIp;
  if (origin) extra.Origin = origin;
  return forwardToBackend(
    backendUrl(ENDPOINTS.v1.ccResolve),
    {
      method: "POST",
      headers: internalHeaders(Object.keys(extra).length > 0 ? extra : undefined),
      body: JSON.stringify(body),
    },
    15000,
  );
}

/**
 * Fetch a procedurally generated genre artwork from the backend. Returns
 * the raw `Response` so the Astro proxy can stream the JPEG body straight
 * through to the browser with the upstream headers intact (Content-Type,
 * Cache-Control). Cold-path generation can take a few seconds, so the
 * timeout is generous — on a cache purge the browser kicks off ~250
 * parallel tile requests and Jimp-based rendering is CPU-bound, so
 * under contention a single tile can legitimately wait well past 15 s
 * for its turn on the event loop. When no answer arrives, the error envelope
 * of {@link forwardToBackend} is returned instead.
 */
export async function fetchGenreArtwork(genreKey: string, clientIp?: string): Promise<Response> {
  return forwardToBackend(
    backendUrl(ENDPOINTS.v1.genreArtwork(genreKey)),
    { headers: internalHeaders(forwardedForExtra(clientIp)) },
    60000,
  );
}

/**
 * How long the site waits for a sponsor's picture, the sponsors list, a
 * sponsorship request or the support prompts: 5 seconds, since each reads or
 * writes a few stored rows without anything fetched elsewhere.
 */
const SPONSORING_FETCH_TIMEOUT_MS = 5000;

/**
 * Fetch a sponsor's stored picture from the backend, so the Astro proxy can
 * serve it from the site's own origin with the upstream headers intact.
 *
 * @param avatarId - The picture's id, the SHA-256 of its bytes.
 * @param clientIp - The visitor's address, forwarded for the backend's rate limit.
 * @returns The backend's response, unread, or the error envelope of
 *   {@link forwardToBackend} when the backend did not answer.
 */
export async function fetchSponsorAvatar(avatarId: string, clientIp?: string): Promise<Response> {
  return forwardToBackend(
    backendUrl(ENDPOINTS.v1.sponsorAvatar(avatarId)),
    { headers: internalHeaders(forwardedForExtra(clientIp)) },
    SPONSORING_FETCH_TIMEOUT_MS,
  );
}

/**
 * Fetch the current sponsors and the year's figures from the backend, so the
 * Astro proxy can serve them to the sponsor wall from the site's own origin.
 *
 * @param clientIp - The visitor's address, forwarded for the backend's rate limit.
 * @returns The backend's response, unread, or the error envelope of
 *   {@link forwardToBackend} when the backend did not answer.
 */
export async function fetchSponsors(clientIp?: string): Promise<Response> {
  return forwardToBackend(
    backendUrl(ENDPOINTS.v1.sponsors),
    { headers: internalHeaders(forwardedForExtra(clientIp)) },
    SPONSORING_FETCH_TIMEOUT_MS,
  );
}

/**
 * Fetch the support prompts that may be shown today and the limits that bound
 * them, for the SSR of the landing page and the share page.
 *
 * @param clientIp - The visitor's address, forwarded for the backend's rate limit.
 * @returns The payload as the backend sent it.
 * @throws Error when the backend did not answer or answered with an error,
 *   so the caller can decide what an unreachable backend means for its page.
 */
export async function fetchSupportPrompts(clientIp?: string): Promise<SupportPromptPayload> {
  const res = await fetchWithTimeout(
    backendUrl(ENDPOINTS.v1.supportPrompts),
    { headers: internalHeaders(forwardedForExtra(clientIp)) },
    SPONSORING_FETCH_TIMEOUT_MS,
  );
  if (!res.ok) throw new Error(`support-prompts responded ${res.status}`);
  return (await res.json()) as SupportPromptPayload;
}

/**
 * Forward a sponsorship request to the backend, so it issues a payment
 * reference for it, for the Astro proxy at `pages/api/sponsorships.ts`.
 *
 * The body is passed on as the visitor sent it, because the backend is the side
 * that validates it. The visitor's address goes with it, because the backend
 * allows five requests an hour per address and the count has to follow the
 * visitor rather than the frontend container.
 *
 * @param body - The request body, already bounded by the proxy.
 * @param clientIp - The visitor's address, forwarded as `X-Forwarded-For`.
 * @returns The backend's response, unread, or the error envelope of
 *   {@link forwardToBackend} when the backend did not answer.
 */
export async function createSponsorshipRequest(body: string, clientIp?: string): Promise<Response> {
  return forwardToBackend(
    backendUrl(ENDPOINTS.v1.sponsorships),
    { method: "POST", headers: internalHeaders(forwardedForExtra(clientIp)), body },
    SPONSORING_FETCH_TIMEOUT_MS,
  );
}

/**
 * Forward a correction of a sponsorship request to the backend, for the Astro
 * proxy at `pages/api/sponsorships/[reference].ts`. The reference stays the
 * one the visitor was given, because it may already stand in a banking app.
 *
 * @param reference - The reference, already normalized by the proxy.
 * @param body - The request body, already bounded by the proxy.
 * @param clientIp - The visitor's address, forwarded as `X-Forwarded-For`.
 * @returns The backend's response, unread, or the error envelope of
 *   {@link forwardToBackend} when the backend did not answer.
 */
export async function updateSponsorshipRequest(reference: string, body: string, clientIp?: string): Promise<Response> {
  return forwardToBackend(
    backendUrl(ENDPOINTS.v1.sponsorshipDetail(reference)),
    { method: "PUT", headers: internalHeaders(forwardedForExtra(clientIp)), body },
    SPONSORING_FETCH_TIMEOUT_MS,
  );
}

/**
 * Fetch a stored email image asset's bytes from the backend by id (MC-079).
 *
 * The backend is not publicly exposed; every backend route reachable from the
 * public domain is proxied by an Astro route (see
 * `pages/api/admin/email-assets/[id].ts`). Sent emails embed
 * `${PUBLIC_URL}/api/admin/email-assets/:id` as absolute image URLs, so the
 * public domain must serve those bytes — this is the fetcher behind that
 * proxy. Returns the raw `Response` so the proxy can stream the image body
 * through with the upstream headers (Content-Type, immutable Cache-Control)
 * intact.
 *
 * @param id - the `email_assets.id` to fetch.
 * @returns the raw upstream `Response`.
 */
export async function fetchEmailAsset(id: string, clientIp?: string): Promise<Response> {
  return fetchWithTimeout(
    backendUrl(ENDPOINTS.admin.emailAssets.detail(id)),
    { headers: internalHeaders(forwardedForExtra(clientIp)) },
    15000,
  );
}

/**
 * Fetch a procedurally generated Creative-Commons genre artwork from the
 * backend. Clone of {@link fetchGenreArtwork} targeting the CC route
 * (`ENDPOINTS.v1.ccGenreArtwork`), whose cover is Jamendo-sourced so the CC
 * path never touches Last.fm. Returns the raw `Response` so the Astro proxy can
 * stream the JPEG body straight through with the upstream headers intact
 * (Content-Type, Cache-Control). The timeout is generous for the same reason as
 * the commercial route: a cache purge fans out many parallel tile requests and
 * Jimp-based rendering is CPU-bound, so a single tile can legitimately wait past
 * 15 s for its turn on the event loop. When no answer arrives, the error
 * envelope of {@link forwardToBackend} is returned instead.
 */
export async function fetchCcGenreArtwork(genreKey: string, clientIp?: string): Promise<Response> {
  return forwardToBackend(
    backendUrl(ENDPOINTS.v1.ccGenreArtwork(genreKey)),
    { headers: internalHeaders(forwardedForExtra(clientIp)) },
    60000,
  );
}

/** Fetch a random short ID from the backend for the landing page example teaser. */
export async function fetchRandomExample(clientIp?: string): Promise<{ shortId: string } | null> {
  try {
    const res = await fetchWithTimeout(
      backendUrl(ENDPOINTS.v1.randomExample),
      { headers: internalHeaders(forwardedForExtra(clientIp)) },
      3000,
    );
    if (!res.ok) return null;
    return res.json() as Promise<{ shortId: string }>;
  } catch {
    return null;
  }
}

/** Fetch a random CC track short ID for the landing page example teaser in CC mode. */
export async function fetchCcRandomExample(clientIp?: string): Promise<{ shortId: string } | null> {
  try {
    const res = await fetchWithTimeout(
      backendUrl(ENDPOINTS.v1.ccRandomExample),
      { headers: internalHeaders(forwardedForExtra(clientIp)) },
      3000,
    );
    if (!res.ok) return null;
    return res.json() as Promise<{ shortId: string }>;
  } catch {
    return null;
  }
}

/**
 * In-process TTL cache for the design tokens. The BFF has no cache layer and
 * `output: "server"` re-runs SSR on every request, so without this each render
 * would cost a backend database read and count against the visitor's
 * `apiRateLimiter` bucket (see {@link forwardedForExtra}). One fetch per TTL
 * window across all renders is plenty — tokens change only on an admin save.
 *
 * Dev: the TTL is 0 so a dashboard save shows on the very next reload, with no
 * server restart. Production keeps the 60s window for the pool/rate-limit budget.
 */
let designTokensCache: { tokens: DesignTokens; expiresAt: number } | null = null;
const DESIGN_TOKENS_TTL_MS = import.meta.env.DEV ? 0 : 60_000;

/**
 * Fetch the site's validated design tokens for SSR `:root` seeding. Cached
 * in-process for {@link DESIGN_TOKENS_TTL_MS}. The backend already validates the
 * blob, but the response is re-run through `parseDesignTokens` here (idempotent)
 * so every value emitted into the inline `<style>` is guaranteed
 * CSS-injection-safe regardless of transport. Falls back to the last good cache,
 * then to the canonical defaults, on any error — SSR never throws on this path.
 */
export async function fetchDesignTokens(clientIp?: string): Promise<DesignTokens> {
  const now = Date.now();
  if (designTokensCache && designTokensCache.expiresAt > now) return designTokensCache.tokens;
  try {
    const res = await fetchWithTimeout(
      backendUrl(ENDPOINTS.v1.siteSettings.designTokens),
      { headers: internalHeaders(forwardedForExtra(clientIp)) },
      5000,
    );
    if (!res.ok) throw new Error(`design-tokens responded ${res.status}`);
    const { tokens } = parseDesignTokens(await res.json());
    designTokensCache = { tokens, expiresAt: now + DESIGN_TOKENS_TTL_MS };
    return tokens;
  } catch {
    const tokens = designTokensCache?.tokens ?? DESIGN_TOKENS_DEFAULTS;
    // Cache the fallback for the TTL too so a backend blip doesn't re-hit every render.
    designTokensCache = { tokens, expiresAt: now + DESIGN_TOKENS_TTL_MS };
    return tokens;
  }
}

/** Fetch the public navigation items for header or footer. SSR-safe; returns [] on failure. */
export async function fetchNavigation(navId: NavId, clientIp?: string): Promise<NavItem[]> {
  const now = Date.now();
  const cached = navigationCache.get(navId);
  if (cached && cached.expiresAt > now) return cached.items;
  try {
    const res = await fetchWithTimeout(
      backendUrl(ENDPOINTS.v1.nav(navId)),
      { headers: internalHeaders(forwardedForExtra(clientIp)) },
      5000,
    );
    if (!res.ok) throw new Error(`navigation responded ${res.status}`);
    const items = (await res.json()) as NavItem[];
    navigationCache.set(navId, { items, expiresAt: now + NAVIGATION_TTL_MS });
    return items;
  } catch {
    // A failure keeps serving the last good items for another window. With none
    // to fall back on it answers empty without caching, so the next render asks
    // again instead of rendering an empty navigation for the whole window.
    if (!cached) return [];
    navigationCache.set(navId, { items: cached.items, expiresAt: now + NAVIGATION_TTL_MS });
    return cached.items;
  }
}

/**
 * In-process TTL cache for the header and footer navigation, for the same
 * reason as {@link designTokensCache}: every SSR render of every page asks for
 * it, and it changes only when an editor saves the navigation. Dev uses a zero
 * TTL so an edit shows on the next reload.
 */
const navigationCache = new Map<NavId, { items: NavItem[]; expiresAt: number }>();
const NAVIGATION_TTL_MS = import.meta.env.DEV ? 0 : 60_000;

/** Fetch a single published content page by slug, with server-rendered HTML. */
export async function fetchPublicContentPage(
  slug: string,
  clientIp?: string,
): Promise<BackendFetchResult<PublicContentPage>> {
  try {
    const res = await fetchWithTimeout(
      backendUrl(ENDPOINTS.v1.content.detail(slug)),
      { headers: internalHeaders(forwardedForExtra(clientIp)) },
      5000,
    );
    if (!res.ok) return backendFailureResult(res);
    return { kind: "success", data: (await res.json()) as PublicContentPage };
  } catch (error) {
    return transportFailureResult(error);
  }
}

/**
 * The content pages published on the site, as the sitemap lists them.
 *
 * @param clientIp - The visitor's address, forwarded so the backend's rate
 *   limit counts the visitor rather than this server.
 * @returns Each page's slug and title, or `null` when the backend did not
 *   answer with a list, so the caller can refuse rather than publish a sitemap
 *   that has lost every page.
 */
export async function fetchPublishedContentPages(clientIp?: string): Promise<PublicContentPageStub[] | null> {
  try {
    const res = await fetchWithTimeout(
      backendUrl(ENDPOINTS.v1.content.list),
      { headers: internalHeaders(forwardedForExtra(clientIp)) },
      5000,
    );
    if (!res.ok) return null;
    return (await res.json()) as PublicContentPageStub[];
  } catch {
    return null;
  }
}

/**
 * Fetch artist-info aggregate (profile, top tracks, events and similar
 * artists). `artistEntityId` selects an exact normalized artist identity when
 * available. Returns the raw `Response` so the Astro proxy at
 * `pages/api/artist-info.ts` can stream the JSON body straight through
 * with the upstream status, or the error envelope of {@link forwardToBackend}
 * when the backend did not answer. The backend route is rate-limited by the
 * shared `apiRateLimiter` bucket; passing `clientIp` keeps the bucket
 * per-user.
 */
export async function fetchArtistInfo(
  name: string,
  region: string | undefined,
  clientIp?: string,
  context?: { artistEntityId?: string; shortId?: string; refresh?: "profile" },
): Promise<Response> {
  const params = new URLSearchParams();
  if (name) params.set("name", name);
  if (region) params.set("region", region);
  if (context?.shortId) params.set("shortId", context.shortId);
  if (context?.artistEntityId) params.set("artistEntityId", context.artistEntityId);
  if (context?.refresh) params.set("refresh", context.refresh);
  return forwardToBackend(
    `${backendUrl(ENDPOINTS.v1.artistInfo)}?${params.toString()}`,
    { headers: internalHeaders(forwardedForExtra(clientIp)) },
    10000,
  );
}

/** Forward a CC artist-column request to the backend `ccArtistInfo` endpoint
 *  (Jamendo top + similar tracks + profile). The CC share page loads this async
 *  after the core card renders, so the budget covers the ~4 throttled calls. */
export async function fetchCcArtistInfo(
  jamendoArtistId: string,
  artistName: string,
  clientIp?: string,
): Promise<Response> {
  const params = new URLSearchParams({ jamendoArtistId, artistName });
  return forwardToBackend(
    `${backendUrl(ENDPOINTS.v1.ccArtistInfo)}?${params.toString()}`,
    { headers: internalHeaders(forwardedForExtra(clientIp)) },
    20000,
  );
}

/** Forward a CC Bandcamp-presence request to the backend `ccBandcamp` endpoint.
 *  Loaded async by the CC share page after the core card renders; the budget
 *  covers the backend's (cached, timeout-bounded) fuzzy-search scrape. */
export async function fetchCcBandcamp(jamendoId: string, clientIp?: string): Promise<Response> {
  return forwardToBackend(
    backendUrl(ENDPOINTS.v1.ccBandcamp(jamendoId)),
    { headers: internalHeaders(forwardedForExtra(clientIp)) },
    12000,
  );
}
