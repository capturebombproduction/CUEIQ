import { useEffect, useState } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { isDeliberateSignOut } from "@/lib/sign-out-intent";
import { isLiveShowActive } from "@/lib/live-guard";
import { RefreshButton } from "@/components/refresh-button";
import { HeaderBrand } from "@/components/header-brand";
import { StageLight } from "@/components/stage-light";
import { Login } from "~/pages/Login";
import { Dashboard } from "~/pages/dashboard";
import { EventPage } from "~/pages/event";
import { NewEventPage } from "~/pages/event-new";
import { EditEventPage } from "~/pages/event-edit";
import { RunOrderPage } from "~/pages/run-order";
import { RunOrderLivePage } from "~/pages/run-order-live";
import { LivePage } from "~/pages/live";
import { Library } from "~/pages/library";
import { Artists } from "~/pages/artists";
import { Overview } from "~/pages/overview";
import { Training } from "~/pages/training";
import { PracticeRoom } from "~/pages/practice";
import { Crew } from "~/pages/crew";
import { Admin } from "~/pages/admin";
import { Feedback } from "~/pages/feedback";
import { MyShow } from "~/pages/my-show";
import { Shell } from "~/components/shell";
import { QuickShowLink } from "~/components/quick-show-link";
import { WorkspaceProvider } from "~/data/workspace-context";
import { clearCache } from "~/data/cache";
import { adoptCacheOwner, forgetCacheOwner } from "~/data/cache-owner";
import { clearMgmtOutbox } from "~/data/mgmt-outbox";
import { getStoredSessionUser } from "~/data/stored-session";

type AuthState = {
  loading: boolean;
  session: Session | null;
  /** Offline show pass: getSession() came back null (expired token + no network
   * to refresh) but a persisted session still exists — the user never signed
   * out. Lets the app boot into cached data + cached audio instead of bouncing
   * to /login at a no-internet venue; upgraded to a real session automatically
   * when the network returns (TOKEN_REFRESHED). See ~/data/stored-session. */
  offlineAuthed: boolean;
};

/** How long boot may wait for the session before falling through to the offline
 *  path. A venue network that is JOINED but black-holed (navigator.onLine true,
 *  TCP connects, nothing ever answers) leaves the token-refresh POST hanging with
 *  no timeout of its own — unbounded, that pins the app on the boot screen with no
 *  routes mounted, not even Quick Show. */
const BOOT_SESSION_TIMEOUT_MS = 5000;

/** How often a held gate (see holdThroughShow) looks whether the show has ended.
 *  live-guard is a plain flag with no subscribe, so this polls it. */
const SHOW_HOLD_POLL_MS = 1000;

