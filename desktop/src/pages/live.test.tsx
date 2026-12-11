import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { makePerms } from "@/lib/permissions";
import type { EventRow, Group, SetlistItem, Song } from "@/lib/types";
import type { EventBundle } from "~/data/event-bundle";
import type { WorkspaceData } from "~/data/workspace";

// ─────────────────────────────────────────────────────────────────────────────
// THE DESKTOP SHOW RUNNER — the copy that travels to the venue, and the ONLY
// production caller of ShowReadinessCheck.
//
// Round 10's most common defect was a fix that COULD NOT EXECUTE: the guard was
// written, the prop was declared, and nothing ever passed it — green all the way
// to the stage, where a green "พร้อมโชว์ออฟไลน์" sat over a track that plays
// nothing. The repair (passing `setlist` here) is protected by a comment and
// nothing else. THIS is the trace from a real entry point — a route, a bundle, a
// workspace — down to the props the card is actually handed.
//
// The readiness card is MOCKED to a prop recorder on purpose: the subject is the
// WIRING, not the card's own rendering (which components/event/show-readiness-
// check.test.tsx covers against the real thing). LiveMode is mocked for the same
// reason and one more — it is ~2.5k lines of show transport whose mount cost has
// no business inside a prop-wiring test, and its absence is itself an assertion
// in the permission case below.
// ─────────────────────────────────────────────────────────────────────────────

type ReadinessProps = {
  eventId: string;
  targets: { itemId: string; path: string; name: string }[];
  localOnly?: { itemId: string; songId: string; name: string }[];
  setlist?: readonly { id: string; kind: string; title?: string | null }[];
};

const h = vi.hoisted(() => ({
  bundle: null as unknown,
  ws: null as unknown,
  readiness: [] as Record<string, unknown>[],
  /** every render's props of the mocked Live Mode */
  live: [] as Record<string, unknown>[],
  /** The load never answers — a joined-but-black-holed venue network. */
  hang: false,
  /** What this device holds on disk for the show (readHeldBundle), null = nothing. */
  held: null as unknown,
  /** When set, the network read's answer is this promise (a test settles it by hand). */
  net: null as Promise<unknown> | null,
  /** When set, the held read's answer is this promise. */
  heldRead: null as Promise<unknown> | null,
  /** isLiveShowActive() - a sounding show runs on this device. */
  active: false,
  /** How many times the mocked Live Mode MOUNTED (not rendered). */
  mounts: 0,
}));

vi.mock("~/data/event-bundle", () => ({
  loadEventBundle: vi.fn(() => (h.hang ? new Promise(() => {}) : Promise.resolve(h.bundle))),
  loadEventBundleStatus: vi.fn(
    () =>
      h.net ??
      (h.hang ? new Promise(() => {}) : Promise.resolve({ bundle: h.bundle, unreachable: false }))
  ),
  readHeldBundle: vi.fn(() => h.heldRead ?? Promise.resolve(h.held)),
  heldBundleAt: vi.fn(() => "2026-12-10T11:05:00.000Z"),
}));

vi.mock("@/lib/live-guard", async (orig) => ({
  ...(await orig<typeof import("@/lib/live-guard")>()),
  isLiveShowActive: () => h.active,
}));

vi.mock("~/data/workspace-context", () => ({
  useWorkspace: () => ({ loading: false, ws: h.ws, reload: () => {} }),
}));

// Spelled out inline rather than through a shared helper: vi.mock factories are
// hoisted above every top-level binding, so a helper would be in its TDZ when
// live.tsx's own imports run.
vi.mock("@/components/event/show-readiness-check", () => ({
  ShowReadinessCheck: (props: Record<string, unknown>) => {
    h.readiness.push(props);
    return <div data-testid="readiness-card" />;
  },
}));

// `live-root` is the real root's class (pinned in components/event/live-mode.test.tsx):
// the page sizes Live Mode through it at stage size.
vi.mock("@/components/event/live-mode", async () => {
  const { useState } = await vi.importActual<typeof import("react")>("react");
  return {
    LiveMode: (props: Record<string, unknown>) => {
      // a lazy initialiser runs once per MOUNT - how "never remounted" is counted
      useState(() => {
        h.mounts++;
        return 0;
      });
      h.live.push(props);
      return <div data-testid="live-mode" className="live-root" />;
    },
  };
});

