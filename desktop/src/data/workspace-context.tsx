// Loads the signed-in user's workspace once and shares it across the shell + pages
// (mirrors how the web (app)/layout resolves getWorkspace and passes it down).
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  COLD_OFFLINE,
  loadWorkspace,
  readHeldWorkspace,
  type WorkspaceData,
} from "~/data/workspace";

function sameWorkspace(a: WorkspaceData, b: WorkspaceData): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

type WorkspaceCtx = {
  loading: boolean;
  ws: WorkspaceData | null;
  /** The load failed because this machine is offline and has nothing of the account
   *  cached yet (see COLD_OFFLINE) - the Shell asks for the network once. */
  coldOffline?: boolean;
  reload: () => void;
};

const Ctx = createContext<WorkspaceCtx | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{
    loading: boolean;
    ws: WorkspaceData | null;
    coldOffline: boolean;
  }>(() => {
    // The workspace this device holds for the account signed in here opens the Shell at
    // once (0.1.53); the read below still runs and brings it up to date. Nothing held (a
    // fresh install, another account's copy) → the loading state, exactly as before.
    const held = readHeldWorkspace();
    return held
      ? { loading: false, ws: held, coldOffline: false }
      : { loading: true, ws: null, coldOffline: false };
  });

  const reload = useCallback(() => {
    // With a workspace on screen the read is a quiet refresh: never back to the loading
    // state (the Shell would unmount every page for it).
    setState((s) => (s.ws ? s : { ...s, loading: true }));
    loadWorkspace()
      .then((ws) =>
        setState((s) => ({
          loading: false,
          // an answer equal to what is shown keeps the same object - nothing re-renders
          ws: s.ws && sameWorkspace(s.ws, ws) ? s.ws : ws,
          coldOffline: false,
        }))
      )
      .catch((e: unknown) =>
        setState((s) =>
          // a failed refresh leaves the workspace on screen standing
          s.ws
            ? { ...s, loading: false }
            : {
                loading: false,
                ws: null,
                coldOffline: e instanceof Error && e.message === COLD_OFFLINE,
              }
        )
      );
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  // A load that failed retries by itself when the network comes back, so a first launch
  // at the venue fills in the moment someone joins the wifi - no hunting for ลองใหม่.
  const failed = !state.loading && !state.ws;
  useEffect(() => {
    if (!failed) return;
    window.addEventListener("online", reload);
    return () => window.removeEventListener("online", reload);
  }, [failed, reload]);

  return <Ctx.Provider value={{ ...state, reload }}>{children}</Ctx.Provider>;
}

export function useWorkspace(): WorkspaceCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useWorkspace must be used within <WorkspaceProvider>");
  return ctx;
}
