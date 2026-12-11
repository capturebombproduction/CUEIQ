// 0.1.53, offline package STEP 7: a show coming up soon prepares itself.
//
// Before, a show reached this laptop's disk only when someone pressed "เตรียมทุกงานที่จะถึง" (or
// opened the show online once). Forget it and the venue's dead wifi meant no show. Now the
// dashboard, once its readiness reads came back (= online, the session proven), pulls every
// not-ready show dated today … +AUTO_PREPARE_DAYS by itself, the button staying as the retry
// and for shows further out. Harness: event-bundle.prepare-all.test.tsx (the REAL Dashboard →
// REAL EventsList → REAL bridge).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { makePerms } from "@/lib/permissions";
import { ConfirmProvider } from "@/components/ui/confirm-dialog";
import { makeSupabaseFake, ok, type RecordedCall, type SupabaseFake } from "@/test/fakes/supabase";
import { setLiveShowActive } from "@/lib/live-guard";
import type { Group } from "@/lib/types";
import type { WorkspaceData } from "~/data/workspace";

const h = vi.hoisted(() => ({
  supa: null as unknown,
  ws: null as unknown,
  events: [] as unknown[],
  toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn(), info: vi.fn(), message: vi.fn() },
  result: { totalTargets: 1, fetched: 1, skipped: 0, failed: 0, removedStale: 0, noRoom: false },
  /** ids whose files are all on this device */
  ready: new Set<string>(),
  /** runs inside a prefetch, before it resolves */
  during: null as null | ((eventId: string) => void),
}));

vi.mock("@/lib/supabase/client", () => ({ createClient: () => h.supa }));
vi.mock("~/data/workspace-context", () => ({
  useWorkspace: () => ({ loading: false, ws: h.ws, reload: () => {} }),
}));
vi.mock("~/data/events-list", () => ({
  loadEventsList: vi.fn(() => Promise.resolve(h.events)),
  readHeldEventsList: vi.fn(() => Promise.resolve(null)),
}));
vi.mock("~/data/song-library", () => ({ warmSongLibrary: vi.fn() }));
vi.mock("@/lib/audio-prefetch", () => ({
  getReadiness: vi.fn(async (eventId: string, targets: unknown[]) => ({
    total: targets.length,
    ready: h.ready.has(eventId) ? targets.length : 0,
    stale: 0,
    missing: h.ready.has(eventId) ? 0 : targets.length,
  })),
  prefetchEventAudio: vi.fn(async (eventId: string) => {
    h.during?.(eventId);
    if (h.result.failed === 0) h.ready.add(eventId);
    return h.result;
  }),
  prefetchFailureText: (failed: number, noRoom: boolean) => ({
    title: `failed ${failed}`,
    description: noRoom ? "no room" : "other",
  }),
}));
vi.mock("sonner", () => ({ toast: h.toast, Toaster: () => null }));

import { Dashboard } from "~/pages/dashboard";
import { prefetchEventAudio } from "@/lib/audio-prefetch";
import { resetAutoPrepareMemory } from "@/components/event/events-list";
import { loadEventsList, readHeldEventsList } from "~/data/events-list";

const TENANT = "tenant-a";
const G1 = {
  id: "g1", tenant_id: TENANT, name: "Seishin Kakumei", color: null, skin: null,
  exempt_from_deadline: false, self_photo: false, contact_name: null, contact_phone: null,
  created_at: "2026-01-01T00:00:00.000Z",
} as Group;

const show = (id: string, date: string) => ({
  id, tenant_id: TENANT, group_id: "g1", name: `Show ${id}`, event_date: date, venue: null,
  event_type: "idol", show_start_time: "19:00:00", hard_out_time: null, status: "approved",
  deadline: null, last_run_seconds: null, is_template: false, is_practice: false,
  created_at: "2026-01-01T00:00:00.000Z",
  groups: { name: "Seishin Kakumei", color: null, exempt_from_deadline: false },
});
// today = 2026-10-02 (Bangkok)
const SOON = show("soon", "2026-10-05"); // in 3 days
const SOON2 = show("soon2", "2026-10-06");
const FAR = show("far", "2026-11-01"); // in 30 days

const item = (id: string, eventId: string, songId: string) => ({
  id, event_id: eventId, song_id: songId, title: songId, sort_order: 1, audio_path: null, audio_name: null,
});
const ITEMS = [item("i-soon", "soon", "s1"), item("i-soon2", "soon2", "s1"), item("i-far", "far", "s1")];
const SONGS = [{ id: "s1", group_id: "g1", title: "s1", audio_path: `${TENANT}/g1/s1.wav`, audio_name: "s1.wav" }];

function filtered<T extends Record<string, unknown>>(rows: T[], call: RecordedCall) {
  return rows.filter((r) =>
    call.filters.every((f) =>
      f.op === "eq" ? r[f.column] === f.value : f.op === "in" ? (f.value as unknown[]).includes(r[f.column]) : true
    )
  );
}

