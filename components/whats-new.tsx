"use client";

import { useEffect, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { canEditAnyGroup, canLiveEdit, canViewLibrary, type Perms } from "@/lib/permissions";

/**
 * "มีอะไรใหม่" — a short card on All Events, once per device per round of changes.
 *
 * Why it exists: this project's most repeated lesson is that a feature nobody is
 * told about does not exist. Autosave, the approval queue and the push switch
 * were each reported as "it doesn't work" while working. 2026-09-28 shipped a
 * day's worth of things the band will only benefit from if they know to look —
 * the copy dialog's stage time, the fill-to-fit button, the set run in practice.
 * พี่ asked for it to be said in the app, not only in the group chat.
 *
 * Same restraint as the push nudge: inline (never a modal over the page), gone for
 * good on "เข้าใจแล้ว", and SILENT when the browser will not remember — a card that
 * reappears on every visit is how people learn to ignore the next one.
 *
 * Only what the reader can use: an item about an editor's button is left out for
 * someone who will never see that button — telling a member about it invites the
 * very "it doesn't work" report this card exists to prevent. (The iPhone "add to
 * home screen" step is deliberately NOT here: PushNudge owns it, and knows to say
 * "open in Safari first" inside LINE, where that step does not exist.)
 *
 * To announce a later round: change ROUND and ITEMS. A new ROUND shows again on
 * every device; the old key is simply never read.
 */
// 2026-10-02: the redesign's round, shown once more to every device. The 10-01
// round (live on main) told phones sign-out was behind "⋯ มุมขวาบน" — the redesign
// removed that "⋯" AND the floating แจ้งปัญหา button, and a device that had closed the
// 10-01 card would never have been told either, because seen() compares the ROUND
// only. So: a new ROUND, with where everything went — the More tab below lg, the
// name button top right on a wide screen and in the desktop app, ⋯ on the two show
// screens. The older items stay below for anyone who never saw them.
// 2026-10-04 (v0.1.30 / v0.1.31): what changed for the people who run or watch a show -
// the first device is the show and every other device only watches (and follows its
// song, clock and levels), Live reads the Hard Out, a show left open for long comes
// back paused, and the desktop app's one-press update. The 10-02 items stay below.
// 2026-10-07: the practice room's set run overlaps songs the way the show's setlist
// says ("เล่นซ้อน"), and the band's editors set those seconds from the room.
// 2026-10-07b (same night, the bug hunt): what changed in hand for the band - the fade
// keys, an untimed row, and a reviewed song going back to review when it is changed.
// 2026-10-17: music on an MC / SE / interlude row straight from the setlist (it took a song
// row turned into MC by hand), an MC's music starting at the MC level, and the desktop app's
// false "No signal" on a second run after จบโชว์.
// 2026-10-17b (same night): a Loop row plays past its slot until Auto Mute, and Auto Mute
// asks whether the show is over.
// 2026-10-17c (the audio-player upgrades, พี่ "ทำหมด"): the fade keys move like a mixer's
// fader (lib/fade.ts), and in the desktop app a minimized window no longer stalls a fade or
// Auto's clock mid-show.
// 2026-10-17d (พี่: "ตัวนับเวลายังไม่คำนวนเวลาจริงใหม่"): a row the next one comes in over ends
// when it comes in, on every screen that counts (lib/time.ts runSecondsOf).
// 2026-10-19 (พี่: "ห้องซ้อมมันล็อค setlist ตามงาน อยากให้สามารถสร้างเองได้"): the room's own set.
// 2026-10-19b (พี่, same day): the setlist's เล่นซ้อน + เผื่อเวลาหลัง are one field.
// 2026-10-19c: that field's name, "เข้าหลังเพลงก่อนหน้า", the same in the practice room, with
// what the number does in words under it - told again to the devices that read 19b's name.
// 2026-10-19d (พี่: "ในเทรนนิ่งยังกดเป็นค่าบวกไม่ได้"): the practice room takes a positive one
// too, and its set run really waits.
const ROUND = "2026-10-19d";
// 2026-12 (desktop 0.1.53, the offline package): the DESKTOP APP gets a round of its own.
// Its lines are about the app only, and the web must not change for them - so a device
// reads one round or the other: the app reads DESKTOP_ROUND and is told only the items
// tagged with it; a browser reads ROUND and is told only the untagged items. A browser
// that has read 2026-10-19d sees no card and no dot; the app (its own storage, under
// file://) sees one card with only its new lines. The app's older desktop-only lines
// (the one-press update, No signal, a minimized window) went with 0.1.52's card.
// A later round for everyone: bump both.
const DESKTOP_ROUND = "2026-12-desktop-0.1.53";
/** For tests that need "this device already read the current round" - the web's. */
export const WHATS_NEW_ROUND = ROUND;
/** The same, for the desktop app. */
export const WHATS_NEW_DESKTOP_ROUND = DESKTOP_ROUND;
const KEY = "cueiq:whats-new-seen";
/** Fired when this round is marked read, so every surface that shows it (the card
 *  here, the More sheet's tile, the tab bar's dot) agrees without a reload. */
const SEEN_EVENT = "cueiq:whats-new-seen";

/**
 * Who is reading — what the round may say to THIS account. An item about a button
 * the reader will never see invites exactly the "it doesn't work" report this card
 * exists to prevent, so each item is tagged with the reader it is true for.
 *
 *  · canEdit            edits some band's shows (admin, or an Ar)
 *  · canLibrary         has the Library (not label staff, who work from Overview)
 *  · canPractice        has Training / the practice rooms, AND the home page's
 *                       banner — label staff have neither (the web sends them to
 *                       /overview, main-nav leaves Training out of their tabs)
 *  · seesPracticeButton the banner's "ซ้อมตามเซ็ต" button — everyone with a practice
 *                       room except an admin, whose second button is Live Mode
 *                       (canLiveEdit; components/event/events-list.tsx)
 */
export interface Reader {
  canEdit: boolean;
  canLibrary: boolean;
  canPractice: boolean;
  seesPracticeButton: boolean;
}

/** The old one-flag reader: no one is told less than before. For callers that only
 *  know `canEdit` (the desktop dashboard). */
const everyone = (canEdit: boolean): Reader => ({
  canEdit,
  canLibrary: true,
  canPractice: true,
  seesPracticeButton: true,
});

/** The Reader for an account, from the same rules the nav and the banner use.
 *  `canEdit` defaults to "edits some band" and can be given where the caller has
 *  already decided it (the layout and the dashboard each did, before this existed). */
export function readerFor(perms: Perms, canEdit = canEditAnyGroup(perms)): Reader {
  const canPractice = perms.tenantRole !== "label_staff";
  return {
    canEdit,
    canLibrary: canViewLibrary(perms),
    canPractice,
    seesPracticeButton: canPractice && !canLiveEdit(perms),
  };
}

/** `round`: set only on the desktop app's own lines (DESKTOP_ROUND) - see above. */
type Item = { text: string; who?: (r: Reader) => boolean; only?: () => boolean; round?: string };

const editors = (r: Reader) => r.canEdit;
/** People in a band - who open a show's Live screen (label staff work from Overview;
 *  canPractice is the same "not label staff" the nav uses). */
const bandPeople = (r: Reader) => r.canPractice;

/** The desktop app (its own update button), never a browser. */
const desktopApp = () => !!(window as unknown as { cueiqNative?: unknown }).cueiqNative;

/** The web below lg — where the bottom tab bar (and its More tab) exists. Not the
 *  desktop app (its own shell) and not a wide browser (the tools sit behind the
 *  header's avatar there). */
const phoneWeb = () =>
  !(window as unknown as { cueiqNative?: unknown }).cueiqNative &&
  window.matchMedia?.("(max-width: 1023px)").matches === true;

/** The round THIS device reads (browser only - it looks for the app's bridge). */
const roundNow = () => (desktopApp() ? DESKTOP_ROUND : ROUND);

const ITEMS: Item[] = [
  // --- the desktop app's own round (DESKTOP_ROUND) ---
  {
    // R10: the auto-prepare runs only while the app is OPEN on the first page, online -
    // a laptop shut all week holds nothing, so never "ไม่ต้องทำอะไร".
    text: "แอป CueIQ: งานใน 7 วันข้างหน้าเตรียมลงเครื่องให้เอง — เปิดแอปตอนมีเน็ตก่อนออกจากบ้าน แล้วรอที่หน้าแรกจนกล่อง “On This Device” ขึ้น ‘พร้อม’ · ปุ่ม “เตรียมทุกงานที่จะถึง” ใช้กดซ้ำเมื่อเตรียมไม่ครบ หรือสำหรับงานที่ไกลกว่านั้น",
    only: desktopApp,
    round: DESKTOP_ROUND,
  },
  {
    // device-shows.tsx: the Live Mode button is there for an admin any day, for everyone
    // on the show's own day (events-list canLive).
    text: "แอป CueIQ: หน้าแรกมีกล่อง “On This Device” — งานที่ขึ้น ‘พร้อม’ เล่นได้โดยไม่ต้องใช้เน็ต และกด Live Mode จากตรงนั้นได้เลย (วันงาน — แอดมินกดได้ทุกวัน)",
    only: desktopApp,
    round: DESKTOP_ROUND,
  },
  {
    text: "แอป CueIQ: งานที่เตรียมไว้แล้วเปิดได้ทันที แม้ Wi-Fi ที่งานต่อติดแต่ใช้ไม่ได้ — ไม่ต้องรอหน้าโหลด",
    only: desktopApp,
    round: DESKTOP_ROUND,
  },
  {
    // Q1 (cache-owner.ts + auth-portal-guard.ts)
    text: "แอป CueIQ: Wi-Fi ที่ต้องล็อกอินผ่านหน้าเว็บก่อนใช้ ไม่ทำให้แอปหลุดจากบัญชีแล้ว · ถ้าแอปหลุดจากบัญชีเอง (ไม่ได้กดออกจากระบบ) ข้อมูลงานในเครื่องยังอยู่ — ล็อกอินบัญชีเดิมแล้วใช้ต่อได้",
    only: desktopApp,
    round: DESKTOP_ROUND,
  },
  // --- the web's round (ROUND) ---
  {
    text: "เซ็ตลิสต์: “เล่นซ้อน” กับ “เผื่อเวลาหลัง” รวมเป็นช่องเดียว “เข้าหลังเพลงก่อนหน้า (วิ)” — ติดลบ = เล่นซ้อนเพลงก่อนหน้า, บวก = รอหลังเพลงก่อนหน้าจบ, ใต้ช่องบอกความหมายของตัวเลขให้ · เพลงแรกไม่มีช่องนี้ (ค่าเผื่อเวลาเดิมย้ายให้แล้ว เวลารวมเท่าเดิม)",
    who: editors,
  },
  {
    text: "ห้องซ้อม: สร้างเซ็ตเองได้ — เลือก “เซ็ตของห้องนี้ (สร้างเอง)” ใน Setlist แล้วเพิ่มเพลง เรียงลำดับ ตั้ง “เข้าหลังเพลงก่อนหน้า” ได้ทั้งติดลบ (เล่นซ้อน) และบวก (รอ — เล่นทั้งเซ็ตจะเว้นให้จริง) ไม่กระทบเซ็ตลิสต์ของงานจริง",
    who: (r) => r.canPractice,
  },
  {
    text: "เล่นซ้อน: นับเวลาตามจริงทุกหน้า — เพลงก่อนหน้าจบตอนเพลงถัดไปเข้า (4:00 ซ้อน -5 วิ = 3:55) แล้วเพลงถัดไปนับเต็มความยาวของมัน",
    who: bandPeople,
  },
  {
    text: "Live: Auto Mute / MC / Auto Loudness เฟดแบบเฟดเดอร์มิกเซอร์ — เสียงค่อย ๆ เบาลงจนเงียบอย่างเป็นธรรมชาติ ไม่ดังค้างแล้วดับวูบตอนท้าย",
    who: bandPeople,
  },
  {
    text: "Live: เพลงที่ตั้ง Loop เล่นต่อได้แม้เกินเวลาของแถว (Manual / แถวสุดท้าย) จนกด Auto Mute — และกด Auto Mute แล้วจะถามว่า “จบการแสดงเลยไหม?”",
    who: bandPeople,
  },
  {
    text: "เซ็ตลิสต์: แถว MC / SE / Interlude ฯลฯ กด “ใส่เพลง” จากคลังได้เลย — ชื่อและความยาวของแถวคงเดิม, MC เล่นวน (Loop) ให้ ปิด Loop หรือเอาเพลงออกได้ที่แถว",
    who: editors,
  },
  {
    text: "Live: เพลงประกอบในแถว MC เริ่มที่ความดังระดับ MC (20%) — ปรับเองได้เหมือนเดิม",
    who: bandPeople,
  },
  {
    text: "Live: ปุ่ม MC / Auto Mute / Auto Loudness ปรับเสียงเพลงที่กำลังดังอยู่ แม้คิวแถวถัดไปไว้แล้ว — ปรับแค่ช่วงนั้น เพลงกลับมาดังเท่าที่ตั้งไว้เมื่อเล่นรอบหน้า",
    who: bandPeople,
  },
  {
    text: "Live: แถวที่ไม่ได้ตั้งเวลา (0:00 เช่น ถ่ายรูป) ไม่ขึ้นเตือนเกินเวลาแล้ว — นับเวลาที่ใช้ขึ้นแทน",
    who: bandPeople,
  },
  {
    // only an editor changes a song's file or title (guard_song_update)
    text: "คลังเพลง: เพลงที่ตรวจลิขสิทธิ์แล้ว ถ้าเปลี่ยนไฟล์เสียงหรือชื่อเพลง จะกลับไป “รอตรวจ” ให้แอดมินตรวจอีกครั้ง",
    who: (r) => r.canEdit && r.canLibrary,
  },
  {
    text: "ห้องซ้อม: เล่นทั้งเซ็ตแล้วเพลงซ้อนกันตาม “เล่นซ้อน” ในเซ็ตลิสต์ของงาน — เพลงถัดไปเข้าก่อนเพลงก่อนหน้าจบกี่วินาที เหมือนใน Live",
    who: (r) => r.canPractice,
  },
  {
    // the button is the band editor's (setlist_items is theirs to write)
    text: "ห้องซ้อม: ปุ่ม “ตั้งเล่นซ้อน” ใต้เซ็ตลิสต์ — กด − / + ตั้งวินาที บันทึกลงเซ็ตลิสต์ของงาน (Live ใช้ค่าเดียวกัน)",
    who: (r) => r.canEdit && r.canPractice,
  },
  {
    text: "Live: เครื่องที่กดเริ่มโชว์เป็นเครื่องเดียวที่คุมโชว์และมีเสียง — เครื่องที่เปิดตามมาดูได้อย่างเดียว เพลง เวลา และระดับเสียงตามเครื่องนั้น",
    who: bandPeople,
  },
  {
    text: "Live: แถบด้านบนบอก Hard Out ของงาน — เหลือก่อน Hard Out เท่าไหร่ และขึ้นเตือนเมื่อคาดว่าจะเกิน",
    who: bandPeople,
  },
  {
    text: "Live: โชว์ที่เปิดค้างไว้นานเกิน 10 นาที กลับมาแบบหยุดรอ — เพลงไม่ขึ้นเอง กดเล่นเมื่อพร้อม",
    who: bandPeople,
  },
  {
    // 2026-10-01 said "⋯ มุมขวาบน"; the redesign moved these to the More tab, and a
    // card that points at a button that no longer exists is worse than no card.
    text: "หน้าตาใหม่: ธีม สีวง เปลี่ยนรหัสผ่าน ออกจากระบบ และ Feedback (แจ้งปัญหา) อยู่ในแท็บ “More” มุมขวาล่าง — ปุ่มแจ้งปัญหาที่ลอยมุมจอไม่มีแล้ว",
    only: phoneWeb,
  },
  {
    // A wide browser and the desktop app have no tab bar: the same tools sit behind
    // the account button (the user's initial) at the right of the header.
    text: "หน้าตาใหม่: ธีม สีวง เปลี่ยนรหัสผ่าน ออกจากระบบ และ Feedback (แจ้งปัญหา) อยู่ที่ปุ่มตัวอักษรชื่อคุณ มุมขวาบน — ปุ่มแจ้งปัญหาที่ลอยมุมจอไม่มีแล้ว",
    only: () => !phoneWeb(),
  },
  { text: "หน้า Live และคุมคิวงาน: แจ้งปัญหา ธีม และเต็มจอ อยู่ในปุ่ม “⋯” บนแถบด้านบน" },
  {
    text: "Live: เตือนเมื่อเหลือ 1 นาที และ 30 วินาที (รายการสั้นเตือนตามความยาว) — เกินเวลาการ์ดจะเปลี่ยนเป็นแผ่นลายเฉียงเหมือนกันทุกวง",
  },
  {
    text: "คลังเพลง: กด ▶ ฟังเพลงได้เลย มีแถบเล่นด้านล่าง — ออกจากหน้าคลังเพลงแล้วเสียงหยุดเอง",
    who: (r) => r.canLibrary,
  },
  {
    // The banner is on the home page, which label staff never reach (canPractice is
    // the same "not label staff" the nav uses for Training).
    text: "หน้าแรก: บอก “นัด” กับ “ขึ้นเวที” ของงานถัดไป",
    who: (r) => r.canPractice,
  },
  {
    // The button's real label — the bare “ซ้อม” was the banner's old wording. An admin's
    // second button is Live Mode, so for them this one does not exist.
    text: "หน้าแรก: ปุ่ม “ซ้อมตามเซ็ต” บนการ์ดงานถัดไป พาเข้าห้องซ้อมของวงในแตะเดียว",
    who: (r) => r.seesPracticeButton,
  },
  {
    text: "Setlist: ปุ่ม “เปลี่ยน” ข้างชื่อเพลง — สลับเป็นเพลงอื่นจากคลังได้ในที่เดิม ไมค์กับโน้ตคงไว้",
    who: editors,
  },
  {
    text: "ก๊อปงาน: ใส่ชื่อ วันที่ และเวลาขึ้นเวทีได้ในหน้าเดียว — คิวทั้งวันเลื่อนตามให้เอง",
    who: editors,
  },
  {
    text: "Setlist: ปุ่ม “เติมให้พอดี” ข้างเวลารวม — แถวปิดท้ายพอดีช่วงขึ้นเวทีในแตะเดียว",
    who: editors,
  },
  { text: "รูปสรุป: บอกว่ามากี่คน ขาดใคร และเวลาที่ส่งออก (หลายรูปในกลุ่ม ให้ใช้รูปใหม่สุด)" },
  {
    text: "ห้องซ้อม: “ซ้อมตามเซ็ตลิสต์” — กดเล่นทั้งเซ็ต จบเพลงแล้วเล่นเพลงถัดไปเอง",
    who: (r) => r.canPractice,
  },
];

function seen(): boolean {
  try {
    return localStorage.getItem(KEY) === roundNow();
  } catch {
    return true; // storage refused → stay silent rather than nag every visit
  }
}

/** This round's items for this reader — browser only (`only` and the round read the
 *  screen / the app's bridge). The app is told only its own round's lines, a browser
 *  only the untagged ones. */
export function whatsNewItems(reader: Reader): string[] {
  const round = roundNow();
  return ITEMS.filter(
    (i) =>
      (i.round ?? ROUND) === round && (!i.who || i.who(reader)) && (!i.only || i.only())
  ).map((i) => i.text);
}

/** Mark this round read on this device, and tell every open surface. */
export function markWhatsNewSeen(): void {
  try {
    localStorage.setItem(KEY, roundNow());
  } catch {
    /* closing anyway */
  }
  window.dispatchEvent(new Event(SEEN_EVENT));
}

/**
 * True while this device has not read this round — the More tab's dot. Read after
 * mount (storage is browser-only) and kept current by markWhatsNewSeen, so reading
 * the card on the dashboard clears the dot without a reload. A device whose storage
 * refuses reads as "seen": a dot that can never be cleared is worse than none.
 */
export function useWhatsNewUnseen(): boolean {
  const [unseen, setUnseen] = useState(false);
  useEffect(() => {
    const update = () => setUnseen(!seen());
    update();
    window.addEventListener(SEEN_EVENT, update);
    return () => window.removeEventListener(SEEN_EVENT, update);
  }, []);
  return unseen;
}

/** `reader`: who is reading (see Reader) — build it with readerFor(). A caller that
 *  only knows `canEdit` (the desktop dashboard) may pass just that; it is told what
 *  it always was. */
export function WhatsNew(props: { canEdit: boolean } | { reader: Reader }) {
  const r = "reader" in props ? props.reader : everyone(props.canEdit);
  const { canEdit, canLibrary, canPractice, seesPracticeButton } = r;
  const [items, setItems] = useState<string[] | null>(null);

  // After mount only: the web dashboard is server-rendered, and the storage read
  // needs the browser.
  useEffect(() => {
    if (seen()) return;
    setItems(whatsNewItems({ canEdit, canLibrary, canPractice, seesPracticeButton }));
    // Read from the More sheet while this card is on screen → it goes too.
    const hide = () => setItems(null);
    window.addEventListener(SEEN_EVENT, hide);
    return () => window.removeEventListener(SEEN_EVENT, hide);
  }, [canEdit, canLibrary, canPractice, seesPracticeButton]);

  const dismiss = () => {
    markWhatsNewSeen();
    setItems(null);
  };

  if (!items || items.length === 0) return null;
  // A slab with an info-tone tile (spec §G.1), placed UNDER the next-show ticket by
  // the dashboard — never above the thing a member opened the app to see.
  return (
    <section data-testid="whats-new" aria-label="มีอะไรใหม่" className="slab p-4">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="grid h-9 w-9 flex-none place-items-center rounded-[2px] bg-info/15 text-info-ink"
        >
          <Sparkles className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="h2 text-[22px]">What&apos;s New</h2>
          <p className="mt-1 text-[12.5px] text-muted-foreground">มีอะไรใหม่ใน CueIQ</p>
          <ul className="mt-2 list-disc space-y-1 pl-4 text-sm text-muted-foreground">
            {items.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <Button variant="secondary" className="mt-3" onClick={dismiss}>
            เข้าใจแล้ว
          </Button>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="ปิด"
          title="ปิด"
          className="-mr-2 -mt-2 grid h-11 w-11 shrink-0 place-items-center rounded-[2px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="h-[18px] w-[18px]" />
        </button>
      </div>
    </section>
  );
}
