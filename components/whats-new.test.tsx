// "มีอะไรใหม่" — said once per device per round, never nagging. The restraint is
// what is pinned: gone for good after "เข้าใจแล้ว", back for a NEW round, silent
// when storage refuses, and editor-only items only for editors.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import {
  WhatsNew,
  markWhatsNewSeen,
  readerFor,
  whatsNewItems,
  WHATS_NEW_ROUND,
  WHATS_NEW_DESKTOP_ROUND,
  useWhatsNewUnseen,
  type Reader,
} from "./whats-new";
import { makePerms } from "@/lib/permissions";

const KEY = "cueiq:whats-new-seen";

beforeEach(() => {
  localStorage.clear();
});

const mount = async (canEdit = true) => {
  await act(async () => {
    render(<WhatsNew canEdit={canEdit} />);
  });
};

describe("WhatsNew", () => {
  it("tells a device that has not seen this round what changed", async () => {
    await mount();
    const card = screen.getByTestId("whats-new");
    expect(card).toHaveTextContent("ก๊อปงาน");
    expect(card).toHaveTextContent("ซ้อมตามเซ็ตลิสต์");
  });

  it("tells a PHONE where sign-out went — and only the web below lg, where the More tab exists", async () => {
    // 1023, not 639: the tab bar (and More) shows below lg, so a landscape phone or
    // a portrait iPad has it too. The old "⋯ top right" no longer exists anywhere.
    const mm = vi.spyOn(window, "matchMedia").mockImplementation(
      (q: string) => ({ matches: q.includes("max-width: 1023px"), media: q }) as MediaQueryList
    );
    await mount();
    expect(screen.getByTestId("whats-new")).toHaveTextContent("ออกจากระบบ");
    expect(screen.getByTestId("whats-new")).toHaveTextContent("“More”");
    expect(screen.getByTestId("whats-new")).not.toHaveTextContent("ปุ่มตัวอักษรชื่อคุณ");
    expect(screen.getByTestId("whats-new")).not.toHaveTextContent("⋯ มุมขวาบน");
    document.body.innerHTML = "";
    localStorage.clear();
    (window as unknown as { cueiqNative?: unknown }).cueiqNative = {}; // the desktop app
    try {
      await mount();
      // 0.1.53: the app reads its own round, which says nothing about sign-out (that
      // went with 0.1.52's card) - and never the More tab it does not have.
      expect(screen.getByTestId("whats-new")).not.toHaveTextContent("“More”");
      expect(screen.getByTestId("whats-new")).not.toHaveTextContent("ปุ่มตัวอักษรชื่อคุณ");
      expect(screen.getByTestId("whats-new")).toHaveTextContent("On This Device");
    } finally {
      delete (window as unknown as { cueiqNative?: unknown }).cueiqNative;
      mm.mockRestore();
    }
  });

  it("a wide screen is pointed at the name button, never the More tab it does not have", async () => {
    await mount(); // the test DOM's matchMedia matches nothing — a wide screen
    const card = screen.getByTestId("whats-new");
    expect(card).not.toHaveTextContent("“More”");
    expect(card).toHaveTextContent("ออกจากระบบ");
    expect(card).toHaveTextContent("ปุ่มตัวอักษรชื่อคุณ มุมขวาบน");
  });

  // The redesign removed the floating แจ้งปัญหา button and the header's "⋯" that the
  // 10-01 card pointed phones at. 10-01 is live on main, so a device that closed it
  // holds "2026-10-01" — and was told nothing until the round moved on.
  it("comes back on a device that closed the 2026-10-01 round, and says where แจ้งปัญหา went", async () => {
    expect(WHATS_NEW_ROUND).not.toBe("2026-10-01");
    localStorage.setItem(KEY, "2026-10-01");
    await mount(false); // a member
    const card = screen.getByTestId("whats-new");
    expect(card).toHaveTextContent("Feedback (แจ้งปัญหา)");
    expect(card).toHaveTextContent("ปุ่มแจ้งปัญหาที่ลอยมุมจอไม่มีแล้ว");
    // …and on the two show screens, which have neither the tab bar nor the header
    expect(card).toHaveTextContent("หน้า Live และคุมคิวงาน");
  });

  it("comes back for the current round on a device that closed the 09-28 one", async () => {
    localStorage.setItem(KEY, "2026-09-28");
    await mount(false);
    // the banner's real label — "ซ้อมตามเซ็ต", not the bare "ซ้อม" it was once called
    expect(screen.getByTestId("whats-new")).toHaveTextContent("ปุ่ม “ซ้อมตามเซ็ต”");
  });

  it("goes for good on เข้าใจแล้ว — this round is remembered", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "เข้าใจแล้ว" }));
    expect(screen.queryByTestId("whats-new")).toBeNull();
    document.body.innerHTML = "";
    await mount();
    expect(screen.queryByTestId("whats-new")).toBeNull();
  });

  it("the X closes it for good too", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "ปิด" }));
    document.body.innerHTML = "";
    await mount();
    expect(screen.queryByTestId("whats-new")).toBeNull();
  });

  it("comes back for a NEW round on a device that closed an older one", async () => {
    localStorage.setItem(KEY, "2020-01-01"); // an earlier round, already read
    await mount();
    expect(screen.getByTestId("whats-new")).toBeInTheDocument();
  });

  it("stays silent when the browser refuses storage — never a card on every visit", async () => {
    const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    await mount();
    expect(screen.queryByTestId("whats-new")).toBeNull();
    spy.mockRestore();
  });

  it("does not tell someone who cannot edit about editors' buttons", async () => {
    await mount(false);
    const card = screen.getByTestId("whats-new");
    expect(card).not.toHaveTextContent("ก๊อปงาน");
    expect(card).not.toHaveTextContent("เติมให้พอดี");
    expect(card).toHaveTextContent("ซ้อมตามเซ็ตลิสต์"); // members practise
  });
});

