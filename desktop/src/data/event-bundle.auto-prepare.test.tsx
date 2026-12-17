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

describe("auto-prepare: a show coming up soon reaches this laptop with no click", () => {
  it("pulls the run sheet and the files of a not-ready show in 3 days", async () => {
    mount();
    await vi.waitFor(() => expect(prefetched()).toEqual(["soon"]));
    await settle();
    expect(onDisk("soon")).toBe(true);
    await vi.waitFor(() => expect(screen.getByText("พร้อมออฟไลน์")).toBeTruthy());
    // nothing left to offer
    expect(screen.queryByRole("button", { name: /เตรียมทุกงานที่จะถึง/ })).toBeNull();
  });

  it("leaves a show 30 days out to the button", async () => {
    h.events = [FAR];
    mount();
    expect(await screen.findByRole("button", { name: /เตรียมทุกงานที่จะถึง \(1\)/ })).toBeTruthy();
    await settle();
    expect(prefetched()).toEqual([]);
    expect(onDisk("far")).toBe(false);
  });

  it("a failing show: one toast, and no second try on the next return to the window inside 10 min", async () => {
    h.result = { totalTargets: 1, fetched: 0, skipped: 0, failed: 1, removedStale: 0, noRoom: true };
    mount();
    await vi.waitFor(() => expect(prefetched()).toEqual(["soon"]));
    await settle();
    expect(h.toast.error).toHaveBeenCalledTimes(1);
    expect(h.toast.error.mock.calls[0][1]).toMatchObject({ description: "no room", id: "auto-prepare-failed" });
    // the button stays as the retry
    expect(await screen.findByRole("button", { name: /เตรียมทุกงานที่จะถึง \(1\)/ })).toBeTruthy();

    vi.setSystemTime(new Date("2026-10-02T05:09:00Z"));
    await backToWindow();
    expect(prefetched()).toEqual(["soon"]);

    // past the 10 min: one more try - and still only the one toast this session
    vi.setSystemTime(new Date("2026-10-02T05:11:00Z"));
    await backToWindow();
    await vi.waitFor(() => expect(prefetched()).toEqual(["soon", "soon"]));
    await settle();
    expect(h.toast.error).toHaveBeenCalledTimes(1);
  });

  it("does not start while a show runs on this device", async () => {
    setLiveShowActive(true);
    mount();
    expect(await screen.findByRole("button", { name: /เตรียมทุกงานที่จะถึง \(1\)/ })).toBeTruthy();
    await settle();
    expect(prefetched()).toEqual([]);
    expect(onDisk("soon")).toBe(false);
  });

  it("stops between shows when a show starts mid-run", async () => {
    h.events = [SOON, SOON2];
    h.during = () => setLiveShowActive(true);
    mount();
    await vi.waitFor(() => expect(prefetched().length).toBeGreaterThan(0));
    await settle();
    expect(prefetched()).toEqual(["soon"]);
    expect(onDisk("soon2")).toBe(false);
  });

  it("the nearest show goes first, though the list comes newest date first", async () => {
    // the server's order (events-list.ts: event_date descending). A hotspot that drops or a
    // disk that fills part-way must leave the far show short, never tomorrow's.
    h.events = [SOON2, SOON];
    mount();
    await vi.waitFor(() => expect(prefetched().length).toBe(2));
    await settle();
    expect(prefetched()).toEqual(["soon", "soon2"]);
  });

  it("the button goes nearest first too", async () => {
    const FARTHER = show("farther", "2026-11-20");
    supa = makeSupabaseFake({
      session: { access_token: "t", refresh_token: "r", user: { id: "u1" } } as never,
      script: {
        events: (c) => ok(filtered([FAR, FARTHER], c)[0] ?? null),
        setlist_items: (c) => ok(filtered([...ITEMS, item("i-farther", "farther", "s1")], c)),
        songs: ok(SONGS),
      },
    });
    h.supa = supa;
    h.events = [FARTHER, FAR];
    mount();
    const button = await screen.findByRole("button", { name: /เตรียมทุกงานที่จะถึง \(2\)/ });
    await act(async () => button.click());
    await vi.waitFor(() => expect(prefetched().length).toBe(2));
    await settle();
    expect(prefetched()).toEqual(["far", "farther"]);
  });

  it("does nothing when every show is already here", async () => {
    h.ready = new Set(["soon"]);
    window.localStorage.setItem(
      "cueiq:cache:event:soon",
      JSON.stringify({ event: { ...SOON, groups: undefined, group: G1 }, schedule: [], setlist: [item("i-soon", "soon", "s1")],
        micMap: [], members: [], songs: [], lineup: [], role: null })
    );
    mount();
    await vi.waitFor(() => expect(screen.getByText("พร้อมออฟไลน์")).toBeTruthy());
    await settle();
    expect(prefetched()).toEqual([]);
  });

  it("the web (no desktop bridge) prepares nothing", async () => {
    delete (window as unknown as { cueiqNative?: unknown }).cueiqNative;
    mount();
    await settle();
    expect(prefetched()).toEqual([]);
    expect(onDisk("soon")).toBe(false);
  });
});

// Review 12-11: the dashboard lands the list this device holds first and the server's a
// moment later - two readiness passes. The one over the OLDER list must not answer last
// and put its badges and prepare targets back over the newer list's.
describe("readiness: the pass over the newer list wins", () => {
  it("an older pass that answers last does not replace the newer one", async () => {
    const FAR2 = show("far2", "2026-11-02");
    const items2 = [...ITEMS, item("i-far2", "far2", "s1")];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    supa = makeSupabaseFake({
      session: { access_token: "t", refresh_token: "r", user: { id: "u1" } } as never,
      script: {
        setlist_items: async (c) => {
          const ids = c.filters.find((x) => x.column === "event_id")?.value as string[];
          // the pass over the held list (far only) answers after the server list's
          if (ids.length === 1 && ids[0] === "far") await gate;
          return ok(filtered(items2, c));
        },
        songs: ok(SONGS),
      },
    });
    h.supa = supa;
    vi.mocked(readHeldEventsList).mockResolvedValueOnce([FAR] as never);
    let serverList: (rows: unknown[]) => void = () => {};
    vi.mocked(loadEventsList).mockImplementationOnce(
      () => new Promise((r) => (serverList = r as (rows: unknown[]) => void)) as never
    );
    mount();
    // the held list is on screen and its pass is out (it answers last)…
    expect((await screen.findAllByText("Show far")).length).toBeGreaterThan(0);
    // …then the server's list, with a show added from a phone
    await act(async () => serverList([FAR, FAR2]));
    expect(await screen.findByRole("button", { name: /เตรียมทุกงานที่จะถึง \(2\)/ })).toBeTruthy();
    await act(async () => release());
    await settle();
    expect(screen.getByRole("button", { name: /เตรียมทุกงานที่จะถึง \(2\)/ })).toBeTruthy();
  });
});
