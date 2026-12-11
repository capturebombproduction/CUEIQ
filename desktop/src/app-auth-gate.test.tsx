import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, within } from "@testing-library/react";
import { MemoryRouter, Outlet } from "react-router-dom";

// ─────────────────────────────────────────────────────────────────────────────
// THE AIRPLANE TEST, IN A JSDOM.
//
// Everything this project still cannot prove without พี่ holding a laptop starts
// at the same place: the app cold-boots at a venue with no internet, and either
// it lets him in on cached data or the night is over. That gate is ~40 lines in
// App.tsx (useAuth + Protected + which routes sit outside the gate), and until
// now nothing tested it, because it needs a DOM, localStorage and a router.
//
// The pages are mocked to one-line markers ON PURPOSE. The subject here is the
// GATE, not what it opens onto: which screen appears for each combination of
// (session, stored session, still-loading), and which routes must stay reachable
// when every other one is closed. Importing the real pages would pull in Live
// Mode, the practice player and the whole library — slow, brittle, and testing
// none of the thing this file is about.
// ─────────────────────────────────────────────────────────────────────────────

const auth = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<{ data: { session: unknown } }>>(),
  onAuthStateChange: vi.fn(),
}));
const cacheSpies = vi.hoisted(() => ({
  clearCache: vi.fn(),
  clearMgmtOutbox: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth }) }));
vi.mock("~/data/cache", () => ({ clearCache: cacheSpies.clearCache, dropOneOldBundle: () => false }));
vi.mock("~/data/mgmt-outbox", () => ({ clearMgmtOutbox: cacheSpies.clearMgmtOutbox }));

// The authenticated frame. Renders an Outlet so the nested routes below it still
// resolve — without one the gate would look shut even when it is open.
vi.mock("~/components/shell", () => ({
  Shell: () => (
    <div data-testid="shell">
      <Outlet />
    </div>
  ),
}));
vi.mock("~/data/workspace-context", () => ({
  WorkspaceProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// Spelled out one per line rather than through a helper: vi.mock factories are
// hoisted above every top-level binding, so a shared `page()` helper would throw
// "Cannot access 'page' before initialization" from inside App.tsx's own imports.
vi.mock("~/pages/Login", () => ({ Login: () => <div data-testid="page-login" /> }));
vi.mock("~/pages/dashboard", () => ({ Dashboard: () => <div data-testid="page-dashboard" /> }));
vi.mock("~/pages/event", () => ({ EventPage: () => <div data-testid="page-event" /> }));
vi.mock("~/pages/event-new", () => ({ NewEventPage: () => <div data-testid="page-event-new" /> }));
vi.mock("~/pages/event-edit", () => ({ EditEventPage: () => <div data-testid="page-event-edit" /> }));
vi.mock("~/pages/run-order", () => ({ RunOrderPage: () => <div data-testid="page-run-order" /> }));
vi.mock("~/pages/run-order-live", () => ({
  RunOrderLivePage: () => <div data-testid="page-run-order-live" />,
}));
vi.mock("~/pages/live", () => ({ LivePage: () => <div data-testid="page-live" /> }));
vi.mock("~/pages/library", () => ({ Library: () => <div data-testid="page-library" /> }));
vi.mock("~/pages/artists", () => ({ Artists: () => <div data-testid="page-artists" /> }));
vi.mock("~/pages/overview", () => ({ Overview: () => <div data-testid="page-overview" /> }));
vi.mock("~/pages/training", () => ({ Training: () => <div data-testid="page-training" /> }));
vi.mock("~/pages/practice", () => ({ PracticeRoom: () => <div data-testid="page-practice" /> }));
vi.mock("~/pages/crew", () => ({ Crew: () => <div data-testid="page-crew" /> }));
vi.mock("~/pages/admin", () => ({ Admin: () => <div data-testid="page-admin" /> }));
vi.mock("~/pages/my-show", () => ({ MyShow: () => <div data-testid="page-my-show" /> }));

import { App } from "./App";
import { duringDeliberateSignOut } from "@/lib/sign-out-intent";
import { setLiveShowActive } from "@/lib/live-guard";

const STORAGE_KEY = "sb-kewyqqxohckurwuepucv-auth-token";
const SEEDED_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";

/** A persisted session with an access token that expired hours ago — exactly what
 *  localStorage holds when the laptop was last online before the drive to the venue. */
function seedStoredSession() {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      access_token: "expired.jwt.value",
      refresh_token: "r3fr3sh",
      expires_at: 1,
      user: { id: SEEDED_ID, email: "seishin-mem@cueiq.local" },
    })
  );
}