// The same round is also readable from the More sheet's What's New tile, and the
// More tab carries a dot until it is read. Read in either place, it is read
// everywhere — a card that stays up after the sheet showed it, or a dot that stays
// after the card was closed, would teach people to ignore both.
describe("WhatsNew — one round, read once, wherever it was read", () => {
  it("goes when the round is read from the More sheet, without a reload", async () => {
    await mount();
    expect(screen.getByTestId("whats-new")).toBeInTheDocument();
    act(() => markWhatsNewSeen());
    expect(screen.queryByTestId("whats-new")).toBeNull();
    expect(localStorage.getItem(KEY)).toBe(WHATS_NEW_ROUND);
  });

  it("closing the card tells the rest of the app (the More dot listens for this)", async () => {
    const heard = vi.fn();
    window.addEventListener("cueiq:whats-new-seen", heard);
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "เข้าใจแล้ว" }));
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener("cueiq:whats-new-seen", heard);
  });
});

// An item about a button the reader will never see invites the "it doesn't work"
// report this card exists to prevent. Each reader below is what readerFor() builds
// for that role (pinned separately), written out so the item rules read on their own.
const STAFF: Reader = { canEdit: false, canLibrary: false, canPractice: false, seesPracticeButton: false };
const ADMIN: Reader = { canEdit: true, canLibrary: true, canPractice: true, seesPracticeButton: false };
const MEMBER: Reader = { canEdit: false, canLibrary: true, canPractice: true, seesPracticeButton: true };

const LIBRARY = "คลังเพลง";
const BANNER = "หน้าแรก: บอก “นัด”";
const BANNER_BUTTON = "ปุ่ม “ซ้อมตามเซ็ต” บนการ์ดงานถัดไป";
const PRACTICE_ROOM = "ห้องซ้อม: “ซ้อมตามเซ็ตลิสต์”";
const has = (items: string[], part: string) => items.some((t) => t.includes(part));