let supa: SupabaseFake;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-02T05:00:00Z"));
  supa = makeSupabaseFake({
    session: { access_token: "t", refresh_token: "r", user: { id: "u1" } } as never,
    script: {
      events: (c) => ok(filtered([SOON, SOON2, FAR], c)[0] ?? null),
      setlist_items: (c) => ok(filtered(ITEMS, c)),
      songs: ok(SONGS),
      schedule_items: ok([]),
      mic_assignments: ok([]),
      members: ok([]),
      event_members: ok([]),
      tenant_members: ok([]),
    },
  });
  h.supa = supa;
  h.ws = {
    user: { id: "u1", email: "u@cueiq.local", name: "พี่พัชร์" },
    membership: { tenant_id: TENANT, role: "member" },
    tenant: { id: TENANT, name: "A Lot Of Tone" },
    groups: [G1],
    groupRoles: [{ group_id: "g1", role: "member" }],
    perms: makePerms("member", [{ group_id: "g1", role: "member" }]),
  } as unknown as WorkspaceData;
  h.events = [SOON];
  h.ready = new Set();
  h.during = null;
  h.result = { totalTargets: 1, fetched: 1, skipped: 0, failed: 0, removedStale: 0, noRoom: false };
  (window as unknown as { cueiqNative?: unknown }).cueiqNative = { isElectron: true };
  vi.mocked(prefetchEventAudio).mockClear();
  h.toast.error.mockClear();
  resetAutoPrepareMemory();
  setLiveShowActive(false);
});

afterEach(() => {
  setLiveShowActive(false);
  vi.useRealTimers();
  window.localStorage.clear();
  delete (window as unknown as { cueiqNative?: unknown }).cueiqNative;
});

const prefetched = () => vi.mocked(prefetchEventAudio).mock.calls.map((c) => c[0]);
const onDisk = (id: string) => window.localStorage.getItem(`cueiq:cache:event:${id}`) != null;

function mount() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <ConfirmProvider>
        <Dashboard />
      </ConfirmProvider>
    </MemoryRouter>
  );
}

/** Let every pending read / prepare settle (real timers; only Date is faked). */
async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  await vi.waitFor(() => expect(screen.queryByText(/กำลังเตรียม/)).toBeNull());
}

async function backToWindow() {
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await settle();
}

describe("auto-prepare (hunt 14): a list that lands during an auto-prepare", () => {
  it("a show added on a phone (arrives in the server list while the held list's auto-prepare runs) is prepared too", async () => {
    // held list = [SOON] (last time the app was opened); server list = [SOON, SOON2]
    vi.mocked(readHeldEventsList).mockResolvedValueOnce([SOON] as never);
    let serverList: (rows: unknown[]) => void = () => {};
    vi.mocked(loadEventsList).mockImplementationOnce(
      () => new Promise((r) => (serverList = r as (rows: unknown[]) => void)) as never
    );
    let releaseSoon: () => void = () => {};
    const gate = new Promise<void>((r) => (releaseSoon = r));
    vi.mocked(prefetchEventAudio).mockImplementationOnce(async (eventId: string) => {
      await gate; // a big file on home wifi
      h.ready.add(eventId);
      return h.result;
    });
    mount();
    // the held list's pass answered and auto-prepare started on SOON
    await vi.waitFor(() => expect(prefetched()).toEqual(["soon"]));
    // the server's list lands while it is still downloading
    await act(async () => serverList([SOON, SOON2]));
    for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    // the download ends
    await act(async () => releaseSoon());
    await settle();
    for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await settle();
    // SOON2 (in 4 days) must be auto-prepared too
    expect(prefetched()).toContain("soon2");
  });
});

describe("auto-prepare (hunt 14): the newer list's pass answers after the prepare ends", () => {
  it("the closing pass of a prepare started on the held list does not drop a show the server list added", async () => {
    let releaseS: () => void = () => {};
    const gateS = new Promise<void>((r) => (releaseS = r));
    supa = makeSupabaseFake({
      session: { access_token: "t", refresh_token: "r", user: { id: "u1" } } as never,
      script: {
        events: (c) => ok(filtered([SOON, SOON2, FAR], c)[0] ?? null),
        setlist_items: async (c) => {
          const ids = c.filters.find((x) => x.column === "event_id")?.value as string[];
          if (ids.includes("soon2") && !gateDone) { gateDone = true; await gateS; }
          return ok(filtered(ITEMS, c));
        },
        songs: ok(SONGS),
        schedule_items: ok([]), mic_assignments: ok([]), members: ok([]), event_members: ok([]), tenant_members: ok([]),
      },
    });
    let gateDone = false;
    h.supa = supa;
    vi.mocked(readHeldEventsList).mockResolvedValueOnce([SOON] as never);
    let serverList: (rows: unknown[]) => void = () => {};
    vi.mocked(loadEventsList).mockImplementationOnce(
      () => new Promise((r) => (serverList = r as (rows: unknown[]) => void)) as never
    );
    let releaseSoon: () => void = () => {};
    const gate = new Promise<void>((r) => (releaseSoon = r));
    vi.mocked(prefetchEventAudio).mockImplementationOnce(async (eventId: string) => {
      await gate;
      h.ready.add(eventId);
      return h.result;
    });
    mount();
    await vi.waitFor(() => expect(prefetched()).toEqual(["soon"]));
    await act(async () => serverList([SOON, SOON2]));
    for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => releaseSoon()); // the prepare ends while the new list's pass is out
    for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => releaseS()); // ...which answers now
    await settle();
    for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await settle();
    expect(screen.getAllByText("Show soon2").length).toBeGreaterThan(0);
    expect(prefetched()).toContain("soon2");
  });
});
