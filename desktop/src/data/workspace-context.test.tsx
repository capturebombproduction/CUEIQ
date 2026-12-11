// The workspace provider between loadWorkspace and the Shell. 2026-10-24: a first launch
// with no network now rejects with COLD_OFFLINE (it used to resolve an empty workspace and
// every page said "บัญชีนี้ยังไม่ได้ผูกกับ Label"); the provider has to tell that apart from
// any other failure, and fill in by itself once the wifi joins.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("~/data/workspace", async (orig) => ({
  ...(await orig<typeof import("~/data/workspace")>()),
  loadWorkspace: h.load,
}));

import { COLD_OFFLINE } from "~/data/workspace";
import { WorkspaceProvider, useWorkspace } from "./workspace-context";

function Probe() {
  const { loading, ws, coldOffline } = useWorkspace();
  return (
    <p data-testid="probe">
      {loading ? "loading" : ws ? `ws:${ws.user?.id}` : coldOffline ? "cold" : "failed"}
    </p>
  );
}

const probe = () => screen.getByTestId("probe").textContent;
const WS = { user: { id: "u1", email: null, name: null } };

beforeEach(() => {
  h.load.mockReset();
  window.localStorage.clear();
});

describe("WorkspaceProvider", () => {
  it("marks a COLD_OFFLINE rejection as cold, any other as a plain failure", async () => {
    h.load.mockRejectedValueOnce(new Error(COLD_OFFLINE));
    const a = render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    await waitFor(() => expect(probe()).toBe("cold"));
    a.unmount();

    h.load.mockRejectedValueOnce(new Error("workspace: the membership read failed"));
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    await waitFor(() => expect(probe()).toBe("failed"));
  });

  it("loads again by itself when the network comes back", async () => {
    h.load.mockRejectedValueOnce(new Error(COLD_OFFLINE)).mockResolvedValueOnce(WS);
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    await waitFor(() => expect(probe()).toBe("cold"));
    // "cold" is on screen at the commit; the "online" listener goes on in a passive effect
    // after it. Flush that first - on a loaded CI runner the event once landed before the
    // listener did, and the reload never ran (2026-12-12, c6626d5).
    await act(async () => {});

    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(probe()).toBe("ws:u1"));
    expect(h.load).toHaveBeenCalledTimes(2);
  });

  it("does not reload on 'online' once the workspace is there", async () => {
    h.load.mockResolvedValue(WS);
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    await waitFor(() => expect(probe()).toBe("ws:u1"));

    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(h.load).toHaveBeenCalledTimes(1);
  });
});

// 2026-12-11 (desktop 0.1.53, the offline package, step 5): the workspace this device
// holds for the account signed in here opens the Shell at once - on a joined-but-silent
// venue wifi getUser waits its 5 s first. The stored-session owner check stays the only
// way in: another account's cached workspace is never served.
describe("WorkspaceProvider · the workspace this device holds comes first", () => {
  const HELD = {
    user: { id: "u1", email: "a@x", name: "A" },
    membership: { tenant_id: "t1", role: "admin" },
    tenant: { id: "t1", name: "Label" },
    groups: [],
    groupRoles: [],
    perms: { tenantRole: "admin", groupRoles: [] },
  };
  const signedInAs = (id: string) =>
    window.localStorage.setItem(
      "sb-proj-auth-token",
      JSON.stringify({ user: { id, email: null }, refresh_token: "r" })
    );
  const holdWorkspace = (ws: unknown) =>
    window.localStorage.setItem("cueiq:cache:workspace", JSON.stringify(ws));

  /** Records every ws object the provider handed down, to see identity across renders. */
  const seen: unknown[] = [];
  function Recorder() {
    const { ws } = useWorkspace();
    seen.push(ws);
    return null;
  }
  beforeEach(() => {
    seen.length = 0;
  });

  it("getUser hangs for ever + a held workspace → the children have it on the first render", () => {
    signedInAs("u1");
    holdWorkspace(HELD);
    h.load.mockReturnValue(new Promise(() => {}));
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    expect(probe()).toBe("ws:u1");
  });

  it("another account's cached workspace is NOT served (the stored session is someone else)", () => {
    signedInAs("u2");
    holdWorkspace(HELD);
    h.load.mockReturnValue(new Promise(() => {}));
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    expect(probe()).toBe("loading");
  });

  it("a fresh read replaces the held workspace; an equal one keeps the same object", async () => {
    signedInAs("u1");
    holdWorkspace(HELD);
    let answer!: (ws: unknown) => void;
    h.load.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const a = render(<WorkspaceProvider><Recorder /><Probe /></WorkspaceProvider>);
    const first = seen[0];
    await act(async () => answer(JSON.parse(JSON.stringify(HELD))));
    expect(seen[seen.length - 1]).toBe(first);
    a.unmount();

    seen.length = 0;
    h.load.mockReturnValueOnce(new Promise((r) => (answer = r)));
    render(<WorkspaceProvider><Recorder /><Probe /></WorkspaceProvider>);
    await act(async () => answer({ ...HELD, user: { id: "u1", email: "a@x", name: "Renamed" } }));
    expect((seen[seen.length - 1] as { user: { name: string } }).user.name).toBe("Renamed");
    expect(probe()).toBe("ws:u1");
  });

  it("a failed read leaves the held workspace standing - never the loading or failed state", async () => {
    signedInAs("u1");
    holdWorkspace(HELD);
    h.load.mockRejectedValueOnce(new Error("workspace: the account read failed"));
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    await act(async () => {});
    expect(probe()).toBe("ws:u1");
  });

  it("a cold machine (nothing held) is unchanged: loading, then cold offline", async () => {
    h.load.mockRejectedValueOnce(new Error(COLD_OFFLINE));
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    expect(probe()).toBe("loading");
    await waitFor(() => expect(probe()).toBe("cold"));
  });
});