/** Watches the Supabase auth session (same backend as the web app) and gates routes. */
function useAuth(): AuthState {
  // A machine that holds a stored session opens the gate on the FIRST render (desktop
  // 0.1.53, offline package): exactly the state the boot timer below reaches after its
  // 5 s on a joined-but-silent venue wifi, without the wait. It grants nothing new - RLS
  // and the stored session stay the only keys, and every answer after this (getSession,
  // SIGNED_OUT, the show hold) runs on its usual path. No stored session → the boot
  // screen while getSession resolves, as before.
  // The cached show data must be this account's before anything renders over it
  // (~/data/cache-owner: a different account's copy is wiped here first).
  const [state, setState] = useState<AuthState>(() => {
    const stored = getStoredSessionUser();
    if (stored == null) return { loading: true, session: null, offlineAuthed: false };
    adoptCacheOwner(stored.id, { fromStoredSession: true });
    return { loading: false, session: null, offlineAuthed: true };
  });
  useEffect(() => {
    const supabase = createClient();
    let resolved = false;
    // Set while a session that died on its own is held open for a running show.
    let showHold: number | null = null;
    const stopHold = () => {
      if (showHold != null) window.clearInterval(showHold);
      showHold = null;
    };
    const next = (session: Session | null) => {
      resolved = true;
      // Before setState: an account the cache does not belong to never renders over it.
      if (session?.user?.id) adoptCacheOwner(session.user.id);
      if (session) stopHold();
      // While held, nothing that answers "no session" (a late getSession, another
      // event) may shut the gate - only the hold itself does, once the show ends.
      else if (showHold != null) return;
      setState({
        loading: false,
        session,
        offlineAuthed: !session && getStoredSessionUser() != null,
      });
    };
    supabase.auth
      .getSession()
      .then(({ data }) => next(data.session))
      .catch(() => next(null));
    // Dead-network boot guard: if getSession() never settles, take the SAME path an
    // expired-but-unrefreshable session already takes — offline identity when one is
    // stored, otherwise the login screen. It grants nothing extra (RLS + the stored
    // session are still the only keys); it only stops the wait. A late getSession() /
    // onAuthStateChange result still calls next() and upgrades the state afterwards.
    const bootTimer = window.setTimeout(() => {
      if (!resolved) next(null);
    }, BOOT_SESSION_TIMEOUT_MS);
    // (2026-10-25) A session that dies on its own mid-set (refresh token revoked
    // elsewhere, a password change) used to shut the gate at once: Protected
    // redirected to /login, LivePage unmounted and the backing track stopped on
    // stage. While a show runs here the gate stays open as an offline pass; when the
    // show ends it is the ordinary path for a session that died on its own (/login,
    // the cache kept for its owner - see the listener below).
    // Quick Show needs none of this - its route sits outside the gate.
    const holdThroughShow = () => {
      if (showHold != null) return;
      setState({ loading: false, session: null, offlineAuthed: true });
      showHold = window.setInterval(() => {
        if (isLiveShowActive()) return;
        stopHold();
        next(null);
      }, SHOW_HOLD_POLL_MS);
    };
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      // Shared band device. A sign-out also removes the persisted session, so the
      // offline pass closes with it and nothing reads the cache until someone signs
      // in. A dead network never emits SIGNED_OUT; a refresh that gets a definite
      // rejection does (refresh token revoked elsewhere, a password change).
      //  - Pressed Sign out: the cache (a copy of server data) goes at once, the
      //    mgmt outbox too (the person was asked about it in useSignOut), and the
      //    cache belongs to nobody (forgetCacheOwner).
      //  - Died on its own (0.1.53, G1): NOTHING is wiped. Until 0.1.52 the cache
      //    went on every sign-out, so a laptop opened at the venue the next day lost
      //    every prepared show at the moment there was no internet to get it back.
      //    The privacy rule now lives in adoptCacheOwner: the next DIFFERENT account
      //    wipes this one's copy before the app renders for it; the same account
      //    finds its shows. The queue stays as before: each op carries its owner's
      //    id, so it can never flush as the next account, and it goes out when the
      //    same account signs back in (the login screen says so).
      if (event === "SIGNED_OUT") {
        const deliberate = isDeliberateSignOut();
        // A deliberate sign-out mid-show was already confirmed in useSignOut.
        if (!deliberate && isLiveShowActive()) {
          holdThroughShow();
          return;
        }
        stopHold();
        if (deliberate) {
          clearCache();
          forgetCacheOwner();
          clearMgmtOutbox().catch(() => {});
        }
      }
      next(session);
    });
    return () => {
      window.clearTimeout(bootTimer);
      stopHold();
      sub.subscription.unsubscribe();
    };
  }, []);
  return state;
}

function Protected({ authed, children }: { authed: boolean; children: React.ReactNode }) {
  const loc = useLocation();
  if (!authed) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  return <>{children}</>;
}

/** Boot screen while the session resolves. It ALWAYS offers a way out: even with the
 *  timeout above, a venue network can make this stretch, and the operator must still
 *  be able to retry or reach Quick Show — the runner that needs neither. */
