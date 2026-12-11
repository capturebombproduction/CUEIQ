// 0.1.53, offline package STEP 8: "On This Device" on the front page.
//
// The readiness badges came from two server reads, so with the venue's wifi dead (or hanging)
// every badge vanished and nothing on the front page said which show this laptop can run.
// Now a held copy + the files in IndexedDB answer with no network (DISPLAY ONLY - the held
// setlist can be older than the server's and must never steer a prepare), and a block under
// the ticket lists the coming shows this device is ready for, each with its own Live Mode
// button (the ticket has one only for the NEXT show; some days have two).
// Harness: event-bundle.auto-prepare.test.tsx (the REAL Dashboard → REAL EventsList → REAL bridge).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { makePerms } from "@/lib/permissions";
import { ConfirmProvider } from "@/components/ui/confirm-dialog";
import { makeSupabaseFake, offline, ok, type RecordedCall } from "@/test/fakes/supabase";
import { setLiveShowActive } from "@/lib/live-guard";
import type { Group } from "@/lib/types";
import type { WorkspaceData } from "~/data/workspace";

const h = vi.hoisted(() => ({
  supa: null as unknown,
  ws: null as unknown,
  events: [] as unknown[],
  toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn(), info: vi.fn(), message: vi.fn() },
  /** file paths that are on this device */
  onDevice: new Set<string>(),
  /** a prefetch waits on this when set */
  gate: null as null | Promise<void>,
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
  getReadiness: vi.fn(async (_eventId: string, targets: { path: string }[]) => {
    const ready = targets.filter((t) => h.onDevice.has(t.path)).length;
    return { total: targets.length, ready, stale: 0, missing: targets.length - ready };
  }),
  prefetchEventAudio: vi.fn(async () => (await h.gate, {
    totalTargets: 1, fetched: 1, skipped: 0, failed: 0, removedStale: 0, noRoom: false,
  })),
  prefetchFailureText: () => ({ title: "failed", description: "other" }),
}));
vi.mock("sonner", () => ({ toast: h.toast, Toaster: () => null }));

import { Dashboard } from "~/pages/dashboard";
import { prefetchEventAudio } from "@/lib/audio-prefetch";
import { resetAutoPrepareMemory } from "@/components/event/events-list";

const TENANT = "tenant-a";
const G1 = {
  id: "g1", tenant_id: TENANT, name: "Seishin Kakumei", color: null, skin: null,
  exempt_from_deadline: false, self_photo: false, contact_name: null, contact_phone: null,
  created_at: "2026-01-01T00:00:00.000Z",
} as Group;

const show = (id: string, date: string, start = "19:00:00") => ({
  id, tenant_id: TENANT, group_id: "g1", name: `Show ${id}`, event_date: date, venue: null,
  event_type: "idol", show_start_time: start, hard_out_time: null, status: "approved",
  deadline: null, last_run_seconds: null, is_template: false, is_practice: false,
  created_at: "2026-01-01T00:00:00.000Z",
  groups: { name: "Seishin Kakumei", color: null, exempt_from_deadline: false },
});
// today = 2026-10-02 (Bangkok); two shows tonight, like 2026-12-20
const EARLY = show("early", "2026-10-02", "14:00:00");
const LATE = show("late", "2026-10-02", "20:00:00");

const path = (song: string) => `${TENANT}/g1/${song}.wav`;
const item = (id: string, eventId: string, songId: string) => ({
  id, event_id: eventId, song_id: songId, title: songId, sort_order: 1, audio_path: null, audio_name: null,
});
const song = (id: string) => ({ id, group_id: "g1", title: id, audio_path: path(id), audio_name: `${id}.wav` });

/** A copy of the show on this device, as the bridge writes it. */
function hold(ev: ReturnType<typeof show>, songs: string[]) {
  window.localStorage.setItem(
    `cueiq:cache:event:${ev.id}`,
    JSON.stringify({
      event: { ...ev, groups: undefined, group: G1 }, schedule: [],
      setlist: songs.map((s, i) => item(`i-${ev.id}-${i}`, ev.id, s)),
      micMap: [], members: [], songs: songs.map(song), lineup: [], role: null,
    })
  );
}