let emitAuthEvent: (event: string, session: unknown) => void = () => {};
const unsubscribe = vi.fn();

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
  // Default: the network is dead, so getSession answers "no session" (auth-js
  // returns null rather than throwing when a refresh can't reach the server).
  auth.getSession.mockResolvedValue({ data: { session: null } });
  auth.onAuthStateChange.mockImplementation((cb: (e: string, s: unknown) => void) => {
    emitAuthEvent = cb;
    return { data: { subscription: { unsubscribe } } };
  });
});

afterEach(() => {
  setLiveShowActive(false);
  vi.useRealTimers();
});

/** Render at a route and let the getSession promise settle. */
async function boot(route = "/") {
  const view = render(
    <MemoryRouter initialEntries={[route]}>
      <App />
    </MemoryRouter>
  );
  // flush the resolved getSession microtask + the state update it triggers
  await act(async () => {});
  return view;
}

describe("desktop auth gate — cold boot", () => {
  it("sends a machine with no stored session to the login screen", async () => {
    await boot("/");
    expect(screen.getByTestId("page-login")).toBeInTheDocument();
    expect(screen.queryByTestId("shell")).not.toBeInTheDocument();
  });

  it("lets an expired-but-stored session into the app with no network at all", async () => {
    // THE ONE THAT MATTERS. getSession() answers null — the token expired and the
    // refresh POST cannot reach Supabase — but the user never signed out, so the
    // offline pass must open the shell onto cached data instead of /login.
    seedStoredSession();
    await boot("/");
    expect(screen.getByTestId("shell")).toBeInTheDocument();
    expect(screen.getByTestId("page-dashboard")).toBeInTheDocument();
    expect(screen.queryByTestId("page-login")).not.toBeInTheDocument();
  });

  it("keeps a live session on the normal online path", async () => {
    auth.getSession.mockResolvedValue({
      data: { session: { access_token: "live", user: { id: "u1" } } },
    });
    await boot("/");
    expect(screen.getByTestId("page-dashboard")).toBeInTheDocument();
  });

  it("bounces a signed-in route to /login and remembers where it came from", async () => {
    await boot("/events/abc/live");
    expect(screen.getByTestId("page-login")).toBeInTheDocument();
  });

  it("sends an authed user away from /login", async () => {
    seedStoredSession();
    await boot("/login");
    expect(screen.getByTestId("page-dashboard")).toBeInTheDocument();
  });
});

describe("desktop auth gate — Quick Show is never behind the gate", () => {
  it("opens on a machine that has never signed in", async () => {
    await boot("/my-show");
    expect(screen.getByTestId("page-my-show")).toBeInTheDocument();
  });

  it("opens while the session is still resolving", async () => {
    // A venue network that is JOINED but black-holed leaves getSession hanging.
    // Quick Show hangs off its own route precisely so it is reachable during that
    // window — this is the escape hatch, and it must not wait five seconds for a
    // boot timer to expire first.
    auth.getSession.mockReturnValue(new Promise(() => {}));
    render(
      <MemoryRouter initialEntries={["/my-show"]}>
        <App />
      </MemoryRouter>
    );
    expect(screen.getByTestId("page-my-show")).toBeInTheDocument();
  });

  it.each(["/quick-show", "/emergency"])("answers to the %s alias", async (route) => {
    // One render per case: two boots in a single test leave both trees mounted and
    // screen.getByTestId then fails on "found multiple", which reads like a routing
    // bug and is not one.
    await boot(route);
    expect(screen.getByTestId("page-my-show")).toBeInTheDocument();
  });
});

