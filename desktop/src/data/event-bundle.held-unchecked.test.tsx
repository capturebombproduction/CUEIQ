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
import { HELD_CHECK_GRACE_MS, resetAutoPrepareMemory } from "@/components/event/events-list";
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
import { getReadiness } from "@/lib/audio-prefetch";

describe("On This Device (hunt 14): the box's พร้อม while the server has not answered", () => {
  it("online, a song added on a phone since Monday: the box must not say พร้อม before the server confirmed", async () => {
    // Monday's copy on disk: one song, its file here
    const SONGS2 = [...SONGS, { id: "s2", group_id: "g1", title: "s2", audio_path: `${TENANT}/g1/s2.wav`, audio_name: "s2.wav" }];
    window.localStorage.setItem(
      "cueiq:cache:event:soon",
      JSON.stringify({ event: { ...SOON, groups: undefined, group: G1 }, schedule: [], setlist: [item("i-soon", "soon", "s1")],
        micMap: [], members: [], songs: SONGS, lineup: [], role: null })
    );
    const onDiskFiles = new Set([`${TENANT}/g1/s1.wav`]);
    vi.mocked(getReadiness).mockImplementation(async (_e: string, targets: { path: string }[]) => {
      const ready = targets.filter((t) => onDiskFiles.has(t.path)).length;
      return { total: targets.length, ready, stale: 0, missing: targets.length - ready };
    });
    // the server now has a second song; its answer is slow (a hotel wifi)
    supa = makeSupabaseFake({
      session: { access_token: "t", refresh_token: "r", user: { id: "u1" } } as never,
      script: {
        setlist_items: () => new Promise(() => {}),
        songs: ok(SONGS2),
      },
    });
    h.supa = supa;
    mount();
    for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    // the instruction: "wait on the first page until On This Device says พร้อม"
    const box = screen.queryByTestId("device-shows");
    expect(box?.textContent ?? "").not.toMatch(/พร้อม(?!เล่น)/);
    // …but the box is there, saying what it knows (the row still counts as on this device)
    expect(screen.getByTestId("device-show-checking")).toBeTruthy();
    expect(screen.getByTestId("device-show").getAttribute("data-ready")).toBe("true");
  });

  it("a joined-but-silent wifi (online, the reads hang): after the grace the device's copy says พร้อม", async () => {
    window.localStorage.setItem(
      "cueiq:cache:event:soon",
      JSON.stringify({ event: { ...SOON, groups: undefined, group: G1 }, schedule: [], setlist: [item("i-soon", "soon", "s1")],
        micMap: [], members: [], songs: SONGS, lineup: [], role: null })
    );
    vi.mocked(getReadiness).mockImplementation(async (_e: string, targets: { path: string }[]) => ({
      total: targets.length, ready: targets.length, stale: 0, missing: 0,
    }));
    supa = makeSupabaseFake({
      session: { access_token: "t", refresh_token: "r", user: { id: "u1" } } as never,
      script: { setlist_items: () => new Promise(() => {}), songs: () => new Promise(() => {}) },
    });
    h.supa = supa;
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-10-02T05:00:00Z"));
    mount();
    for (let i = 0; i < 10; i++) await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByTestId("device-show-checking")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(HELD_CHECK_GRACE_MS - 100); });
    expect(screen.getByTestId("device-show-checking")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(screen.queryByTestId("device-show-checking")).toBeNull();
    expect(screen.getByTestId("device-shows").textContent).toMatch(/พร้อม(?!เล่น)/);
  });

  it("no network (the venue): the device's own copy is all there is to check, so it says พร้อม", async () => {
    window.localStorage.setItem(
      "cueiq:cache:event:soon",
      JSON.stringify({ event: { ...SOON, groups: undefined, group: G1 }, schedule: [], setlist: [item("i-soon", "soon", "s1")],
        micMap: [], members: [], songs: SONGS, lineup: [], role: null })
    );
    vi.mocked(getReadiness).mockImplementation(async (_e: string, targets: { path: string }[]) => ({
      total: targets.length, ready: targets.length, stale: 0, missing: 0,
    }));
    supa = makeSupabaseFake({
      session: { access_token: "t", refresh_token: "r", user: { id: "u1" } } as never,
      script: { setlist_items: () => new Promise(() => {}), songs: () => new Promise(() => {}) },
    });
    h.supa = supa;
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      mount();
      for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      const box = screen.getByTestId("device-shows");
      expect(box.textContent).toMatch(/พร้อม(?!เล่น)/);
      expect(screen.queryByTestId("device-show-checking")).toBeNull();
    } finally {
      onLine.mockRestore();
    }
  });
});