function filtered<T extends Record<string, unknown>>(rows: T[], call: RecordedCall) {
  return rows.filter((r) =>
    call.filters.every((f) =>
      f.op === "eq" ? r[f.column] === f.value : f.op === "in" ? (f.value as unknown[]).includes(r[f.column]) : true
    )
  );
}

function setup({ online, role = "member" }: { online: boolean; role?: string }) {
  const net = <T,>(rows: T) => (online ? ok(rows) : offline());
  const serverItems = [item("i-e1", "early", "s1"), item("i-e2", "early", "s2"), item("i-l1", "late", "s1")];
  h.supa = makeSupabaseFake({
    session: { access_token: "t", refresh_token: "r", user: { id: "u1" } } as never,
    script: {
      events: (c) => (online ? ok(filtered([EARLY, LATE], c)[0] ?? null) : offline()),
      setlist_items: (c) => (online ? ok(filtered(serverItems, c)) : offline()),
      songs: net([song("s1"), song("s2")]),
      schedule_items: net([]),
      mic_assignments: net([]),
      members: net([]),
      event_members: net([]),
      tenant_members: net([]),
    },
  });
  h.ws = {
    user: { id: "u1", email: "u@cueiq.local", name: "พี่พัชร์" },
    membership: { tenant_id: TENANT, role },
    tenant: { id: TENANT, name: "A Lot Of Tone" },
    groups: [G1],
    groupRoles: [{ group_id: "g1", role: "member" }],
    perms: makePerms(role as never, [{ group_id: "g1", role: "member" }]),
  } as unknown as WorkspaceData;
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-02T05:00:00Z"));
  h.events = [EARLY, LATE];
  h.onDevice = new Set();
  h.gate = null;
  (window as unknown as { cueiqNative?: unknown }).cueiqNative = { isElectron: true };
  vi.mocked(prefetchEventAudio).mockClear();
  resetAutoPrepareMemory();
  setLiveShowActive(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.localStorage.clear();
  delete (window as unknown as { cueiqNative?: unknown }).cueiqNative;
});

function mount() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <ConfirmProvider>
        <Dashboard />
      </ConfirmProvider>
    </MemoryRouter>
  );
}

async function settle() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

const block = () => screen.queryByTestId("device-shows");
const rows = () => within(screen.getByTestId("device-shows")).getAllByTestId("device-show");

