// A venue's login-page wifi must never sign the app out (offline package Q1b).
// Three layers: the shape test alone, the desktop client really wiring it in, and real
// supabase-js against the smoke backend with a captive portal in front of GoTrue.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient as realCreateClient, type SupabaseClient } from "@supabase/supabase-js";
import { SMOKE_WORLD, startSmokeBackend } from "../../scripts/smoke-backend.mjs";
import { AUTH_FETCH_TIMEOUT_MS, guardAuthFetch, looksLikeAuthServer } from "./auth-portal-guard";

const captured = vi.hoisted(() => ({ options: null as null | { global?: { fetch?: typeof fetch } } }));
vi.mock("@supabase/supabase-js", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@supabase/supabase-js")>();
  return {
    ...mod,
    createClient: (...args: Parameters<typeof mod.createClient>) => {
      captured.options = (args[2] ?? null) as typeof captured.options;
      return mod.createClient(...args);
    },
  };
});

const html = (status: number) =>
  new Response("<!doctype html><h1>Wi-Fi login</h1>", {
    status,
    headers: { "content-type": "text/html" },
  });
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("looksLikeAuthServer — the shape of a real auth answer", () => {
  it.each([
    ["403 HTML (a portal's page)", () => html(403), false],
    ["401 with no body", () => new Response(null, { status: 401 }), false],
    ["400 JSON that is not an object", () => json(400, ["x"]), false],
    ["400 JSON with none of the error fields", () => json(400, { welcome: "guest" }), false],
    ["JSON content-type with an HTML body", () => new Response("<html>", { status: 400, headers: { "content-type": "application/json" } }), false],
    ["400 JSON {code, message} (a revoked refresh token, as probed)", () => json(400, { code: "refresh_token_not_found", message: "Invalid Refresh Token" }), true],
    ["400 JSON {error_code, msg}", () => json(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" }), true],
    ["401 JSON {message} (the gateway's no-API-key answer)", () => json(401, { message: "No API key found in request" }), true],
  ])("%s → %s", async (_name, make, expected) => {
    expect(await looksLikeAuthServer(make())).toBe(expected);
  });

  it("reads a clone - the answer's own body is still there for auth-js", async () => {
    const res = json(400, { code: "x", message: "y" });
    await looksLikeAuthServer(res);
    expect(await res.json()).toEqual({ code: "x", message: "y" });
  });
});

describe("guardAuthFetch", () => {
  const AUTH = "https://p.supabase.co/auth/v1/token?grant_type=refresh_token";
  const REST = "https://p.supabase.co/rest/v1/events";

  it("an auth request answered by a portal's page fails like a dead network", async () => {
    const f = guardAuthFetch(async () => html(403));
    await expect(f(AUTH)).rejects.toBeInstanceOf(TypeError);
  });

  it("…also a portal's 5xx page and a Request object", async () => {
    const f = guardAuthFetch(async () => html(503));
    await expect(f(new Request(AUTH))).rejects.toBeInstanceOf(TypeError);
  });

  it("a real auth rejection passes through untouched", async () => {
    const res = json(400, { code: "refresh_token_not_found", message: "gone" });
    const f = guardAuthFetch(async () => res);
    expect(await f(AUTH)).toBe(res);
  });

  it("ok answers and non-auth requests are never touched", async () => {
    const page = html(200);
    expect(await guardAuthFetch(async () => page)(AUTH)).toBe(page);
    const restErr = html(403);
    expect(await guardAuthFetch(async () => restErr)(REST)).toBe(restErr);
  });
});

describe("the desktop client uses the guard", () => {
  it("an auth request it sends through window.fetch is guarded", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://p.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    const realFetch = window.fetch;
    window.fetch = (async () => html(403)) as typeof fetch;
    try {
      const { createClient } = await import("./supabase-client");
      createClient();
      const f = captured.options?.global?.fetch;
      expect(f).toBeTypeOf("function");
      await expect(f!("https://p.supabase.co/auth/v1/token?grant_type=refresh_token")).rejects.toBeInstanceOf(
        TypeError
      );
      // and it still resolves window.fetch at CALL time (the shim's older promise)
      const later = html(200);
      window.fetch = (async () => later) as typeof fetch;
      expect(await f!("https://p.supabase.co/rest/v1/x")).toBe(later);
    } finally {
      window.fetch = realFetch;
    }
  });
});

// Real supabase-js 2.118, real HTTP: the laptop's access token expired hours ago (it was
// last online yesterday), the venue wifi's login page answers the refresh.
describe("against real auth-js — a captive portal in front of GoTrue", () => {
  type Backend = Awaited<ReturnType<typeof startSmokeBackend>> & { setPortal: (on: boolean) => void };
  const ANON_KEY = "sb_publishable_smoke_backend_fixture";
  const KEY = "portal-guard-test";
  let backend: Backend;

  function memoryStorage() {
    const m = new Map<string, string>();
    return {
      map: m,
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    };
  }
  // Its own storage key per DEVICE: auth-js broadcasts auth events to every client on
  // the same key (two windows of one app), and two real devices share no such channel.
  function laptop(storage: ReturnType<typeof memoryStorage>, guarded: boolean, storageKey = KEY): SupabaseClient {
    const base: typeof fetch = (...a) => fetch(...a);
    return realCreateClient(backend.url, ANON_KEY, {
      auth: { storage, storageKey, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: guarded ? guardAuthFetch(base) : base },
    });
  }
  async function signedInYesterday(guarded: boolean) {
    const store = memoryStorage();
    const c = laptop(store, guarded);
    const signedOut: string[] = [];
    c.auth.onAuthStateChange((e) => {
      if (e === "SIGNED_OUT") signedOut.push(e);
    });
    const { error } = await c.auth.signInWithPassword({
      email: SMOKE_WORLD.auth.email,
      password: SMOKE_WORLD.auth.password,
    });
    expect(error).toBeNull();
    const stored = JSON.parse(store.map.get(KEY)!);
    store.map.set(KEY, JSON.stringify({ ...stored, expires_at: Math.floor(Date.now() / 1000) - 3600 }));
    return { c, store, signedOut };
  }

  beforeEach(async () => {
    backend = (await startSmokeBackend()) as Backend;
  });
  afterEach(async () => {
    await backend.close();
  });

  it("WITHOUT the guard the portal's page signs the laptop out (why the guard exists)", async () => {
    const { c, store, signedOut } = await signedInYesterday(false);
    backend.setPortal(true);
    await c.auth.getSession();
    expect(store.map.has(KEY)).toBe(false);
    expect(signedOut).toEqual(["SIGNED_OUT"]);
  });

  it("WITH the guard the session stays, and refreshes once the portal is gone", async () => {
    const { c, store, signedOut } = await signedInYesterday(true);
    backend.setPortal(true);
    // A failure that looks like a dead network: auth-js retries the refresh with
    // backoff (200, 400, 800 ms …) for up to one 30 s tick, keeping the session.
    const pending = c.auth.getSession();
    const portalAnswers = () =>
      (backend.requests as { path: string; status: number }[]).filter(
        (r) => r.path === "/auth/v1/token" && r.status === 403
      ).length;
    await vi.waitFor(() => expect(portalAnswers()).toBeGreaterThanOrEqual(2), { timeout: 4000 });
    expect(store.map.has(KEY)).toBe(true);
    expect(signedOut).toEqual([]);

    // The person accepts the wifi's terms: the next retry reaches GoTrue.
    backend.setPortal(false);
    const { data } = await pending;
    expect(data.session?.access_token).toBeTruthy();
    expect(signedOut).toEqual([]);
  });

  it("WITH the guard a REAL revocation still signs out", async () => {
    const { c, store, signedOut } = await signedInYesterday(true);
    const phone = laptop(memoryStorage(), true, "portal-guard-test-phone");
    await phone.auth.signInWithPassword({ email: SMOKE_WORLD.auth.email, password: SMOKE_WORLD.auth.password });
    await phone.auth.signOut({ scope: "global" });
    await c.auth.getSession();
    expect(store.map.has(KEY)).toBe(false);
    expect(signedOut).toEqual(["SIGNED_OUT"]);
  });

  it("WITH the guard a wrong password is still a wrong password", async () => {
    const c = laptop(memoryStorage(), true);
    const { error } = await c.auth.signInWithPassword({ email: SMOKE_WORLD.auth.email, password: "nope" });
    expect(error?.name).toBe("AuthApiError");
    expect(error?.status).toBe(400);
  });
});

describe("guardAuthFetch — only the path counts", () => {
  it("a non-auth request whose QUERY mentions /auth/v1/ is not touched", async () => {
    const page = new Response("<html>", { status: 403, headers: { "content-type": "text/html" } });
    const f = guardAuthFetch(async () => page);
    expect(await f("https://p.supabase.co/rest/v1/x?next=/auth/v1/token")).toBe(page);
  });
});

// Hunt 14: a joined-but-silent venue wifi never answers. auth-js has no timeout of its own, so a
// deliberate Sign out (its token refresh, then /logout) and a sign-in waited on the operating
// system's TCP give-up, attempt after attempt. An auth request that hears nothing for
// AUTH_FETCH_TIMEOUT_MS now fails like a dead network: auth-js keeps the session (retryable)
// and Sign out reaches its no-network fallback.
describe("guardAuthFetch — a network that never answers", () => {
  afterEach(() => vi.useRealTimers());
  const silent = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    })
  );

  it("an auth request that hears nothing fails like a dead network, and the request is aborted", async () => {
    vi.useFakeTimers();
    const f = guardAuthFetch(silent as unknown as typeof fetch);
    const p = f("https://x.supabase.co/auth/v1/token?grant_type=refresh_token", { method: "POST" });
    const settled = vi.fn();
    p.then(settled, settled);
    await vi.advanceTimersByTimeAsync(AUTH_FETCH_TIMEOUT_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    await expect(p).rejects.toBeInstanceOf(TypeError);
    const signal = silent.mock.calls[silent.mock.calls.length - 1]?.[1]?.signal;
    expect(signal?.aborted).toBe(true);
  });

  it("…even when the network ignores the abort", async () => {
    vi.useFakeTimers();
    const deaf = () => new Promise<Response>(() => {});
    const p = guardAuthFetch(deaf as unknown as typeof fetch)("https://x.supabase.co/auth/v1/logout?scope=local", { method: "POST" });
    p.catch(() => {});
    await vi.advanceTimersByTimeAsync(AUTH_FETCH_TIMEOUT_MS + 1);
    await expect(p).rejects.toBeInstanceOf(TypeError);
  });

  it("a caller's own abort still reaches the request", async () => {
    const ac = new AbortController();
    const p = guardAuthFetch(silent as unknown as typeof fetch)("https://x.supabase.co/auth/v1/user", { signal: ac.signal });
    ac.abort();
    await expect(p).rejects.toThrow();
  });

  it("non-auth requests get no clock (PostgREST / storage have their own budgets)", async () => {
    vi.useFakeTimers();
    const p = guardAuthFetch(silent as unknown as typeof fetch)("https://x.supabase.co/rest/v1/events?select=*");
    const settled = vi.fn();
    p.then(settled, settled);
    await vi.advanceTimersByTimeAsync(AUTH_FETCH_TIMEOUT_MS * 3);
    expect(settled).not.toHaveBeenCalled();
  });
});