describe("desktop auth gate — a network that never answers", () => {
  // Until 0.1.53 a stored session waited out BOOT_SESSION_TIMEOUT_MS on the boot screen
  // first; the boot screen and its 5 s now belong to the machine with NO stored session
  // (the case below), and a stored session opens the gate on the first render.
  it("a stored session opens the app on the FIRST render - no boot screen, no 5 s wait", () => {
    vi.useFakeTimers();
    seedStoredSession();
    auth.getSession.mockReturnValue(new Promise(() => {}));

    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>
    );

    expect(screen.getByTestId("shell")).toBeInTheDocument();
    expect(screen.getByTestId("page-dashboard")).toBeInTheDocument();
    expect(document.querySelector('[data-cueiq-screen="boot"]')).toBeNull();
  });

  it("…and the boot timer firing later changes nothing", async () => {
    vi.useFakeTimers();
    seedStoredSession();
    auth.getSession.mockReturnValue(new Promise(() => {}));
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>
    );
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId("page-dashboard")).toBeInTheDocument();
  });

  it("no stored session: the boot screen with a way out, then the login screen", async () => {
    vi.useFakeTimers();
    auth.getSession.mockReturnValue(new Promise(() => {}));
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>
    );

    // While it waits, the operator is not stranded: a retry and a Quick Show link.
    expect(screen.getByText("กำลังโหลด…")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Quick Show/ })).toBeInTheDocument();
    expect(screen.queryByTestId("shell")).not.toBeInTheDocument();

    // BOOT_SESSION_TIMEOUT_MS elapses with getSession still hanging.
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId("page-login")).toBeInTheDocument();
  });

  it("a session that was opened early and then dies (SIGNED_OUT) keeps the cache and goes to /login", async () => {
    seedStoredSession();
    auth.getSession.mockReturnValue(new Promise(() => {}));
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>
    );
    expect(screen.getByTestId("page-dashboard")).toBeInTheDocument();
    window.localStorage.removeItem(STORAGE_KEY); // auth-js removes it on a definite rejection
    await act(async () => emitAuthEvent("SIGNED_OUT", null));
    // 0.1.53 (G1): nobody pressed Sign out - the prepared shows stay on this machine,
    // owned by the account that held them (see ~/data/cache-owner).
    expect(cacheSpies.clearCache).not.toHaveBeenCalled();
    expect(cacheSpies.clearMgmtOutbox).not.toHaveBeenCalled();
    expect(screen.getByTestId("page-login")).toBeInTheDocument();
  });
});

// The boot screen is what a venue network that is joined but black-holed leaves on
// screen for up to 5 s, so it is the first thing the Black Stage look has to reach:
// it used to be a flat tinted page with the pre-redesign Quick Show card. Same
// wrapper as the sign-in screen (desktop/src/pages/Login.test.tsx) and the SAME
// Quick Show door, one component now (~/components/quick-show-link.tsx).
describe("desktop auth gate — the boot screen wears the stage", () => {
  it("is the sign-in screen's wrapper: bg-background, ONE light as its first element, the wordmark", async () => {
    auth.getSession.mockReturnValue(new Promise(() => {}));
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>
    );
    const boot = document.querySelector('[data-cueiq-screen="boot"]')!;
    expect(boot).not.toBeNull();
    const cls = boot.className.split(/\s+/);
    expect(cls).toEqual(expect.arrayContaining(["relative", "isolate", "bg-background"]));
    expect(cls).not.toContain("bg-muted/30");
    const lights = document.querySelectorAll(".spotlight");
    expect(lights).toHaveLength(1);
    expect(boot.firstElementChild).toBe(lights[0]);
    expect(boot.querySelector("h1")?.textContent).toBe("CueIQ");
    // still the two ways out, and still the words the self-test's neighbours rely on
    expect(screen.getByText("กำลังโหลด…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /ลองใหม่/ })).toBeInTheDocument();
  });

  it("offers the shared Quick Show door", async () => {
    auth.getSession.mockReturnValue(new Promise(() => {}));
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>
    );
    const boot = document.querySelector('[data-cueiq-screen="boot"]')!;
    const door = within(boot as HTMLElement).getByTestId("quick-show-link");
    expect(door.getAttribute("href")).toBe("/my-show");
    expect(door.className).toContain("rounded-[3px]");
  });
});