describe("whatsNewItems — only what THIS reader can reach", () => {
  it("label staff are told nothing about the Library, the home banner or the practice room", () => {
    const items = whatsNewItems(STAFF);
    expect(has(items, LIBRARY)).toBe(false);
    expect(has(items, BANNER)).toBe(false);
    expect(has(items, BANNER_BUTTON)).toBe(false);
    expect(has(items, PRACTICE_ROOM)).toBe(false);
    // …and still hear what is theirs: where sign-out went.
    expect(has(items, "ออกจากระบบ")).toBe(true);
  });

  it("an admin is not told about the banner's practice button — theirs is Live Mode", () => {
    const items = whatsNewItems(ADMIN);
    expect(has(items, BANNER_BUTTON)).toBe(false);
    expect(has(items, "ปุ่ม “ซ้อม")).toBe(false); // under either wording
    // the rest of the home banner, the Library and the practice room are theirs
    expect(has(items, BANNER)).toBe(true);
    expect(has(items, LIBRARY)).toBe(true);
    expect(has(items, PRACTICE_ROOM)).toBe(true);
    expect(has(items, "ก๊อปงาน")).toBe(true); // editor items
  });

  it("a member is told about the banner button by its real name, ซ้อมตามเซ็ต", () => {
    const items = whatsNewItems(MEMBER);
    expect(has(items, BANNER_BUTTON)).toBe(true);
    expect(has(items, LIBRARY)).toBe(true);
    expect(has(items, PRACTICE_ROOM)).toBe(true);
    expect(has(items, "ก๊อปงาน")).toBe(false); // not an editor
    // nobody is pointed at a bare “ซ้อม” button — the banner has no such label
    expect(items.some((t) => t.includes("ปุ่ม “ซ้อม”"))).toBe(false);
  });

  it("an account with no band yet has no Library, so is not told about one", () => {
    expect(has(whatsNewItems({ ...MEMBER, canLibrary: false }), LIBRARY)).toBe(false);
  });

  it("the card itself follows the reader it is given", async () => {
    await act(async () => {
      render(<WhatsNew reader={STAFF} />);
    });
    const card = screen.getByTestId("whats-new");
    expect(card).not.toHaveTextContent(LIBRARY);
    expect(card).not.toHaveTextContent("ห้องซ้อม:");
    expect(card).toHaveTextContent("ออกจากระบบ");
  });

  it("a caller that only knows canEdit (the desktop dashboard) is told what it always was", async () => {
    await act(async () => {
      render(<WhatsNew canEdit={false} />);
    });
    const card = screen.getByTestId("whats-new");
    expect(card).toHaveTextContent(LIBRARY);
    expect(card).toHaveTextContent("ปุ่ม “ซ้อมตามเซ็ต”");
    expect(card).not.toHaveTextContent("ก๊อปงาน");
  });
});

describe("readerFor — the rules the nav and the banner already use", () => {
  const MEMBER_PERMS = makePerms("member", [{ group_id: "g1", role: "member" } as never]);
  const AR_PERMS = makePerms("member", [{ group_id: "g1", role: "artist_manager" } as never]);

  it("label_staff: no Library, no Training, no banner button, edits nothing", () => {
    expect(readerFor(makePerms("label_staff"))).toEqual(STAFF);
  });

  it("admin: everything, except the banner's practice button (canLiveEdit leads with Live Mode)", () => {
    expect(readerFor(makePerms("admin"))).toEqual(ADMIN);
  });

  it("ceo: sees the Library and the practice button, edits nothing", () => {
    expect(readerFor(makePerms("ceo"))).toEqual(MEMBER);
  });

  it("a band member sees the Library and the practice button; an Ar also edits", () => {
    expect(readerFor(MEMBER_PERMS)).toEqual(MEMBER);
    expect(readerFor(AR_PERMS)).toEqual({ ...MEMBER, canEdit: true });
  });

  it("a member with no band at all has no Library", () => {
    expect(readerFor(makePerms("member", [])).canLibrary).toBe(false);
  });

  it("a caller that has already decided canEdit hands it over", () => {
    expect(readerFor(makePerms("admin"), false).canEdit).toBe(false);
    expect(readerFor(MEMBER_PERMS, true).canEdit).toBe(true);
  });
});

// 2026-10-04 (v0.1.30 / v0.1.31): the show-day changes. A device that closed the 10-02
// round holds "2026-10-02" and must be told again; label staff (no Live screen of their
// own) are not; the one-press update is said in the desktop app only.
describe("the 2026-10-04 round", () => {
  const FIRST_DEVICE = "เครื่องที่กดเริ่มโชว์เป็นเครื่องเดียว";
  const HARD_OUT = "แถบด้านบนบอก Hard Out";
  const PAUSED = "นานเกิน 10 นาที กลับมาแบบหยุดรอ";
  const UPDATE = "กดปุ่มอัปเดตมุมขวาบนครั้งเดียว";

  it("comes back on a device that closed the 2026-10-02 round, with the Live changes", async () => {
    localStorage.setItem(KEY, "2026-10-02");
    await mount(false);
    const card = screen.getByTestId("whats-new");
    expect(card).toHaveTextContent(FIRST_DEVICE);
    expect(card).toHaveTextContent(HARD_OUT);
    expect(card).toHaveTextContent(PAUSED);
  });

  it("band people hear the Live changes; label staff do not", () => {
    for (const r of [MEMBER, ADMIN]) {
      const items = whatsNewItems(r);
      expect(has(items, FIRST_DEVICE)).toBe(true);
      expect(has(items, HARD_OUT)).toBe(true);
      expect(has(items, PAUSED)).toBe(true);
    }
    const staff = whatsNewItems(STAFF);
    expect(has(staff, FIRST_DEVICE) || has(staff, HARD_OUT) || has(staff, PAUSED)).toBe(false);
  });

  // 0.1.52's card told the app; from 0.1.53 the app reads only its own round, so the
  // line is gone from both (see "the desktop app's own round" below).
  it("the one-press update: never on the web, and since 0.1.53 not in the app either", () => {
    expect(has(whatsNewItems(MEMBER), UPDATE)).toBe(false);
    (window as unknown as { cueiqNative?: unknown }).cueiqNative = {};
    try {
      expect(has(whatsNewItems(MEMBER), UPDATE)).toBe(false);
    } finally {
      delete (window as unknown as { cueiqNative?: unknown }).cueiqNative;
    }
  });
});

