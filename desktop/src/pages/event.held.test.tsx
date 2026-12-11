import { describe, it, expect, vi, beforeEach } from "vitest";
import { useEffect } from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { makePerms } from "@/lib/permissions";
import { makeSupabaseFake, ok } from "@/test/fakes/supabase";
import type { WorkspaceData } from "~/data/workspace";

// ─────────────────────────────────────────────────────────────────────────────
// OFFLINE PACKAGE, STEP 9 (0.1.53): the event page shows this device's copy at once.
//
// On venue wifi that is joined but answers nothing, the page sat on "กำลังโหลดงาน…"
// for the loader's whole budget (8 s + 20 s) with the show already on disk. Now the
// held copy renders at once - READ-ONLY while the server is asked, so no editor is
// ever seeded from a copy the server may have moved past (hunt 6: a stale seed, and
// the next blur writes B over C). The server's answer then decides: equal → the same
// view becomes editable; different → the editors are remounted on the server's data;
// proven gone → the dead end; nothing → today's cached copy, editable.
// EventWorkspace is mocked: it reports its props and counts its mounts.
// ─────────────────────────────────────────────────────────────────────────────

type Load = { bundle: unknown; unreachable: boolean };

const h = vi.hoisted(() => ({
  held: null as unknown,
  /** the network read: settles when the test calls `answer` */
  answer: null as null | ((l: Load) => void),
  reload: null as unknown,
  ws: null as unknown,
  supa: null as unknown,
  mounts: 0,
}));