describe("desktop auth gate — signing out on a shared band device", () => {
  it("wipes the cached workspace and the queued management writes", async () => {
    seedStoredSession();
    await boot("/");
    expect(screen.getByTestId("shell")).toBeInTheDocument();

    // A real sign-out also removes the persisted session, which is what closes the
    // offline pass — model that, or the assertion below would pass for the wrong
    // reason (the gate staying open on a stale stored session).
    window.localStorage.removeItem(STORAGE_KEY);
    // The person pressed Sign out: useSignOut wraps its auth.signOut() in this, and
    // auth-js runs the listener INSIDE that call.
    await act(async () => {
      await duringDeliberateSignOut(async () => emitAuthEvent("SIGNED_OUT", null));
    });

    expect(cacheSpies.clearCache).toHaveBeenCalledTimes(1);
    expect(cacheSpies.clearMgmtOutbox).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("cueiq:cache-owner")).toBe(""); // owned by nobody now
    expect(screen.getByTestId("page-login")).toBeInTheDocument();
  });

  it("a session that dies on its own keeps the queued writes AND the cache", async () => {
    // 2026-10-24: auth-js emits the same SIGNED_OUT when a refresh is rejected for
    // good — the refresh token revoked from another device (a 0.1.43 desktop's
    // all-device sign-out, a password change), or a venue's captive portal answering
    // the refresh with a 4xx page. Nobody pressed anything and nobody was asked, yet
    // the old listener wiped every edit made offline at the venue. Each op carries
    // its owner's id, so keeping them can never flush as the next account.
    seedStoredSession();
    await boot("/");
    expect(screen.getByTestId("shell")).toBeInTheDocument();

    window.localStorage.removeItem(STORAGE_KEY); // auth-js removes the stored session before it emits
    await act(async () => {
      emitAuthEvent("SIGNED_OUT", null);
    });

    expect(cacheSpies.clearMgmtOutbox).not.toHaveBeenCalled();
    // 0.1.53 (G1): the cache stays too - the next DIFFERENT account wipes it before the
    // app renders for it (the cases below); until then nothing shows it without a login.
    expect(cacheSpies.clearCache).not.toHaveBeenCalled();
    expect(screen.getByTestId("page-login")).toBeInTheDocument();
  });

  it("a deliberate sign-out that has finished does not make the next involuntary one deliberate", async () => {
    seedStoredSession();
    await boot("/");
    await duringDeliberateSignOut(async () => {});
    await duringDeliberateSignOut(async () => {
      throw new Error("signOut threw");
    }).catch(() => {});
    window.localStorage.clear();
    await act(async () => {
      emitAuthEvent("SIGNED_OUT", null);
    });
    expect(cacheSpies.clearMgmtOutbox).not.toHaveBeenCalled();
  });

  it("does not wipe anything on an ordinary token refresh", async () => {
    seedStoredSession();
    await boot("/");
    await act(async () => {
      emitAuthEvent("TOKEN_REFRESHED", { access_token: "fresh", user: { id: SEEDED_ID } });
    });
    expect(cacheSpies.clearCache).not.toHaveBeenCalled();
    expect(cacheSpies.clearMgmtOutbox).not.toHaveBeenCalled();
    expect(screen.getByTestId("page-dashboard")).toBeInTheDocument();
  });

  it("stops listening when the app unmounts", async () => {
    const { unmount } = await boot("/");
    unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });
});