// 2026-10-07: the practice room's set run overlaps songs by the show's "เล่นซ้อน". A device
// that closed the 10-04 round must hear it; only the band's editors hear about the
// button that sets it (a member never sees it); label staff have no practice room.
describe("the 2026-10-07 round", () => {
  const OVERLAP = "ห้องซ้อม: เล่นทั้งเซ็ตแล้วเพลงซ้อนกัน";
  const SET_BUTTON = "ปุ่ม “ตั้งเล่นซ้อน”";

  it("still on the card for a device that closed the 2026-10-04 round", async () => {
    localStorage.setItem(KEY, "2026-10-04");
    await mount(false);
    expect(screen.getByTestId("whats-new")).toHaveTextContent(OVERLAP);
  });

  it("band people hear about the overlap; only editors about the button; staff about neither", () => {
    expect(has(whatsNewItems(MEMBER), OVERLAP)).toBe(true);
    expect(has(whatsNewItems(MEMBER), SET_BUTTON)).toBe(false);
    expect(has(whatsNewItems(ADMIN), OVERLAP)).toBe(true);
    expect(has(whatsNewItems(ADMIN), SET_BUTTON)).toBe(true);
    expect(has(whatsNewItems({ ...MEMBER, canEdit: true }), SET_BUTTON)).toBe(true); // an Ar
    expect(has(whatsNewItems(STAFF), OVERLAP) || has(whatsNewItems(STAFF), SET_BUTTON)).toBe(false);
  });
});

describe("the 2026-10-07b round (the bug hunt)", () => {
  const FADE = "Live: ปุ่ม MC / Auto Mute / Auto Loudness";
  const UNTIMED = "แถวที่ไม่ได้ตั้งเวลา";
  const REVIEW = "กลับไป “รอตรวจ”";

  it("still on the card for a device that closed the 2026-10-07 round", async () => {
    localStorage.setItem(KEY, "2026-10-07");
    await mount(false);
    expect(screen.getByTestId("whats-new")).toHaveTextContent(FADE);
  });

  it("band people hear about Live; only those who change songs about review; staff about none", () => {
    expect(has(whatsNewItems(MEMBER), FADE)).toBe(true);
    expect(has(whatsNewItems(MEMBER), UNTIMED)).toBe(true);
    expect(has(whatsNewItems(MEMBER), REVIEW)).toBe(false);
    expect(has(whatsNewItems({ ...MEMBER, canEdit: true }), REVIEW)).toBe(true); // an Ar
    expect(has(whatsNewItems(STAFF), FADE) || has(whatsNewItems(STAFF), REVIEW)).toBe(false);
  });
});