function BootScreen() {
  return (
    // data-cueiq-screen: the packaged app's self-test has to tell six screens apart
    // from the main process, and four of them are a centered card with a Thai
    // "กำลังโหลด…" in it. Matching display text would pin CI to copy AND push Thai
    // through a workflow file; this is one stable token per screen. See
    // desktop/electron/main.cjs's smoke block and desktop/scripts/run-smoke.mjs.
    // The sign-in screen's wrapper (relative isolate + bg-background + the page light
    // as the first element — see ~/pages/Login), so the screens a bad venue network
    // leaves up the longest wear the same stage instead of a flat tinted page.
    <div
      data-cueiq-screen="boot"
      className="relative isolate grid min-h-screen place-items-center bg-background p-4"
    >
      <StageLight />
      <div className="w-full max-w-sm space-y-3">
        <div className="slab rounded-[3px] p-6 text-center">
          <h1 className="flex justify-center">
            <HeaderBrand />
          </h1>
          <p className="mt-3 text-[14px] text-muted-foreground">กำลังโหลด…</p>
          <div className="mt-5 flex justify-center">
            <RefreshButton label="ลองใหม่" />
          </div>
        </div>
        {/* Same Quick Show entry as the login screen (see ~/pages/Login). */}
        <QuickShowLink />
      </div>
    </div>
  );
}

export function App() {
  const { loading, session, offlineAuthed } = useAuth();
  const authed = !!session || offlineAuthed;

  // While loading, the routes stay MOUNTED and only the gated branches show the boot
  // screen (they used to be replaced wholesale by a spinner, which made /my-show
  // unreachable exactly when it is needed most). Quick Show hangs off its own route,
  // so it renders straight away and is never remounted when loading flips.
  return (
    <Routes>
      <Route
        path="/login"
        element={loading ? <BootScreen /> : authed ? <Navigate to="/" replace /> : <Login />}
      />
      {/* QUICK SHOW (โหมดโชว์เดี่ยว, formerly "My Show") — deliberately OUTSIDE the
          auth gate: fully local standalone show runner (no login, no cloud), usable
          on a brand-new machine. Grew out of the emergency player; /emergency and
          /quick-show are aliases (route stays /my-show so saved data/links hold). */}
      <Route path="/my-show" element={<MyShow />} />
      <Route path="/quick-show" element={<Navigate to="/my-show" replace />} />
      <Route path="/emergency" element={<Navigate to="/my-show" replace />} />

      {/* Authenticated app — workspace loaded once, shared with the shell + pages. */}
      <Route
        element={
          loading ? (
            <BootScreen />
          ) : (
            <Protected authed={authed}>
              <WorkspaceProvider>
                <Shell />
              </WorkspaceProvider>
            </Protected>
          )
        }
      >
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/events/new" element={<NewEventPage />} />
        <Route path="/events/:id" element={<EventPage />} />
        <Route path="/events/:id/edit" element={<EditEventPage />} />
        <Route path="/events/:id/run-order" element={<RunOrderPage />} />
        <Route path="/events/:id/run-order/live" element={<RunOrderLivePage />} />
        <Route path="/events/:id/live" element={<LivePage />} />
        <Route path="/events/:id/practice" element={<PracticeRoom />} />
        <Route path="/overview" element={<Overview />} />
        <Route path="/library" element={<Library />} />
        <Route path="/practice" element={<Training />} />
        <Route path="/groups" element={<Artists />} />
        <Route path="/crew" element={<Crew />} />
        {/* Admin needs server-side secrets (service_role/R2) the renderer can't
            bundle, so it opens the web Admin in the system browser. */}
        <Route path="/admin" element={<Admin />} />
        {/* Where the "ทีมงานตอบฟีดแบคของคุณแล้ว" notification lands. Without it
            the catch-all below would bounce that click to the dashboard. */}
        <Route path="/feedback" element={<Feedback />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