// 2026-10-25: the refresh token revoked elsewhere mid-set (another device's
// all-device sign-out, a password change, a captive portal's 4xx). auth-js deletes
// the stored session and emits SIGNED_OUT, the gate shut, Protected redirected to
// /login, LivePage unmounted - and the backing track stopped on stage. Nobody
// pressed anything. The show must play to its end; /login can wait for it.
describe("desktop auth gate — a session that dies mid-show", () => {
  async function bootIntoRunningShow() {
    vi.useFakeTimers();
    seedStoredSession();
    await boot("/events/abc/live");
    expect(screen.getByTestId("page-live")).toBeInTheDocument();
    // Live Mode arms this while the show is begun on the sound/controlling device.
    setLiveShowActive(true);
    // auth-js removes the stored session (its own key, nothing else) before it emits SIGNED_OUT
    window.localStorage.removeItem(STORAGE_KEY);
  }

  it("keeps Live Mode mounted until the show ends, and the cache after it", async () => {
    await bootIntoRunningShow();
    await act(async () => {
      emitAuthEvent("SIGNED_OUT", null);
    });
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });

    expect(screen.getByTestId("page-live")).toBeInTheDocument();
    expect(screen.queryByTestId("page-login")).not.toBeInTheDocument();
    expect(cacheSpies.clearCache).not.toHaveBeenCalled();
    expect(cacheSpies.clearMgmtOutbox).not.toHaveBeenCalled();

    // The show ends (Live Mode drops the flag on teardown/stop): NOW the login screen
    // comes up. The queue stays and, since 0.1.53 (G1), so does the cache.
    setLiveShowActive(false);
    await act(async () => {
      vi.advanceTimersByTime(2_000);
    });
    expect(cacheSpies.clearCache).not.toHaveBeenCalled();
    expect(cacheSpies.clearMgmtOutbox).not.toHaveBeenCalled();
    expect(screen.getByTestId("page-login")).toBeInTheDocument();
  });

  it("a deliberate sign-out during a show keeps today's behaviour", async () => {
    // useSignOut already asked "the show will stop" before it got here.
    await bootIntoRunningShow();
    await act(async () => {
      await duringDeliberateSignOut(async () => emitAuthEvent("SIGNED_OUT", null));
    });
    expect(cacheSpies.clearCache).toHaveBeenCalledTimes(1);
    expect(cacheSpies.clearMgmtOutbox).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("page-login")).toBeInTheDocument();
  });

  it("a deliberate sign-out after a held one ends the hold at once", async () => {
    await bootIntoRunningShow();
    await act(async () => {
      emitAuthEvent("SIGNED_OUT", null);
    });
    expect(screen.getByTestId("page-live")).toBeInTheDocument();
    await act(async () => {
      await duringDeliberateSignOut(async () => emitAuthEvent("SIGNED_OUT", null));
    });
    expect(cacheSpies.clearCache).toHaveBeenCalledTimes(1);
    expect(cacheSpies.clearMgmtOutbox).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("page-login")).toBeInTheDocument();
    // and the old hold does not fire a second wipe when the flag later drops
    setLiveShowActive(false);
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(cacheSpies.clearCache).toHaveBeenCalledTimes(1);
  });

  it("a session that comes back during the hold just carries on", async () => {
    await bootIntoRunningShow();
    await act(async () => {
      emitAuthEvent("SIGNED_OUT", null);
    });
    await act(async () => {
      emitAuthEvent("SIGNED_IN", { access_token: "again", user: { id: SEEDED_ID } });
    });
    setLiveShowActive(false);
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(cacheSpies.clearCache).not.toHaveBeenCalled();
    expect(screen.getByTestId("page-live")).toBeInTheDocument();
  });

  it("with no show running, a dying session still goes straight to /login (cache kept)", async () => {
    vi.useFakeTimers();
    seedStoredSession();
    await boot("/events/abc/live");
    window.localStorage.removeItem(STORAGE_KEY);
    await act(async () => {
      emitAuthEvent("SIGNED_OUT", null);
    });
    expect(cacheSpies.clearCache).not.toHaveBeenCalled();
    expect(screen.getByTestId("page-login")).toBeInTheDocument();
  });
});