describe("the 2026-10-17 round (music on an MC row)", () => {
  const ATTACH = "กด “ใส่เพลง” จากคลัง";
  const MC_LEVEL = "เริ่มที่ความดังระดับ MC";
  const NO_SIGNAL = "แก้ “No signal”";

  it("still on the card for a device that closed the 2026-10-07b round", async () => {
    localStorage.setItem(KEY, "2026-10-07b");
    await mount(true);
    expect(screen.getByTestId("whats-new")).toHaveTextContent(ATTACH);
  });

  it("editors hear about ใส่เพลง, band people about the MC level, staff about neither", () => {
    expect(has(whatsNewItems({ ...MEMBER, canEdit: true }), ATTACH)).toBe(true);
    expect(has(whatsNewItems(MEMBER), ATTACH)).toBe(false); // a member cannot edit the set
    expect(has(whatsNewItems(MEMBER), MC_LEVEL)).toBe(true);
    expect(has(whatsNewItems(STAFF), ATTACH) || has(whatsNewItems(STAFF), MC_LEVEL)).toBe(false);
  });

  // 0.1.52's card told the app; from 0.1.53 the app reads only its own round, so the
  // line is gone from both (see "the desktop app's own round" below).
  it("the No signal fix: never on the web (the meter is the desktop's), and since 0.1.53 not in the app either", () => {
    expect(has(whatsNewItems(MEMBER), NO_SIGNAL)).toBe(false);
    (window as unknown as { cueiqNative?: unknown }).cueiqNative = {};
    try {
      expect(has(whatsNewItems(MEMBER), NO_SIGNAL)).toBe(false);
    } finally {
      delete (window as unknown as { cueiqNative?: unknown }).cueiqNative;
    }
  });
});

describe("the 2026-10-17b round (a Loop past its slot, Auto Mute asks)", () => {
  const LOOP = "เล่นต่อได้แม้เกินเวลาของแถว";

  it("comes back on a device that closed the 2026-10-17 round", async () => {
    localStorage.setItem(KEY, "2026-10-17");
    await mount(false);
    expect(screen.getByTestId("whats-new")).toHaveTextContent(LOOP);
  });

  it("band people hear it; label staff do not", () => {
    expect(has(whatsNewItems(MEMBER), LOOP)).toBe(true);
    expect(has(whatsNewItems(STAFF), LOOP)).toBe(false);
  });
});

describe("the 2026-10-17c round (the fades, a minimized window)", () => {
  const FADER = "เฟดแบบเฟดเดอร์มิกเซอร์";
  const MINIMIZED = "ย่อหน้าต่างหรือสลับไปแอปอื่นระหว่างโชว์ได้";

  it("comes back on a device that closed the 2026-10-17b round", async () => {
    localStorage.setItem(KEY, "2026-10-17b");
    await mount(false);
    expect(screen.getByTestId("whats-new")).toHaveTextContent(FADER);
  });

  it("band people hear about the fades; label staff do not", () => {
    expect(has(whatsNewItems(MEMBER), FADER)).toBe(true);
    expect(has(whatsNewItems(STAFF), FADER)).toBe(false);
  });

  // 0.1.52's card told the app; from 0.1.53 the app reads only its own round, so the
  // line is gone from both (see "the desktop app's own round" below).
  it("the minimized window: never on the web (a browser tab still sleeps), and since 0.1.53 not in the app either", () => {
    expect(has(whatsNewItems(MEMBER), MINIMIZED)).toBe(false);
    (window as unknown as { cueiqNative?: unknown }).cueiqNative = {};
    try {
      expect(has(whatsNewItems(MEMBER), MINIMIZED)).toBe(false);
    } finally {
      delete (window as unknown as { cueiqNative?: unknown }).cueiqNative;
    }
  });
});

describe("the 2026-10-17d round (เล่นซ้อน counts the real time)", () => {
  const OVERLAP = "เพลงก่อนหน้าจบตอนเพลงถัดไปเข้า";

  it("band people hear it; label staff do not", () => {
    expect(has(whatsNewItems(MEMBER), OVERLAP)).toBe(true);
    expect(has(whatsNewItems(STAFF), OVERLAP)).toBe(false);
  });
});

describe("the 2026-10-19 round (the practice room's own set)", () => {
  const OWN_SET = "ห้องซ้อม: สร้างเซ็ตเองได้";

  it("comes back on a device that closed the 2026-10-19c round, with the one timing field for editors", async () => {
    expect(WHATS_NEW_ROUND).toBe("2026-10-19d");
    localStorage.setItem(KEY, "2026-10-19c");
    await mount(false);
    expect(screen.getByTestId("whats-new")).toHaveTextContent(OWN_SET);
    // a member never sees the builder's field, so is not told about it
    expect(whatsNewItems(MEMBER)[0]).toContain(OWN_SET);
    expect(has(whatsNewItems(MEMBER), "เข้าหลังเพลงก่อนหน้า (วิ)")).toBe(false);
    expect(has(whatsNewItems(ADMIN), "เข้าหลังเพลงก่อนหน้า (วิ)")).toBe(true);
    // the practice room's waits are every band member's
    expect(has(whatsNewItems(MEMBER), "บวก (รอ")).toBe(true);
  });

  it("band people hear it; label staff do not", () => {
    expect(has(whatsNewItems(MEMBER), OWN_SET)).toBe(true);
    expect(has(whatsNewItems(STAFF), OWN_SET)).toBe(false);
  });
});