import { LivePage } from "./live";
import { loadEventBundleStatus } from "~/data/event-bundle";

const EVENT_ID = "ev-1";
const GROUP_ID = "band-1";

const GROUP: Group = {
  id: GROUP_ID,
  tenant_id: "tenant-a",
  name: "Seishin Kakumei",
} as unknown as Group;

const EVENT: EventRow & { group: Group | null } = {
  id: EVENT_ID,
  tenant_id: "tenant-a",
  group_id: GROUP_ID,
  name: "Summer Live",
  event_date: "2026-08-20",
  venue: "Hall A",
  event_type: "idol",
  show_start_time: "18:00:00",
  hard_out_time: null,
  status: "approved",
  notes: null,
  map_url: null,
  costume_theme: null,
  share_token: null,
  share_expires_at: null,
  deadline: null,
  deadline_note: null,
  last_run_seconds: null,
  last_run_at: null,
  is_template: false,
  is_practice: false,
  created_by: null,
  created_at: "2026-08-01T00:00:00.000Z",
  updated_at: "2026-08-01T00:00:00.000Z",
  group: GROUP,
};

function row(over: Partial<SetlistItem> & { id: string }): SetlistItem {
  return {
    tenant_id: "tenant-a",
    event_id: EVENT_ID,
    kind: "song",
    title: "",
    duration_seconds: 240,
    buffer_before_seconds: 0,
    buffer_after_seconds: 0,
    mic_slots: [],
    notes: null,
    sort_order: 0,
    song_id: null,
    ...over,
  } as SetlistItem;
}

/**
 * Three rows, one per way a row can relate to audio — the whole point of handing
 * the card all three lists:
 *   • row-playable  → linked to a song WITH a master  → a prefetch target;
 *   • row-orphan    → linked to a song the bundle does not carry → local-only
 *                     candidate (bytes may be on this device, or it goes silent);
 *   • row-ghost     → song_id NULL (the library song was deleted out from under
 *                     it) → claimed by NEITHER resolver, visible only through
 *                     `setlist`. This is the row the preflight exists for.
 */
const SETLIST: SetlistItem[] = [
  row({ id: "row-playable", title: "Opening Number", song_id: "song-1", sort_order: 0 }),
  row({ id: "row-orphan", title: "Orphan Link", song_id: "song-gone", sort_order: 1 }),
  row({ id: "row-ghost", title: "Ghost Track", song_id: null, sort_order: 2 }),
];

const SONGS: Song[] = [
  {
    id: "song-1",
    tenant_id: "tenant-a",
    group_id: GROUP_ID,
    title: "Opening Number",
    file_name: "opening.wav",
    duration_seconds: 240,
    language: null,
    category: null,
    copyright_status: "cleared",
    notes: null,
    audio_path: "tenant-a/band-1/opening-abc123.wav",
    audio_name: "opening.wav",
    created_at: "2026-08-01T00:00:00.000Z",
    updated_at: "2026-08-01T00:00:00.000Z",
  },
];

const BUNDLE: EventBundle = {
  event: EVENT,
  schedule: [],
  setlist: SETLIST,
  micMap: [],
  members: [],
  songs: SONGS,
  lineup: [],
  role: "member",
};

/** A band member of GROUP_ID — may VIEW the event (so Live Mode opens to rehearse)
 *  but not live-edit. canViewGroup is the gate live.tsx checks. */
function memberOf(groupId: string): WorkspaceData {
  return {
    user: { id: "u1", email: "seishin-mem@cueiq.local", name: "Member" },
    membership: { tenant_id: "tenant-a", role: "member" },
    tenant: null,
    groups: [],
    groupRoles: [{ group_id: groupId, role: "member" }],
    perms: makePerms("member", [{ group_id: groupId, role: "member" }]),
  };
}

function renderLive() {
  return render(
    <MemoryRouter initialEntries={[`/events/${EVENT_ID}/live`]}>
      <Routes>
        <Route path="/events/:id/live" element={<LivePage />} />
      </Routes>
    </MemoryRouter>
  );
}