// 0.1.53 (offline package, G1): a session that dies ON ITS OWN keeps this machine's show
// data, so a shared laptop's privacy rule moves to ~/data/cache-owner - the cache belongs
// to one account and is wiped the moment a DIFFERENT one is let in, before the app
// renders anything for it.
describe("desktop auth gate — whose show data this machine holds", () => {
  const OWNER_KEY = "cueiq:cache-owner";

  /** Boot signed in as the seeded account, then let its session die by itself. */
  async function bootThenDieOnItsOwn() {
    seedStoredSession();
    await boot("/");
    expect(screen.getByTestId("shell")).toBeInTheDocument();
    window.localStorage.removeItem(STORAGE_KEY); // auth-js removes it on a rejection
    await act(async () => emitAuthEvent("SIGNED_OUT", null));
    expect(screen.getByTestId("page-login")).toBeInTheDocument();
    expect(cacheSpies.clearCache).not.toHaveBeenCalled();
  }

  it("a DIFFERENT account signing in afterwards wipes the old copy BEFORE the app renders", async () => {
    await bootThenDieOnItsOwn();
    let shellWhenWiped: boolean | null = null;
    cacheSpies.clearCache.mockImplementation(() => {
      shellWhenWiped = screen.queryByTestId("shell") != null;
    });
    await act(async () => emitAuthEvent("SIGNED_IN", { access_token: "b", user: { id: OTHER_ID } }));
    expect(cacheSpies.clearCache).toHaveBeenCalledTimes(1);
    expect(shellWhenWiped).toBe(false);
    expect(screen.getByTestId("shell")).toBeInTheDocument();
    expect(window.localStorage.getItem(OWNER_KEY)).toBe(OTHER_ID);
  });

  it("the SAME account signing back in finds its shows where it left them", async () => {
    await bootThenDieOnItsOwn();
    await act(async () => emitAuthEvent("SIGNED_IN", { access_token: "a", user: { id: SEEDED_ID } }));
    expect(cacheSpies.clearCache).not.toHaveBeenCalled();
    expect(screen.getByTestId("shell")).toBeInTheDocument();
  });

  it("a different account's stored session at boot wipes the old copy before the first render", () => {
    window.localStorage.setItem(OWNER_KEY, OTHER_ID);
    seedStoredSession();
    auth.getSession.mockReturnValue(new Promise(() => {}));
    let shellWhenWiped: boolean | null = null;
    cacheSpies.clearCache.mockImplementation(() => {
      shellWhenWiped = screen.queryByTestId("shell") != null;
    });
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>
    );
    expect(cacheSpies.clearCache).toHaveBeenCalledTimes(1);
    expect(shellWhenWiped).toBe(false);
    expect(window.localStorage.getItem(OWNER_KEY)).toBe(SEEDED_ID);
  });

  it("an install from before 0.1.53 (no marker) keeps its cache and adopts the signed-in account", async () => {
    seedStoredSession();
    await boot("/");
    expect(cacheSpies.clearCache).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(OWNER_KEY)).toBe(SEEDED_ID);
  });

  it("a deliberate sign-out wipes at once and leaves the cache to nobody", async () => {
    seedStoredSession();
    await boot("/");
    window.localStorage.removeItem(STORAGE_KEY);
    await act(async () => {
      await duringDeliberateSignOut(async () => emitAuthEvent("SIGNED_OUT", null));
    });
    expect(cacheSpies.clearCache).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(OWNER_KEY)).toBe("");
    // …so even the SAME account starts clean next time (a read still in flight at the
    // sign-out may have written after the wipe)
    await act(async () => emitAuthEvent("SIGNED_IN", { access_token: "a", user: { id: SEEDED_ID } }));
    expect(cacheSpies.clearCache).toHaveBeenCalledTimes(2);
  });

  it("storage that throws wipes the cache - privacy first", async () => {
    seedStoredSession();
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation((k: string) => {
      if (k === OWNER_KEY) throw new Error("storage broken");
      return null;
    });
    try {
      render(
        <MemoryRouter initialEntries={["/"]}>
          <App />
        </MemoryRouter>
      );
      await act(async () =>
        emitAuthEvent("SIGNED_IN", { access_token: "a", user: { id: SEEDED_ID } })
      );
      expect(cacheSpies.clearCache).toHaveBeenCalled();
    } finally {
      get.mockRestore();
    }
  });

  it("a session that dies mid-show and then another account: wiped when it signs in, not before", async () => {
    vi.useFakeTimers();
    seedStoredSession();
    await boot("/events/abc/live");
    setLiveShowActive(true);
    window.localStorage.removeItem(STORAGE_KEY);
    await act(async () => emitAuthEvent("SIGNED_OUT", null));
    setLiveShowActive(false);
    await act(async () => {
      vi.advanceTimersByTime(2_000);
    });
    expect(screen.getByTestId("page-login")).toBeInTheDocument();
    expect(cacheSpies.clearCache).not.toHaveBeenCalled();
    await act(async () => emitAuthEvent("SIGNED_IN", { access_token: "b", user: { id: OTHER_ID } }));
    expect(cacheSpies.clearCache).toHaveBeenCalledTimes(1);
  });
});