describe("On This Device: the shows this laptop can run with no internet", () => {
  it("no network, both of tonight's shows held whole → two rows, each with its own Live Mode", async () => {
    setup({ online: false });
    hold(EARLY, ["s1", "s2"]);
    hold(LATE, ["s1"]);
    h.onDevice = new Set([path("s1"), path("s2")]);
    mount();
    await vi.waitFor(() => expect(block()).not.toBeNull());
    const [a, b] = rows();
    expect(rows()).toHaveLength(2);
    expect(within(a).getByText("Show early")).toBeTruthy();
    expect(within(a).getByText("พร้อม")).toBeTruthy();
    expect(within(a).getByRole("link", { name: /Live Mode/ }).getAttribute("href")).toBe("/events/early/live");
    expect(within(b).getByRole("link", { name: /Live Mode/ }).getAttribute("href")).toBe("/events/late/live");
    // the cards' own badges are back too, with no network
    expect(screen.getAllByText("พร้อมออฟไลน์")).toHaveLength(2);
  });

  it("a held show missing a file: no promise and no Live button, and nothing is prepared from it", async () => {
    setup({ online: false });
    hold(EARLY, ["s1", "s2"]);
    hold(LATE, ["s1"]);
    h.onDevice = new Set([path("s1")]); // s2 never arrived
    mount();
    await vi.waitFor(() => expect(block()).not.toBeNull());
    const early = rows().find((r) => within(r).queryByText("Show early"))!;
    expect(early.getAttribute("data-ready")).toBe("false");
    expect(within(early).getByText(/ยังไม่ครบ 1\/2/)).toBeTruthy();
    expect(within(early).queryByRole("link", { name: /Live Mode/ })).toBeNull();
    await settle();
    // held readiness is display only: no button counted from it, no prefetch
    expect(screen.queryByRole("button", { name: /เตรียมทุกงานที่จะถึง/ })).toBeNull();
    expect(prefetchEventAudio).not.toHaveBeenCalled();
  });

  it("four nearer shows not ready and a ready fifth: the block is there, with the ready one in it", async () => {
    setup({ online: false });
    const five = ["d1", "d2", "d3", "d4", "d5"].map((id, i) => show(id, `2026-10-0${i + 2}`));
    h.events = five;
    five.forEach((ev) => hold(ev, ev.id === "d5" ? ["s1"] : ["s2"]));
    h.onDevice = new Set([path("s1")]); // only d5's file is here
    mount();
    await vi.waitFor(() => expect(block()).not.toBeNull());
    expect(rows()).toHaveLength(4);
    const ready = rows().filter((r) => r.getAttribute("data-ready") === "true");
    expect(ready).toHaveLength(1);
    expect(within(ready[0]).getByText("Show d5")).toBeTruthy();
    // still soonest first: the three nearest, then the ready one
    expect(rows().map((r) => r.querySelector("p")?.textContent)).toEqual(["Show d1", "Show d2", "Show d3", "Show d5"]);
  });

  it("nothing ready on this device → no block at all", async () => {
    setup({ online: false });
    hold(EARLY, ["s1"]); // held, but its file is not here
    mount();
    await settle();
    expect(block()).toBeNull();
  });

  it("a member before the show's day sees the show ready, but no Live button (the ticket's rule)", async () => {
    vi.setSystemTime(new Date("2026-09-30T05:00:00Z")); // two days before
    setup({ online: false });
    hold(LATE, ["s1"]);
    h.onDevice = new Set([path("s1")]);
    mount();
    await vi.waitFor(() => expect(block()).not.toBeNull());
    const [late] = rows();
    expect(within(late).getByText("พร้อม")).toBeTruthy();
    expect(within(late).queryByRole("link", { name: /Live Mode/ })).toBeNull();
  });

  it("the web (no desktop bridge) shows no block", async () => {
    setup({ online: false });
    delete (window as unknown as { cueiqNative?: unknown }).cueiqNative;
    hold(LATE, ["s1"]);
    h.onDevice = new Set([path("s1")]);
    mount();
    await settle();
    expect(block()).toBeNull();
  });

  it("a show being prepared says so; the ready one beside it keeps its Live button", async () => {
    setup({ online: true });
    hold(LATE, ["s1"]);
    h.onDevice = new Set([path("s1")]); // early still lacks s2 → auto-prepare takes it
    let open!: () => void;
    h.gate = new Promise((r) => (open = r));
    mount();
    await vi.waitFor(() => expect(within(screen.getByTestId("device-shows")).queryByText(/กำลังเตรียม/)).not.toBeNull());
    const early = rows().find((r) => within(r).queryByText("Show early"))!;
    const late = rows().find((r) => within(r).queryByText("Show late"))!;
    expect(within(early).getByText(/กำลังเตรียม 1\/2/)).toBeTruthy();
    expect(within(late).getByText("พร้อม")).toBeTruthy();
    expect(within(late).getByRole("link", { name: /Live Mode/ })).toBeTruthy();
    await act(async () => open());
  });

  it("online, an older held copy: the prepare takes the SERVER's files, never the held list", async () => {
    setup({ online: true });
    hold(EARLY, ["s1"]); // the server's setlist has s1 + s2
    mount();
    await vi.waitFor(() => expect(vi.mocked(prefetchEventAudio).mock.calls.some((c) => c[0] === "early")).toBe(true));
    const call = vi.mocked(prefetchEventAudio).mock.calls.find((c) => c[0] === "early")!;
    expect((call[1] as { path: string }[]).map((t) => t.path).sort()).toEqual([path("s1"), path("s2")]);
  });
});