/** The props of the LAST render of the mocked card. */
function lastReadinessProps(): ReadinessProps {
  // Index arithmetic, not Array.prototype.at: desktop/tsconfig.json targets ES2020,
  // where `at` does not exist in the lib — the root project's ES2022 lib made this
  // compile in one place and fail in the other.
  const props = h.readiness[h.readiness.length - 1];
  expect(props, "ShowReadinessCheck was never rendered").toBeDefined();
  return props as unknown as ReadinessProps;
}

beforeEach(() => {
  h.bundle = BUNDLE;
  h.ws = memberOf(GROUP_ID);
  h.readiness = [];
  h.live = [];
  h.hang = false;
  h.held = null;
  h.net = null;
  h.heldRead = null;
  h.active = false;
  h.mounts = 0;
});

describe("desktop Show Runner — what the preflight is actually handed", () => {
  it("passes the setlist through, alongside targets and localOnly", async () => {
    renderLive();
    await screen.findByTestId("readiness-card");

    const props = lastReadinessProps();
    expect(props.eventId).toBe(EVENT_ID);

    // THE ASSERTION THIS FILE EXISTS FOR. `setlist` is optional on the card and was
    // omitted for a whole round; omit it again and `silent` is hard-wired to [],
    // the reconciliation never runs, and row-ghost is invisible everywhere.
    expect(props.setlist).toBeDefined();
    expect(props.setlist?.length).toBeGreaterThan(0);
    expect(props.setlist?.map((r) => r.id)).toEqual([
      "row-playable",
      "row-orphan",
      "row-ghost",
    ]);

    // The other two lists must still be the resolved ones, not the raw rows — the
    // card reconciles `setlist` AGAINST them, so handing it three copies of the
    // same thing would make every row look accounted for.
    expect(props.targets?.map((t) => t.itemId)).toEqual(["row-playable"]);
    expect(props.targets?.[0].path).toBe("tenant-a/band-1/opening-abc123.wav");
    expect(props.localOnly?.map((c) => c.itemId)).toEqual(["row-orphan"]);
    expect(props.localOnly?.[0].songId).toBe("song-gone");

    // …and the row neither resolver claimed reaches the card ONLY through setlist.
    const accounted = new Set([
      ...(props.targets ?? []).map((t) => t.itemId),
      ...(props.localOnly ?? []).map((c) => c.itemId),
    ]);
    expect(accounted.has("row-ghost")).toBe(false);
    expect(props.setlist?.some((r) => r.id === "row-ghost")).toBe(true);
  });

  it("mounts Live Mode for a viewer of the band", async () => {
    renderLive();
    expect(await screen.findByTestId("live-mode")).toBeInTheDocument();
  });

  // Live reads the projected end against the Hard Out (lib/live-hard-out.ts) - only if
  // the page hands it the event's day and times.
  it("hands Live Mode the event's day, show start and Hard Out", async () => {
    h.bundle = { ...BUNDLE, event: { ...EVENT, hard_out_time: "18:30:00" } };
    renderLive();
    await screen.findByTestId("live-mode");
    const props = h.live[h.live.length - 1];
    expect(props.eventDate).toBe("2026-08-20");
    expect(props.showStartTime).toBe("18:00:00");
    expect(props.hardOutTime).toBe("18:30:00");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// THE READINESS CARD AND THE ONE-SCREEN STAGE BOARD
//
// At stage size Live Mode's root is exactly 100dvh, overflow hidden, over a FIXED
// 112 px dock. With the card in flow above it, the board started that much lower and
// its bottom — the NOW card's volume row, and Auto Mute / MC / Auto Loudness whenever
// the card opened itself on a missing file (the usual state at call time on the PA
// machine) — sat under the dock's glass. jsdom has no layout: what is pinned is the
// wiring the stylesheet reads, measured once in a real 1280×860 window.
// ─────────────────────────────────────────────────────────────────────────────
describe("desktop Show Runner — the readiness card never pushes the stage board under the dock", () => {
  it("one screen tall at stage: the card takes its share, Live Mode takes the rest", async () => {
    renderLive();
    const live = await screen.findByTestId("live-mode");
    const card = screen.getByTestId("readiness-card").parentElement as HTMLElement;
    const page = card.parentElement as HTMLElement;
    expect(page.querySelector(":scope > .live-root")).toBe(live);

    expect(page).toHaveClass("stage:flex", "stage:flex-col", "stage:h-[100dvh]");
    // the child selector (0,2,0) outranks the root's own `stage:h-[100dvh]` (0,1,0)
    expect(page).toHaveClass(
      "stage:[&>.live-root]:h-auto",
      "stage:[&>.live-root]:min-h-0",
      "stage:[&>.live-root]:flex-1"
    );
    // an opened card scrolls inside its own cap, never squeezes the board off screen
    expect(card).toHaveClass("stage:shrink-0", "stage:overflow-y-auto");
    expect(Array.from(card.classList).some((c) => /^stage:max-h-\[\d+dvh\]$/.test(c))).toBe(true);
  });

  // CQ-20 (desktop part). Below `stage` the card has no row to share: it sits in flow
  // over Live Mode, and an opened one — a long list of missing files, the usual state at
  // call time — pushed the board a screen down. Capped (and scrolling inside itself)
  // there too; `stage:max-h-[30dvh]` still takes over at stage size. Layout: jsdom
  // cannot show that the card really stops at 40 % of the window — that wants a real
  // window below the stage breakpoint.
  it("below stage the card is capped at 40dvh and scrolls inside itself", async () => {
    renderLive();
    await screen.findByTestId("live-mode");
    const card = screen.getByTestId("readiness-card").parentElement as HTMLElement;
    expect(card).toHaveClass("max-h-[40dvh]", "overflow-y-auto");
    // one unprefixed cap only, and the stage one still overrides it
    expect(Array.from(card.classList).filter((c) => c.startsWith("max-h-"))).toEqual(["max-h-[40dvh]"]);
    expect(card).toHaveClass("stage:max-h-[30dvh]");
    // the card stays hidden when it has nothing to say
    expect(card).toHaveClass("empty:hidden");
  });
});

describe("desktop Show Runner — a band that may not open this show", () => {
  it("renders the not-found branch and never mounts Live Mode", async () => {
    // A member of a DIFFERENT band. RLS would refuse the reads anyway, but the page
    // must not depend on that: canViewGroup is the check, and the failure mode being
    // guarded is a Show Runner that mounts (and starts driving audio for) another
    // band's show.
    h.ws = memberOf("some-other-band");

    const { container } = renderLive();

    // The escape hatch back to the dashboard is what marks this branch; matched by
    // its href rather than its Thai label so a copy edit cannot break the test.
    await vi.waitFor(() => {
      expect(container.querySelector('a[href="/dashboard"]')).not.toBeNull();
    });
    expect(screen.queryByTestId("live-mode")).not.toBeInTheDocument();
    expect(screen.queryByTestId("readiness-card")).not.toBeInTheDocument();
    expect(h.readiness).toHaveLength(0);
  });

  it("renders the same branch when the bundle itself is gone", async () => {
    // Deleted event, or an offline cold boot on a device that never opened this
    // show while online — either way there is nothing to run.
    h.bundle = null;

    const { container } = renderLive();

    await vi.waitFor(() => {
      expect(container.querySelector('a[href="/dashboard"]')).not.toBeNull();
    });
    expect(screen.queryByTestId("live-mode")).not.toBeInTheDocument();
  });
});

// The route is immersive: the shell draws no header (no nav, no Quick Show) and the
// .exe has no back button. On a venue network that is joined but black-holed the
// bundle load runs out its budgets (8 s + 20 s) on this screen, so the loading state
// has to carry its own way out — before the redesign the header did.
describe("desktop Show Runner — while the show is still loading", () => {
  it("offers the way back to the event and Quick Show", async () => {
    h.hang = true;
    renderLive();
    expect(screen.getByText("กำลังโหลดโชว์…")).toBeInTheDocument();
    const back = screen.getByRole("link", { name: /กลับ/ });
    expect(back.getAttribute("href")).toBe(`/events/${EVENT_ID}`);
    expect(screen.getByRole("link", { name: /Quick Show/ }).getAttribute("href")).toBe("/my-show");
    expect(screen.queryByTestId("live-mode")).not.toBeInTheDocument();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// OPEN FROM DISK FIRST (desktop 0.1.53, the offline package, step 3)
//
// The venue wifi is joined and silent: navigator.onLine is true, so the loader is
// network-first and waits out 8 s + 20 s before it falls back to the bundle that was
// on disk all along. The page now renders the held copy at once and lets the network
// read catch up - and never touches a running show. Live Mode reads its seeds once at
// mount, so a server answer that DIFFERS from the held copy remounts it before any show
// started (review 12-11: its own refetch needs the realtime channel, and an Admin's quick
// reorder in the first second wrote the older sort_order values); an equal one does not.
// ─────────────────────────────────────────────────────────────────────────────
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const HELD: EventBundle = {
  ...BUNDLE,
  setlist: [row({ id: "row-held", title: "Held Song", song_id: "song-1", sort_order: 0 })],
  fromCache: true,
};

describe("desktop Show Runner — opens from this device's copy first", () => {
  it("network hangs for ever + a held copy → Live Mode is up from the held setlist, with the quiet line", async () => {
    h.hang = true;
    h.held = HELD;
    renderLive();
    await screen.findByTestId("live-mode");
    expect((h.live[h.live.length - 1].items as SetlistItem[]).map((r) => r.id)).toEqual(["row-held"]);
    expect(screen.getByTestId("live-held-note").textContent).toMatch(/^เปิดจากข้อมูลในเครื่อง \(เก็บเมื่อ .+\) · กำลังเช็กข้อมูลล่าสุด…$/);
    expect(screen.queryByText("กำลังโหลดโชว์…")).not.toBeInTheDocument();
  });

  it("then a DIFFERENT server bundle → the readiness card follows the server, Live Mode is remounted on it, the line goes", async () => {
    const net = deferred<unknown>();
    h.net = net.promise;
    h.held = HELD;
    renderLive();
    await screen.findByTestId("live-mode");
    expect(lastReadinessProps().targets.map((t) => t.itemId)).toEqual(["row-held"]);

    await act(async () => net.resolve({ bundle: BUNDLE, unreachable: false }));
    expect(lastReadinessProps().targets.map((t) => t.itemId)).toEqual(["row-playable"]);
    expect(h.live[h.live.length - 1].eventName).toBe("Summer Live");
    expect((h.live[h.live.length - 1].items as SetlistItem[]).map((r) => r.id)).toEqual((BUNDLE.setlist as SetlistItem[]).map((r) => r.id));
    expect(h.mounts).toBe(2);
    expect(screen.queryByTestId("live-held-note")).not.toBeInTheDocument();
  });

  it("an EQUAL server bundle → Live Mode keeps its mount, the line goes", async () => {
    const net = deferred<unknown>();
    h.net = net.promise;
    h.held = { ...BUNDLE, fromCache: true };
    renderLive();
    await screen.findByTestId("live-mode");
    await act(async () => net.resolve({ bundle: BUNDLE, unreachable: false }));
    expect(h.mounts).toBe(1);
    expect(screen.queryByTestId("live-held-note")).not.toBeInTheDocument();
  });

  it("…but while a show RUNS on this device the server bundle is dropped: the page keeps what Live Mode started on", async () => {
    const net = deferred<unknown>();
    h.net = net.promise;
    h.held = HELD;
    renderLive();
    await screen.findByTestId("live-mode");
    h.active = true;
    await act(async () => net.resolve({ bundle: BUNDLE, unreachable: false }));
    expect(lastReadinessProps().targets.map((t) => t.itemId)).toEqual(["row-held"]);
    expect(h.mounts).toBe(1);
    expect(screen.queryByTestId("live-held-note")).not.toBeInTheDocument();
  });

  it("the server PROVES the show gone → the dead end; never while a show runs", async () => {
    let net = deferred<unknown>();
    h.net = net.promise;
    h.held = HELD;
    const first = renderLive();
    await screen.findByTestId("live-mode");
    await act(async () => net.resolve({ bundle: null, unreachable: false }));
    expect(first.container.querySelector('a[href="/dashboard"]')).not.toBeNull();
    expect(screen.queryByTestId("live-mode")).not.toBeInTheDocument();
    first.unmount();

    net = deferred<unknown>();
    h.net = net.promise;
    renderLive();
    await screen.findByTestId("live-mode");
    h.active = true;
    await act(async () => net.resolve({ bundle: null, unreachable: false }));
    expect(screen.getByTestId("live-mode")).toBeInTheDocument();
    expect(h.mounts).toBe(2); // one per render above, none from the answer
  });

  it("the network read gives up (cache again / unreachable) → the held copy stays, the line says so", async () => {
    const net = deferred<unknown>();
    h.net = net.promise;
    h.held = HELD;
    renderLive();
    await screen.findByTestId("live-mode");
    await act(async () => net.resolve({ bundle: { ...BUNDLE, fromCache: true }, unreachable: true }));
    expect((h.live[h.live.length - 1].items as SetlistItem[]).map((r) => r.id)).toEqual(["row-held"]);
    expect(lastReadinessProps().targets.map((t) => t.itemId)).toEqual(["row-held"]);
    expect(screen.getByTestId("live-held-note").textContent).toMatch(/^ยังต่อเซิร์ฟเวอร์ไม่ได้ — ใช้ข้อมูลในเครื่อง/);
  });

  it("opened on a dead network, the network comes back → it asks again, and the card follows the server (hunt 14)", async () => {
    const net = deferred<unknown>();
    h.net = net.promise;
    h.held = HELD;
    renderLive();
    await screen.findByTestId("live-mode");
    await act(async () => net.resolve({ bundle: null, unreachable: true }));
    expect(screen.getByTestId("live-held-note").textContent).toMatch(/^ยังต่อเซิร์ฟเวอร์ไม่ได้/);
    const asked = vi.mocked(loadEventBundleStatus).mock.calls.length;

    h.net = Promise.resolve({ bundle: BUNDLE, unreachable: false });
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(screen.queryByTestId("live-held-note")).not.toBeInTheDocument());
    expect(vi.mocked(loadEventBundleStatus).mock.calls.length).toBe(asked + 1);
    expect(lastReadinessProps().targets.map((t) => t.itemId)).toEqual(["row-playable"]);
    expect(h.mounts).toBe(2);

    // the server has answered: a later 'online' asks nothing more
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(vi.mocked(loadEventBundleStatus).mock.calls.length).toBe(asked + 1);
  });

  it("…and an answer from that second ask never blanks a page the server already filled", async () => {
    const net = deferred<unknown>();
    h.net = net.promise;
    h.held = HELD;
    renderLive();
    await screen.findByTestId("live-mode");
    await act(async () => net.resolve({ bundle: null, unreachable: true }));
    // the wifi flaps: two asks out at once
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    h.net = first.promise;
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    h.net = second.promise;
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    // the first brings the server's show; the second lands later with an anon-looking "gone"
    await act(async () => first.resolve({ bundle: BUNDLE, unreachable: false }));
    expect(screen.queryByTestId("live-held-note")).not.toBeInTheDocument();
    await act(async () => second.resolve({ bundle: null, unreachable: false }));
    expect(screen.getByTestId("live-mode")).toBeInTheDocument();
    expect(lastReadinessProps().targets.map((t) => t.itemId)).toEqual(["row-playable"]);
  });

  it("nothing held → today's loading screen until the network answers, and no line after", async () => {
    const net = deferred<unknown>();
    h.net = net.promise;
    renderLive();
    await act(async () => {});
    expect(screen.getByText("กำลังโหลดโชว์…")).toBeInTheDocument();
    await act(async () => net.resolve({ bundle: BUNDLE, unreachable: false }));
    expect(screen.getByTestId("live-mode")).toBeInTheDocument();
    expect(screen.queryByTestId("live-held-note")).not.toBeInTheDocument();
  });

  it("a held read slower than the network is ignored - the server answer is never replaced by the older copy", async () => {
    const held = deferred<unknown>();
    h.heldRead = held.promise;
    renderLive();
    await screen.findByTestId("live-mode");
    await act(async () => held.resolve(HELD));
    expect((h.live[h.live.length - 1].items as SetlistItem[]).map((r) => r.id)).toEqual([
      "row-playable",
      "row-orphan",
      "row-ghost",
    ]);
    expect(screen.queryByTestId("live-held-note")).not.toBeInTheDocument();
  });

  it("another band's held copy still hits the permission branch", async () => {
    h.hang = true;
    h.held = HELD;
    h.ws = memberOf("some-other-band");
    const { container } = renderLive();
    await vi.waitFor(() => {
      expect(container.querySelector('a[href="/dashboard"]')).not.toBeNull();
    });
    expect(screen.queryByTestId("live-mode")).not.toBeInTheDocument();
  });
});
