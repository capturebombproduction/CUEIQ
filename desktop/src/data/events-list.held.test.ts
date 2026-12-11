import { describe, it, expect, vi, beforeEach } from "vitest";
import { makeSession, makeSupabaseFake } from "@/test/fakes/supabase";

// 2026-12-11 (desktop 0.1.53, the offline package, step 4): the dashboard shows the list
// this device holds before the network read answers. That read must never touch the
// network, must carry the queued offline edits like every other path, and must be the
// same answer loadEventsList's own cache fallback gives.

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

import { loadEventsList, readHeldEventsList } from "./events-list";

const TENANT = "tenant-a";
const row = (id: string, name: string) => ({
  id,
  tenant_id: TENANT,
  group_id: "g1",
  name,
  event_date: "2026-12-20",
  groups: { name: "Band", color: null, exempt_from_deadline: false },
});

beforeEach(() => {
  h.ops = [];
  h.created = 0;
  h.supa = new Proxy(
    {},
    {
      get() {
        throw new Error("the held read touched the network");
      },
    }
  );
  window.localStorage.clear();
  Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
});

describe("readHeldEventsList · the list this device holds, with no network", () => {
  it("reads the scope's key (group ids in any order) and overlays the queued edits", async () => {
    window.localStorage.setItem(
      `cueiq:cache:events:${TENANT}:g1,g2`,
      JSON.stringify([row("a", "Show A"), row("b", "Show B")])
    );
    h.ops = [{ id: "b", kind: "event.update", patch: { name: "Renamed offline" } }];
    const held = await readHeldEventsList(TENANT, ["g2", "g1"]);
    expect(held?.map((e) => e.name)).toEqual(["Show A", "Renamed offline"]);
    expect(h.created).toBe(0);
  });

  it("null when this scope holds nothing - another scope's list is not served", async () => {
    window.localStorage.setItem(`cueiq:cache:events:${TENANT}:g1,g2`, JSON.stringify([row("a", "A")]));
    expect(await readHeldEventsList(TENANT, ["g1"])).toBeNull();
  });

  it("is the answer loadEventsList falls back to offline", async () => {
    window.localStorage.setItem(`cueiq:cache:events:${TENANT}:g1`, JSON.stringify([row("a", "Show A")]));
    Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
    h.supa = makeSupabaseFake({ session: makeSession() });
    expect(await loadEventsList(TENANT, ["g1"])).toEqual(await readHeldEventsList(TENANT, ["g1"]));
  });
});
