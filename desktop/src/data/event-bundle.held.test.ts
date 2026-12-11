import { describe, it, expect, vi, beforeEach } from "vitest";
import { makeSession, makeSupabaseFake, ok } from "@/test/fakes/supabase";

// 2026-12-11 (desktop 0.1.53, the offline package, step 2): a LOCAL-ONLY read of the
// bundle this device holds. pages/live.tsx (step 3) renders from it at once and lets the
// network read catch up, so on a joined-but-silent venue wifi the show is on screen in
// milliseconds instead of after the 8 s + 20 s read budgets. It must never touch the
// network, and it must be the very answer the loader's own fallback gives.

const h = vi.hoisted(() => ({ supa: null as unknown, ops: [] as unknown[], created: 0 }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    h.created++;
    return h.supa;
  },
}));
vi.mock("~/data/mgmt-outbox", () => ({
  pendingMgmtOps: vi.fn(() => Promise.resolve(h.ops)),
  listMgmtConflicts: vi.fn(() => Promise.resolve([])),
  MGMT_OUTBOX_EVENT: "cueiq:mgmt-outbox",
}));

import {
  heldAudioTargets,
  heldBundleAt,
  loadEventBundleStatus,
  readHeldBundle,
  readHeldBundleStatus,
} from "./event-bundle";
import { readCacheKeys } from "~/data/cache";

const EVENT_ID = "eeeeeeee-0000-4000-8000-000000000001";
const TENANT_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const GROUP_ID = "bbbbbbbb-0000-4000-8000-000000000001";
const rawKey = (id: string) => `cueiq:cache:event:${id}`;

function seedBundleCache(extra: Record<string, unknown> = {}): void {
  window.localStorage.setItem(
    rawKey(EVENT_ID),
    JSON.stringify({
      event: { id: EVENT_ID, name: "held show", tenant_id: TENANT_ID, group_id: GROUP_ID, group: null },
      schedule: [],
      setlist: [
        { id: "it-song", event_id: EVENT_ID, song_id: "song-1", title: "A", sort_order: 0 },
        { id: "it-mc", event_id: EVENT_ID, song_id: null, title: "MC", sort_order: 1 },
      ],
      micMap: [],
      members: [],
      songs: [{ id: "song-1", title: "A", audio_path: "songs/a.mp3", audio_name: "a.mp3" }],
      lineup: [],
      role: "member",
      ...extra,
    })
  );
}

/** A client that fails the test the moment anything reads through it. */
const throwingClient = new Proxy(
  {},
  {
    get() {
      throw new Error("the held read touched the network");
    },
  }
);

beforeEach(() => {
  h.ops = [];
  h.created = 0;
  h.supa = throwingClient;
  window.localStorage.clear();
  Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
});

describe("readHeldBundleStatus · what this device holds, with no network", () => {
  it("returns the held copy with the queued edits on top, marked fromCache, and never builds a client", async () => {
    seedBundleCache();
    h.ops = [{ id: EVENT_ID, kind: "event.update", patch: { name: "renamed offline" } }];
    const { bundle, unreachable } = await readHeldBundleStatus(EVENT_ID);
    expect(bundle?.event.name).toBe("renamed offline");
    expect(bundle?.fromCache).toBe(true);
    expect(bundle?.setlist).toHaveLength(2);
    expect(unreachable).toBe(true);
    expect(h.created).toBe(0);
  });

  it("nothing held → null, and unreachable (no copy here is not 'no such show')", async () => {
    expect(await readHeldBundleStatus(EVENT_ID)).toEqual({ bundle: null, unreachable: true });
    expect(await readHeldBundle(EVENT_ID)).toBeNull();
  });

  it("a delete this device queued → null and NOT unreachable (the loader's dead end, not a retry)", async () => {
    seedBundleCache();
    h.ops = [{ id: EVENT_ID, kind: "event.delete" }];
    expect(await readHeldBundleStatus(EVENT_ID)).toEqual({ bundle: null, unreachable: false });
  });

  it("is the same answer the loader falls back to when it is offline", async () => {
    seedBundleCache();
    Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
    h.supa = makeSupabaseFake({ session: makeSession() });
    expect(await loadEventBundleStatus(EVENT_ID)).toEqual(await readHeldBundleStatus(EVENT_ID));
  });
});

describe("heldBundleAt · when the held copy was last brought up to date", () => {
  it("is stamped when a server read lands, and not by a read that fell back to the cache", async () => {
    seedBundleCache();
    expect(heldBundleAt(EVENT_ID)).toBeNull();

    Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
    h.supa = makeSupabaseFake({ session: makeSession() });
    await loadEventBundleStatus(EVENT_ID);
    expect(heldBundleAt(EVENT_ID)).toBeNull();

    Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
    h.supa = makeSupabaseFake({
      session: makeSession(),
      script: {
        events: ok([{ id: EVENT_ID, name: "fresh", tenant_id: TENANT_ID, group_id: GROUP_ID, groups: null }]),
      },
    });
    const before = Date.now();
    await loadEventBundleStatus(EVENT_ID);
    const at = heldBundleAt(EVENT_ID);
    expect(at).not.toBeNull();
    expect(Date.parse(at!)).toBeGreaterThanOrEqual(before - 1000);
  });

  it("is not a bundle: readCacheKeys('event:') never lists it", async () => {
    seedBundleCache();
    window.localStorage.setItem(`cueiq:cache:event-at:${EVENT_ID}`, JSON.stringify("2026-12-11T00:00:00.000Z"));
    expect(readCacheKeys("event:")).toEqual([`event:${EVENT_ID}`]);
    expect(heldBundleAt(EVENT_ID)).toBe("2026-12-11T00:00:00.000Z");
  });
});

describe("heldAudioTargets · the files the held copy would play", () => {
  it("resolves the held setlist against the held songs (a row with no audio is not a target)", async () => {
    seedBundleCache();
    expect(await heldAudioTargets(EVENT_ID)).toEqual([
      { itemId: "it-song", path: "songs/a.mp3", name: "a.mp3" },
    ]);
    expect(h.created).toBe(0);
  });

  it("null when nothing is held, and on the bridge for shared code", async () => {
    expect(await heldAudioTargets(EVENT_ID)).toBeNull();
    const bridge = (window as unknown as { cueiqEventCache?: { heldTargets?: unknown } }).cueiqEventCache;
    expect(bridge?.heldTargets).toBe(heldAudioTargets);
  });
});