// 2026-12 (desktop 0.1.53, the offline package): the desktop app's own round. The web must
// not change for it - a browser that read 2026-10-19d sees no card and no dot - while the app
// (its own storage under file://) is told only the app's new lines, once.
describe("the desktop app's own round (0.1.53)", () => {
  const APP_LINES = ["เตรียมทุกงานที่จะถึง", "On This Device", "Wi-Fi ที่งานต่อติดแต่ใช้ไม่ได้", "ล็อกอินบัญชีเดิม"];
  const asApp = async (fn: () => Promise<void> | void) => {
    (window as unknown as { cueiqNative?: unknown }).cueiqNative = {};
    try {
      await fn();
    } finally {
      delete (window as unknown as { cueiqNative?: unknown }).cueiqNative;
    }
  };
  function Dot() {
    return <span data-testid="dot">{useWhatsNewUnseen() ? "unseen" : "seen"}</span>;
  }
  const mountDot = async () => {
    await act(async () => {
      render(<Dot />);
    });
    return screen.getByTestId("dot").textContent;
  };

  it("the two rounds differ (the app's is not the web's)", () => {
    expect(WHATS_NEW_DESKTOP_ROUND).not.toBe(WHATS_NEW_ROUND);
    expect(WHATS_NEW_ROUND).toBe("2026-10-19d"); // the web's round did not move
  });

  it("an app that read the web's last round gets one card with ONLY the app's new lines", async () => {
    localStorage.setItem(KEY, WHATS_NEW_ROUND);
    await asApp(async () => {
      await mount(false);
      const card = screen.getByTestId("whats-new");
      const lines = [...card.querySelectorAll("li")].map((li) => li.textContent ?? "");
      expect(lines).toHaveLength(APP_LINES.length);
      for (const l of lines) expect(l.startsWith("แอป CueIQ:")).toBe(true);
      for (const part of APP_LINES) expect(card).toHaveTextContent(part);
      expect(card).not.toHaveTextContent(LIBRARY); // nothing from the web's list
      expect(await mountDot()).toBe("unseen");
    });
  });

  it("closing it in the app stores the app's round, and the dot goes", async () => {
    localStorage.setItem(KEY, WHATS_NEW_ROUND);
    await asApp(async () => {
      await mount(false);
      fireEvent.click(screen.getByRole("button", { name: "เข้าใจแล้ว" }));
      expect(localStorage.getItem(KEY)).toBe(WHATS_NEW_DESKTOP_ROUND);
      document.body.innerHTML = "";
      await mount(false);
      expect(screen.queryByTestId("whats-new")).toBeNull();
      expect(await mountDot()).toBe("seen");
    });
  });

  it("a browser that read 2026-10-19d: no card, no dot - the web is as it was", async () => {
    localStorage.setItem(KEY, WHATS_NEW_ROUND);
    await mount(true);
    expect(screen.queryByTestId("whats-new")).toBeNull();
    expect(await mountDot()).toBe("seen");
  });

  it("a fresh browser gets the web's list, and none of the app's lines", async () => {
    await mount(true);
    const card = screen.getByTestId("whats-new");
    expect(card).toHaveTextContent(LIBRARY);
    for (const part of APP_LINES) expect(card).not.toHaveTextContent(part);
    for (const r of [STAFF, ADMIN, MEMBER])
      expect(whatsNewItems(r).some((t) => t.startsWith("แอป CueIQ:"))).toBe(false);
  });

  it("the More sheet's list is never empty, on the web or in the app, for any reader", async () => {
    for (const r of [STAFF, ADMIN, MEMBER]) expect(whatsNewItems(r).length).toBeGreaterThan(0);
    await asApp(() => {
      for (const r of [STAFF, ADMIN, MEMBER]) expect(whatsNewItems(r)).toHaveLength(APP_LINES.length);
    });
  });

  it("marking it read from the More sheet in the app stores the app's round", async () => {
    await asApp(() => {
      markWhatsNewSeen();
      expect(localStorage.getItem(KEY)).toBe(WHATS_NEW_DESKTOP_ROUND);
    });
  });
});