vi.mock("@/lib/supabase/client", () => ({ createClient: () => h.supa }));
vi.mock("~/data/event-bundle", () => ({
  loadEventBundleStatus: vi.fn(
    () =>
      new Promise((resolve) => {
        h.answer = resolve;
      })
  ),
  loadEventBundle: vi.fn(() => Promise.resolve(h.reload)),
  readHeldBundle: vi.fn(() => Promise.resolve(h.held)),
  heldBundleAt: vi.fn(() => "2026-12-10T11:05:00.000Z"),
}));
vi.mock("~/data/workspace-context", () => ({
  useWorkspace: () => ({ loading: false, ws: h.ws, reload: () => {} }),
}));
vi.mock("@/components/event/event-workspace", async () => {
  const { useRouter } = await import("next/navigation");
  return {
    EventWorkspace: (p: {
      editable: boolean;
      cachedCopy?: boolean;
      readOnlyNote?: unknown;
      schedule: { label: string }[];
    }) => {
      const router = useRouter();
      useEffect(() => {
        h.mounts++;
      }, []);
      return (
        <button
          data-testid="workspace"
          data-editable={String(p.editable)}
          data-cached={String(p.cachedCopy === true)}
          data-note={String(!!p.readOnlyNote)}
          data-label={p.schedule[0]?.label ?? ""}
          onClick={() => router.refresh()}
        />
      );
    },
  };
});
vi.mock("@/lib/notify-client", () => ({ notify: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { EventPage } from "./event";

const EVENT_ID = "ev-1";

function bundle(label: string, fromCache?: true, status = "pending_review") {
  return {
    event: {
      id: EVENT_ID,
      tenant_id: "t1",
      group_id: "g1",
      name: "A Lot Of Tone Fest",
      event_date: "2026-12-13",
      venue: "Moonstar Studio",
      event_type: "festival",
      show_start_time: "19:00:00",
      hard_out_time: null,
      status,
      notes: null,
      share_token: null,
      share_expires_at: null,
      group: { id: "g1", tenant_id: "t1", name: "Seishin Kakumei", skin: null },
    },
    schedule: [{ id: "s1", kind: "stage", label, start_time: "19:00:00", sort_order: 1 }],
    setlist: [],
    micMap: [],
    members: [],
    songs: [],
    lineup: [],
    role: null,
    ...(fromCache ? { fromCache } : {}),
  };
}

const ADMIN: WorkspaceData = {
  user: { id: "u1", email: "u@cueiq.local", name: "U" },
  membership: { tenant_id: "t1", role: "admin" },
  tenant: { id: "t1", name: "A Lot Of Tone" } as never,
  groups: [],
  groupRoles: [],
  perms: makePerms("admin"),
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={[`/events/${EVENT_ID}`]}>
      <Routes>
        <Route path="/events/:id" element={<EventPage />} />
      </Routes>
    </MemoryRouter>
  );
}

const ws = () => screen.getByTestId("workspace");
async function answer(l: Load) {
  await waitFor(() => expect(h.answer).not.toBeNull());
  await act(async () => {
    h.answer!(l);
  });
}

beforeEach(() => {
  h.ws = ADMIN;
  h.held = null;
  h.answer = null;
  h.reload = null;
  h.mounts = 0;
  h.supa = makeSupabaseFake({ script: { run_sequence: ok([]) } });
});

describe("desktop EventPage · the held copy first (offline package, step 9)", () => {
  it("a network that never answers: the held copy is on screen at once - read-only, with the quiet line", async () => {
    h.held = bundle("B", true);
    renderPage();
    const w = await screen.findByTestId("workspace");
    expect(w.getAttribute("data-label")).toBe("B");
    expect(w.getAttribute("data-editable")).toBe("false");
    expect(w.getAttribute("data-cached")).toBe("true");
    // the role line would tell the band's Ar only the Ar can edit - it says why instead
    expect(w.getAttribute("data-note")).toBe("true");
    expect(screen.getByTestId("event-held-note").textContent).toContain("เปิดจากข้อมูลในเครื่อง");
    expect(screen.getByTestId("event-held-note").textContent).toContain("กำลังเช็กข้อมูลล่าสุด");
    // nothing that writes from a copy whose status may be old
    expect(screen.queryByRole("button", { name: /อนุมัติ/ })).toBeNull();
    expect(screen.queryByText("แก้ไขรายละเอียดงาน")).toBeNull();
  });

  it("the server answers the same data: the same view becomes editable - no remount", async () => {
    h.held = bundle("B", true);
    renderPage();
    await screen.findByTestId("workspace");
    await answer({ bundle: bundle("B"), unreachable: false });
    await waitFor(() => expect(ws().getAttribute("data-editable")).toBe("true"));
    expect(ws().getAttribute("data-cached")).toBe("false");
    expect(ws().getAttribute("data-note")).toBe("false");
    expect(screen.queryByTestId("event-held-note")).toBeNull();
    expect(h.mounts).toBe(1);
    // …and what a held copy held back is offered again
    expect(screen.getAllByRole("button", { name: /อนุมัติ/ }).length).toBeGreaterThan(0);
  });

  it("the server answers different data: the editors are remounted on the server's copy", async () => {
    h.held = bundle("B", true);
    renderPage();
    await screen.findByTestId("workspace");
    expect(h.mounts).toBe(1);
    await answer({ bundle: bundle("C"), unreachable: false });
    await waitFor(() => expect(ws().getAttribute("data-label")).toBe("C"));
    expect(ws().getAttribute("data-editable")).toBe("true");
    expect(h.mounts).toBe(2);
    expect(screen.queryByTestId("event-held-note")).toBeNull();
  });

  it("the server proves the show gone: the dead end, not the stored copy", async () => {
    h.held = bundle("B", true);
    renderPage();
    await screen.findByTestId("workspace");
    await answer({ bundle: null, unreachable: false });
    expect(await screen.findByText("ไม่พบงานนี้ หรือไม่มีสิทธิ์เข้าถึง")).toBeTruthy();
    expect(screen.queryByTestId("workspace")).toBeNull();
  });

  it("the read gives up (the cache again): today's cached copy, editable, and the line says so", async () => {
    h.held = bundle("B", true);
    renderPage();
    await screen.findByTestId("workspace");
    await answer({ bundle: bundle("B", true), unreachable: true });
    await waitFor(() => expect(ws().getAttribute("data-editable")).toBe("true"));
    expect(ws().getAttribute("data-cached")).toBe("true");
    expect(screen.getByTestId("event-held-note").textContent).toContain("ยังต่อเซิร์ฟเวอร์ไม่ได้");
    expect(h.mounts).toBe(1);
  });

  it("the read gives up with nothing at all: the held copy stays, editable as a cached copy", async () => {
    h.held = bundle("B", true);
    renderPage();
    await screen.findByTestId("workspace");
    await answer({ bundle: null, unreachable: true });
    await waitFor(() => expect(ws().getAttribute("data-editable")).toBe("true"));
    expect(ws().getAttribute("data-label")).toBe("B");
    expect(screen.queryByText("ลองใหม่")).toBeNull();
  });

  it("opened on a dead network, the network comes back → it reads again in place and the line goes (hunt 14)", async () => {
    h.held = bundle("B", true);
    renderPage();
    await screen.findByTestId("workspace");
    await answer({ bundle: bundle("B", true), unreachable: true });
    expect(screen.getByTestId("event-held-note").textContent).toContain("ยังต่อเซิร์ฟเวอร์ไม่ได้");
    h.reload = bundle("C");
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(ws().getAttribute("data-label")).toBe("C"));
    expect(screen.queryByTestId("event-held-note")).toBeNull();
  });

  it("…and a read that still cannot reach the server keeps what is on screen", async () => {
    h.held = bundle("B", true);
    renderPage();
    await screen.findByTestId("workspace");
    await answer({ bundle: bundle("B", true), unreachable: true });
    h.reload = null;
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(ws().getAttribute("data-label")).toBe("B");
    expect(screen.getByTestId("event-held-note").textContent).toContain("ยังต่อเซิร์ฟเวอร์ไม่ได้");
  });

  it("a refresh that lands while the held copy is checked is that check's answer", async () => {
    h.held = bundle("B", true);
    renderPage();
    await screen.findByTestId("workspace");
    h.reload = bundle("C"); // the Summary tab's router.refresh(), answered by the server
    fireEvent.click(ws());
    await waitFor(() => expect(ws().getAttribute("data-label")).toBe("C"));
    expect(ws().getAttribute("data-editable")).toBe("true");
    expect(h.mounts).toBe(2);
    // the first read lands later with the same server data: nothing more happens
    await answer({ bundle: bundle("C"), unreachable: false });
    expect(h.mounts).toBe(2);
    expect(ws().getAttribute("data-editable")).toBe("true");
  });

  it("nothing held: the loading screen until the read answers, as before", async () => {
    renderPage();
    expect(await screen.findByText("กำลังโหลดงาน…")).toBeTruthy();
    await answer({ bundle: bundle("C"), unreachable: false });
    await waitFor(() => expect(ws().getAttribute("data-editable")).toBe("true"));
    expect(screen.queryByTestId("event-held-note")).toBeNull();
    expect(h.mounts).toBe(1);
  });

  it("the server answered before the disk did: the held copy never replaces it", async () => {
    let releaseHeld: (b: unknown) => void = () => {};
    const { readHeldBundle } = await import("~/data/event-bundle");
    vi.mocked(readHeldBundle).mockImplementationOnce(
      () => new Promise((r) => (releaseHeld = r as (b: unknown) => void)) as never
    );
    renderPage();
    await answer({ bundle: bundle("C"), unreachable: false });
    await waitFor(() => expect(ws().getAttribute("data-label")).toBe("C"));
    await act(async () => releaseHeld(bundle("B", true)));
    expect(ws().getAttribute("data-label")).toBe("C");
    expect(ws().getAttribute("data-editable")).toBe("true");
  });
});
