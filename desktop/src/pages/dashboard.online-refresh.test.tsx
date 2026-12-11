// PROBE (venue): a dashboard opened OFFLINE served its list from the cache, yet that read
// stamps lastListRead - so the network coming back within EVENTS_LIST_REFRESH_MS never
// re-reads the list (the 'online' refresh is throttled by a read that never reached the server).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { makePerms } from "@/lib/permissions";
import { ConfirmProvider } from "@/components/ui/confirm-dialog";
import { makeSupabaseFake, ok } from "@/test/fakes/supabase";
import type { Group } from "@/lib/types";
import type { WorkspaceData } from "~/data/workspace";

const h = vi.hoisted(() => ({
  supa: null as unknown,
  ws: null as unknown,
  events: [] as unknown[],
  held: null as unknown[] | null,
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => h.supa }));
vi.mock("~/data/workspace-context", () => ({
  useWorkspace: () => ({ loading: false, ws: h.ws, reload: () => {} }),
}));
vi.mock("~/data/events-list", () => ({
  loadEventsList: vi.fn(() => Promise.resolve(h.events)),
  readHeldEventsList: vi.fn(() => Promise.resolve(h.held)),
}));
vi.mock("~/data/song-library", () => ({ warmSongLibrary: vi.fn() }));
vi.mock("@/components/whats-new", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/whats-new")>()),
  WhatsNew: () => null,
}));

import { Dashboard } from "~/pages/dashboard";
import { loadEventsList } from "~/data/events-list";

const TENANT = "tenant-a";
const G1: Group = {
  id: "g1", tenant_id: TENANT, name: "Seishin Kakumei", color: null, skin: null,
  exempt_from_deadline: false, self_photo: false, contact_name: null, contact_phone: null,
  created_at: "2026-01-01T00:00:00.000Z",
} as Group;
const show = (id: string, name: string) => ({
  id, tenant_id: TENANT, group_id: "g1", name, event_date: "2026-12-20", venue: null,
  event_type: "idol", show_start_time: "19:00:00", hard_out_time: null, status: "approved",
  deadline: null, last_run_seconds: null, is_template: false, is_practice: false,
  created_at: "2026-01-01T00:00:00.000Z",
  groups: { name: "Seishin Kakumei", color: null, exempt_from_deadline: false },
});

beforeEach(() => {
  h.supa = makeSupabaseFake({ script: { events: ok([]) } });
  h.ws = {
    user: { id: "u1", email: "u@x", name: "x" },
    membership: { tenant_id: TENANT, role: "member" },
    tenant: { id: TENANT, name: "L" },
    groups: [G1],
    groupRoles: [{ group_id: "g1", role: "member" }],
    perms: makePerms("member", [{ group_id: "g1", role: "member" }]),
  } as unknown as WorkspaceData;
  vi.mocked(loadEventsList).mockClear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-11T05:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
});

describe("dashboard (hunt 14): opened offline, the network comes back 20 s later", () => {
  it("re-reads the list when 'online' fires (the first read never reached the server)", async () => {
    Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
    h.held = [show("a", "Held Show A")];
    h.events = [show("a", "Held Show A")]; // loadEventsList offline = the cache
    render(
      <MemoryRouter initialEntries={["/"]}>
        <ConfirmProvider>
          <Dashboard />
        </ConfirmProvider>
      </MemoryRouter>
    );
    await screen.findAllByText("Held Show A");
    expect(vi.mocked(loadEventsList)).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date(Date.now() + 20_000));
    Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
    h.events = [show("a", "Held Show A"), show("n", "Added On A Phone")];
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(vi.mocked(loadEventsList)).toHaveBeenCalledTimes(2);
  });
});
