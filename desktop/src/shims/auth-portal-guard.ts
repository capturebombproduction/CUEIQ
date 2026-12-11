// A venue's login-page wifi must never sign the app out (desktop 0.1.53, offline
// package Q1b).
//
// auth-js (2.118) signs out BY ITSELF when a token refresh fails in a way it does not
// call retryable AND the access token has really expired - which is every laptop
// opened at a venue the day after it was last online. A network that does not answer
// is retryable (the session stays). But a hall/hotel wifi that is joined and not yet
// "accepted" answers every request itself, often with a 4xx HTML page; auth-js cannot
// parse that as JSON, files it as AuthUnknownError - not retryable - and removes the
// stored session: the offline pass closes and the app lands on /login with no internet.
//
// The real auth server always answers an error in JSON with an error field (probed
// 2026-12-11: a revoked refresh token = 400, content-type application/json, body
// {code, message}). So for /auth/v1/ only: an answer that is not ok and NOT shaped
// like the auth server is turned into a thrown TypeError - exactly what fetch does
// when the network fails - and auth-js keeps the session and tries again on its next
// tick. A real rejection (JSON) passes through untouched: a revoked session still
// signs out, a wrong password still says so. Body shape only: the sb-* headers a real
// answer carries may be hidden from the renderer by CORS.

const AUTH_PATH = "/auth/v1/";
/** An auth request that hears nothing for this long fails like a dead network (hunt 14). A
 *  joined-but-silent venue wifi never answers and auth-js has no clock of its own: a deliberate
 *  Sign out (a token refresh, then /logout) and a sign-in waited on the OS's TCP give-up, attempt
 *  after attempt. A real auth answer takes well under a second. */
export const AUTH_FETCH_TIMEOUT_MS = 10_000;
/** Any one of these in a JSON error body = the auth server (or its gateway) spoke. */
const AUTH_ERROR_FIELDS = ["code", "error_code", "msg", "message", "error", "error_description"];

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** The PATH says auth (never a query string that happens to contain it). */
function isAuthRequest(input: RequestInfo | URL): boolean {
  try {
    return new URL(urlOf(input)).pathname.includes(AUTH_PATH);
  } catch {
    return false;
  }
}

/** Does this (non-ok) answer look like it came from the auth server itself? */
export async function looksLikeAuthServer(res: Response): Promise<boolean> {
  const type = res.headers.get("content-type") ?? "";
  if (!/json/i.test(type)) return false;
  let body: unknown;
  try {
    body = await res.clone().json();
  } catch {
    return false;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return false;
  return AUTH_ERROR_FIELDS.some((f) => f in body);
}

/** The request, failed like a dead network (a TypeError) once AUTH_FETCH_TIMEOUT_MS passes with
 *  no answer - aborted too, and rejected even by a fetch that ignores the abort. A caller's own
 *  signal still aborts it. */
async function withAuthClock(base: typeof fetch, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const clock = new AbortController();
  const own = init?.signal;
  const onOwnAbort = () => clock.abort(own?.reason);
  if (own?.aborted) clock.abort(own.reason);
  else own?.addEventListener("abort", onOwnAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new TypeError(
          `CueIQ: no answer from the sign-in server in ${AUTH_FETCH_TIMEOUT_MS / 1000} s (a joined-but-silent wifi?) - treated as no network`
        )
      );
      clock.abort();
    }, AUTH_FETCH_TIMEOUT_MS);
  });
  try {
    return await Promise.race([base(input, { ...init, signal: clock.signal }), timedOut]);
  } finally {
    clearTimeout(timer);
    own?.removeEventListener("abort", onOwnAbort);
  }
}

/** Wrap a fetch so an auth request answered by something that is not the auth server
 *  (a captive portal) fails like a network error instead of a rejection. */
export function guardAuthFetch(base: typeof fetch): typeof fetch {
  return async (input, init) => {
    if (!isAuthRequest(input)) return base(input, init);
    const res = await withAuthClock(base, input, init);
    if (res.ok) return res;
    if (await looksLikeAuthServer(res)) return res;
    throw new TypeError(
      `CueIQ: HTTP ${res.status} on a sign-in request that did not come from the sign-in server (a venue's login-page wifi?) - treated as no network`
    );
  };
}
