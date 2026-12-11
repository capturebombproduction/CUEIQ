// "แก้ไขตารางเวลาไม่ได้" — reported as a BUG through the in-app channel on
// 2026-06-27 by a Label Staff account, and it is not one: a band's call sheet is
// edited by that band's Ar and by admins, while label-wide staff review and
// approve (lib/permissions.ts's canEditGroup). พี่ confirmed the rule stands
// (2026-08-16) and asked for the missing half — the app saying so.
//
// A disabled field with no explanation is indistinguishable from a broken page,
// and the person who hits it cannot tell which one they are looking at. That is
// what this test protects: not the permission (lib/permissions.test.ts owns
// that), but the sentence.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type { CompletenessResult } from "@/lib/completeness";
import type { EventRow, Group } from "@/lib/types";

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/events/x",
  useSearchParams: () => new URLSearchParams(),
}));

import { EventWorkspace } from "./event-workspace";

const group: Group = {
  id: "g1",
  tenant_id: "t1",
  name: "วงทดสอบ",
  color: null,
  skin: null,
  exempt_from_deadline: false,
  self_photo: false,
  contact_name: null,
  contact_phone: null,
  created_at: "2026-01-01T00:00:00.000Z",
} as Group;

const event = {
  id: "e1",
  tenant_id: "t1",
  group_id: "g1",
  name: "งานทดสอบ",
  event_date: "2026-12-01",
  venue: null,
  event_type: "idol",
  show_start_time: null,
  hard_out_time: null,
  status: "in_progress",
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
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  group,
} as unknown as EventRow & { group: Group | null };

const completeness = { complete: false, missing: [], required: [] } as unknown as CompletenessResult;

const mount = (editable: boolean, readOnlyNote?: string) =>
  render(
    <EventWorkspace
      readOnlyNote={readOnlyNote}
      event={event}
      eventId="e1"
      tenantId="t1"
      editable={editable}
      completeness={completeness}
      eventType="idol"
      showStartTime={null}
      hardOutTime={null}
      schedule={[]}
      setlist={[]}
      micMap={[]}
      members={[]}
      songs={[]}
      lineup={[]}
    />
  );

describe("EventWorkspace · why the page is read-only", () => {
  afterEach(() => {
    window.location.hash = "";
  });

  it("names who CAN edit, instead of leaving the fields dead and silent", () => {
    window.location.hash = "#schedule"; // a tab with fields in it
    mount(false);
    const notice = screen.getByTestId("read-only-notice");
    expect(notice).toBeInTheDocument();
    // Structural on the test id, textual on the two words that carry the whole
    // message — a reader who does not know they lack permission learns the role
    // to ask for.
    expect(notice.textContent).toContain("Ar");
    expect(notice.textContent).toContain("แอดมิน");
  });

  it("says nothing at all to someone who CAN edit", () => {
    window.location.hash = "#schedule";
    mount(true);
    expect(screen.queryByTestId("read-only-notice")).not.toBeInTheDocument();
  });

  // 2026-10-01: the summary is where every member lands, and nothing on it is
  // editable by anyone — the box was the first thing they read, every visit.
  it("is not on the summary, where there is nothing to edit", () => {
    mount(false);
    expect(screen.queryByTestId("read-only-notice")).not.toBeInTheDocument();
  });

  // Offline package, 0.1.53: the desktop event page is read-only for a moment while it
  // checks the copy on disk with the server - for the band's Ar too. "Only the Ar can
  // edit" would be false there, so the page says its own reason in the same place.
  it("says the page's own reason instead of the role line when it gives one", () => {
    window.location.hash = "#schedule";
    mount(false, "แก้ได้เมื่อเช็กข้อมูลล่าสุดเสร็จ");
    const notice = screen.getByTestId("read-only-notice");
    expect(notice.textContent).toContain("แก้ได้เมื่อเช็กข้อมูลล่าสุดเสร็จ");
    expect(notice.textContent).not.toContain("แอดมิน");
  });
});

// Not about read-only, but this file already mounts the workspace. The tab row was
// a hybrid after the redesign: the seg primitive's full-width grid track with the
// page's old flex/wrap layout and bordered, band-filled triggers laid over it —
// four small boxes crammed left in an empty bar. The seg owns the look now; the
// page only keeps unselected labels in foreground ink (2026-09-06: on arrival
// nothing is selected, and grey-on-grey labels read as headings, not buttons).
describe("EventWorkspace · the tab row", () => {
  const cls = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/);

  it("is the seg primitive, not a layout fought over by the page", () => {
    mount(true);
    const list = screen.getByRole("tablist");
    expect(cls(list)).toContain("seg");
    expect(cls(list).filter((k) => /^(flex|flex-wrap|justify-start|h-auto|gap-[\d.]+)$/.test(k))).toEqual([]);
    for (const tab of screen.getAllByRole("tab")) {
      expect(cls(tab).filter((k) => /(^|:)(border|bg-)/.test(k)), tab.textContent ?? "").toEqual([]);
    }
  });

  // Spec G.3 fixed the cause instead of the symptom: Summary is the row's FIRST
  // segment and the default view, so on arrival one segment is always the solid
  // foreground block and the row can never read as a line of headings. (This used
  // to pin the stop-gap: every label forced to foreground ink with nothing chosen.)
  it("on arrival Summary is the one selected segment — the row always reads as a control", () => {
    mount(true);
    const tabs = screen.getAllByRole("tab");
    expect(tabs[0].textContent).toBe("Summary");
    expect(tabs.map((t) => t.getAttribute("data-state"))).toEqual([
      "active",
      ...tabs.slice(1).map(() => "inactive"),
    ]);
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
  });
});

// §J Event, 2026-10-01: the "ดูสรุปงาน / บันทึก / อัปเดต" bar floated over a
// member's first setlist row on first paint — for someone with nothing to save.
// Summary is always one tap away in the sticky segment row above.
describe("EventWorkspace · the save bar is for editors", () => {
  afterEach(() => {
    window.location.hash = "";
  });

  it("is not shown to someone who cannot edit", () => {
    window.location.hash = "#setlist";
    mount(false);
    expect(screen.queryByRole("button", { name: /บันทึก \/ อัปเดต/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /ดูสรุปงาน/ })).toBeNull();
  });

  it("is there for an editor away from the Summary", () => {
    window.location.hash = "#setlist";
    mount(true);
    expect(screen.getByRole("button", { name: /บันทึก \/ อัปเดต/ })).toBeInTheDocument();
  });
});
