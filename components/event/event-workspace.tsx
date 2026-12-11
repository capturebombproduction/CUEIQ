"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Check, ClipboardList, Eye, Loader2 } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { EventSummary } from "@/components/event/event-summary";
import { useLeaveGuard } from "@/components/event/use-leave-guard";
import { commitFocusedField, unsavedWork } from "@/lib/dirty-guard";
import { useHoldBottomSlot } from "@/lib/bottom-slot";
import { bkkTodayKey } from "@/lib/time";
import { type RunSeqLive } from "@/components/event/event-live-caller";

// The per-tab editors are heavy (SetlistBuilder alone is ~700 lines) and aren't
// needed until their tab is opened — the page lands on Summary. Code-split them
// so opening an event ships only the Summary + shell JS; each editor's chunk is
// fetched the first time its tab is shown. ssr:false is fine here (this is a
// Client Component, and the editors are client-only interactive surfaces).
const editorLoading = () => (
  <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
    <Loader2 className="h-4 w-4 animate-spin" /> กำลังโหลด…
  </div>
);
const SetlistBuilder = dynamic(
  () => import("@/components/event/setlist-builder").then((m) => m.SetlistBuilder),
  { ssr: false, loading: editorLoading }
);
const ScheduleEditor = dynamic(
  () => import("@/components/event/schedule-editor").then((m) => m.ScheduleEditor),
  { ssr: false, loading: editorLoading }
);
const MicMapEditor = dynamic(
  () => import("@/components/event/mic-map-editor").then((m) => m.MicMapEditor),
  { ssr: false, loading: editorLoading }
);
const LineupEditor = dynamic(
  () => import("@/components/event/lineup-editor").then((m) => m.LineupEditor),
  { ssr: false, loading: editorLoading }
);
import { createClient } from "@/lib/supabase/client";
import { notify } from "@/lib/notify-client";
import { type CompletenessResult } from "@/lib/completeness";
import { wroteNothing } from "@/lib/write-guard";
import {
  EVENT_TYPES,
  type EventRow,
  type EventType,
  type Group,
  type GroupStatus,
  type Member,
  type MicAssignment,
  type ScheduleItem,
  type SetlistItem,
  type Song,
} from "@/lib/types";

export function EventWorkspace({
  event,
  eventId,
  tenantId,
  editable,
  completeness,
  eventType,
  showStartTime,
  hardOutTime,
  schedule,
  setlist,
  micMap,
  members,
  songs,
  lineup,
  runSeq = [],
  canRunLive = true,
  liveInHero = false,
  summaryFooter,
  cachedCopy = false,
  readOnlyNote,
}: {
  event: EventRow & { group: Group | null };
  eventId: string;
  tenantId: string;
  editable: boolean;
  completeness: CompletenessResult;
  eventType: EventType;
  showStartTime: string | null;
  hardOutTime: string | null;
  schedule: ScheduleItem[];
  setlist: SetlistItem[];
  micMap: MicAssignment[];
  members: Member[];
  songs: Song[];
  lineup: string[];
  /** This festival's running order — drives the read-only live status card. */
  runSeq?: RunSeqLive[];
  /** canLiveEdit — admin only. Decides whether Live Mode is the summary's
   *  primary button or a secondary one (see EventSummary). */
  canRunLive?: boolean;
  /** The page's hero (EventHero) already carries Live Mode, so the Summary's own
   *  action bar leaves it out rather than offer it twice on one screen. */
  liveInHero?: boolean;
  /** What belongs under the run sheet on the Summary view only — the approvers'
   *  copyright triage (spec G.3; it sat between the hero and these tabs, one
   *  62 px row per song, and pushed the tabs off a phone's first screen).
   *  Kept MOUNTED and hidden on the other views, unlike the Summary itself: the
   *  panel seeds its rows from page-load props, so a remount on every return to
   *  Summary would show a song just approved as waiting again. */
  summaryFooter?: ReactNode;
  /** Desktop: these props are this device's stored copy of the show (the read-cache
   *  plus the edits queued here), served because the server could not be reached -
   *  not a server read. They are the last ONLINE read, so older than any edit saved
   *  online since, and they re-seed no editor (see the seeds effect). The Summary
   *  still shows them. */
  cachedCopy?: boolean;
  /** Desktop: a read-only view whose reason is NOT the viewer's role - said here in
   *  place of the role line (pages/event.tsx, while the copy on screen is this
   *  device's own and the server has not answered yet). */
  readOnlyNote?: ReactNode;
}) {
  const modules = EVENT_TYPES[eventType]?.modules ?? EVENT_TYPES.idol.modules;
  const router = useRouter();
  const [saving, setSaving] = useState(false);

  // Auto-transition the event between draft ↔ pending_review based on
  // completeness. Only editors (admin / the band's Ar) can write status (RLS),
  // and only the draft/pending_review window is auto-managed — approved/rejected
  // are left to the explicit approval flow. A ref guards against double-firing
  // before router.refresh() lands the new status (re-armed below once it does).
  const status = event.status as GroupStatus;
  const syncing = useRef(false);
  // Re-arm the guard when the status prop actually changes: the write's round
  // trip has landed (via router.refresh) — or someone else moved the event — so
  // later completeness flips can auto-sync again. When the refresh brings back
  // the SAME status (e.g. a desktop reload served from the offline cache),
  // staying latched is correct — un-latching against a stale prop would just
  // re-issue the same write in a loop.
  useEffect(() => {
    syncing.current = false;
  }, [status]);

  // Every editor in here commits on BLUR. That is fine on a laptop, where leaving
  // the page always blurs the field first — but a phone or tablet doesn't work
  // that way: switching apps, locking the screen or a swipe-away leaves the field
  // focused and the page frozen, so the last thing typed (a stage time, a song
  // title, a mic number) was never sent anywhere. Blurring on the way out gives
  // each editor its normal save path one last chance, with no change to how any of
  // them work. Best effort by nature — if the OS freezes us first, the write goes
  // with it — but it costs nothing and covers the ordinary "I switched to LINE for
  // a second" case, which is most of them.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") commitFocusedField();
    };
    window.addEventListener("pagehide", commitFocusedField);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", commitFocusedField);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, []);

  // …and the other half of the same request (2026-08-13): warn on the way OUT when
  // something did not save. Only where there is something to lose — a read-only
  // viewer and a template have no autosaving editors mounted.
  useLeaveGuard(editable && !event.is_template);
  useEffect(() => {
    if (!editable || event.is_template || syncing.current) return;
    let next: GroupStatus | null = null;
    // "In Progress" is offered in the status dropdown but nothing ever moved an
    // event out of it: only draft auto-advanced, so an event parked there stayed
    // there however complete it got, and never reached an approver. (One real
    // production event has been sitting in it.) It means the same thing draft does
    // — being worked on — so it advances the same way, and self-heals on open.
    // …but never for a show that has already happened. When members' own mic
    // numbers started counting (2026-09-28) every one of Seishin Kakumei's past
    // drafts became "complete" at once, and this effect runs whenever an editor
    // merely OPENS a show — so browsing last month would have sent twenty
    // approval requests for shows nobody can approve any more, and pinged the
    // approvers for each. An approval is a question about a show still to come.
    const alreadyHappened = !!event.event_date && event.event_date < bkkTodayKey();
    if (
      (status === "draft" || status === "in_progress") &&
      completeness.complete &&
      !alreadyHappened
    )
      next = "pending_review";
    else if (status === "pending_review" && !completeness.complete) next = "draft";
    if (!next) return;
    syncing.current = true;
    const target = next;
    (async () => {
      const { data, error } = await createClient()
        .from("events")
        .update({ status: target })
        .eq("id", eventId)
        .select("id");
      // Same class as lib/write-guard.ts: no error and no row means the request
      // reached the server and changed nothing (sent as anon after a failed token
      // refresh, or blocked by 0037's guard). Announcing "ส่งขออนุมัติให้อัตโนมัติ"
      // for that is how a show sits in draft while the band believes an approver
      // has it. Un-latch so a later render retries instead.
      if (error || wroteNothing(data)) {
        syncing.current = false; // RLS or transient — let a later render retry
        return;
      }
      toast.success(
        target === "pending_review"
          ? "ข้อมูลครบแล้ว — ส่งขออนุมัติให้อัตโนมัติ 🟠"
          : "ข้อมูลไม่ครบ — กลับเป็นแบบร่าง (Draft)"
      );
      // complete → pending_review: notify the approvers it's waiting
      if (target === "pending_review") notify("event_submitted", { eventId });
      router.refresh();
    })();
  }, [
    editable,
    status,
    completeness.complete,
    eventId,
    router,
    event.is_template,
    event.event_date,
  ]);

  // WHO IS PERFORMING, kept once for every tab that reads it. The Lineup editor saves
  // through its own state and the Mics tab (and the Summary) used to read the
  // `lineup` prop — the list the page LOADED with — so after an Ar took a sick
  // member off the lineup, Mics still showed that member on a mic, and the first
  // เพิ่มไมค์ seeded the show's own map with them on it (per-event rows win on the
  // Summary, the readiness gate, the Excel sheet and the JPG). The Lineup editor
  // reports every move of its list here (onChange); the seeds effect below takes the
  // server's list back when it changes.
  const [liveLineup, setLiveLineup] = useState<string[]>(lineup);

  // remember the tab in the URL so a reload returns here (not back to Summary).
  // Web: the route is a real path, so the hash is a free slot (#setlist).
  // Desktop (HashRouter): the WHOLE route lives in the hash (#/events/<id>) —
  // writing #setlist there would destroy the route, so the tab rides in the
  // hash-route's query string (#/events/<id>?tab=setlist) instead.
  // Read it AFTER mount to avoid a hydration mismatch.
  const [view, setView] = useState<string>("summary");
  useEffect(() => {
    const hash = window.location.hash;
    const h = hash.startsWith("#/")
      ? new URLSearchParams(hash.split("?")[1] ?? "").get("tab") ?? ""
      : hash.replace("#", "");
    if (["summary", "setlist", "schedule", "mic", "lineup"].includes(h)) setView(h);
  }, []);

  // Tabs opened at least once. Radix unmounts an inactive tab's content, which
  // threw the editor's local state away: coming back re-seeded it from the
  // PAGE-LOAD props, so auto-saved edits vanished from the UI, a stale onBlur
  // wrote the OLD value back over the DB, and an insert took sort_order from the
  // stale list (duplicate sort_order → Live Mode plays a song twice). Once
  // opened, an editor stays MOUNTED (just hidden) so its state survives a tab
  // round-trip. Tracked per tab — not forceMount on all — so each editor's chunk
  // is still fetched lazily the first time its tab is shown.
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    setOpened((prev) => (prev.has(view) ? prev : new Set(prev).add(view)));
  }, [view]);
  // Radix's forceMount only takes `true`; undefined = its default (unmount).
  const keepMounted = (tab: string) => (opened.has(tab) ? true : undefined);

  // Staying mounted forever, though, removes the ONLY re-seed path: an editor
  // reads these props at MOUNT, so a hidden panel drifts behind the DB as soon as
  // someone ELSE edits the event — Summary refreshes and shows their new setlist
  // row while the hidden Setlist panel still holds the old list, and back on that
  // tab "+ เพลง" takes max(sort_order)+1 from the stale list (colliding with their
  // row → Live Mode's order ≠ the printed run sheet) and a blur on a row they
  // renamed writes the old title back over theirs.
  // So re-key (= remount → re-seed) a panel when the server data it seeded from
  // ACTUALLY changed, and only while it is HIDDEN: a hidden panel holds no focus
  // and every edit auto-saves, so there is nothing of the user's to lose there.
  // The ACTIVE tab is never re-keyed, and an unchanged refresh never re-keys —
  // so a refresh that raced a just-saved write can't drop the newer local state,
  // and SetlistBuilder's live channel isn't torn down on every render.
  const seeds = useMemo(
    () => ({
      setlist: JSON.stringify(setlist),
      schedule: JSON.stringify(schedule),
      mic: JSON.stringify(micMap),
      // lineup becomes a Set in the editor — order carries no meaning and the
      // query doesn't pin one, so a reshuffle of the same ids isn't a change.
      lineup: JSON.stringify([...lineup].sort()),
    }),
    [setlist, schedule, micMap, lineup]
  );
  // What each panel is (or, if not mounted yet, will be) seeded with — a ref: it
  // only ever feeds the comparison below, it must not itself trigger a render.
  const seededWith = useRef<Record<string, string>>({});
  const [seedRev, setSeedRev] = useState<Record<string, number>>({});
  // Tabs that were ACTIVE when server data of theirs changed (ตาที่ 3, 2026-10-27): the
  // refresh is counted as seen below, so leaving the tab would never apply it - another
  // device's change (a member taken off, a row renamed) stayed out of the panel, and out
  // of the live lineup Mics reads, for good. Leaving such a tab asks for a FRESH read
  // (changeView); the props THAT read brings re-seed it (rekeyOnNextData), never the
  // ones it missed while active - those predate its own edits.
  // …and only a read that really holds those edits (hunt 6, 2026-10-27). The re-seed
  // is forced (it does not wait for the fingerprint to move), so it took whatever came
  // next: on the desktop a refresh that cannot reach the server is served from the
  // read-cache - the last ONLINE read, older than the edit saved online after it - and
  // on the web a read whose 2.5 s wait (refreshOnceSaved) ran out went out with the
  // last save still on the wire. Either one put the panel back on B after C saved, and
  // its next blur wrote B over C. So a left tab first WANTS a re-seed (wantsReseed); it
  // is armed (rekeyOnNextData) only as a read goes out with nothing on the wire while
  // the tab is hidden, and an answer that cannot vouch for it (a cached copy, or one
  // landing after the tab was opened again) sends it back to waiting.
  const missedWhileActive = useRef<Set<string>>(new Set());
  const wantsReseed = useRef<Set<string>>(new Set());
  const rekeyOnNextData = useRef<Set<string>>(new Set());
  // Armed tabs opened again before their read landed (Argon on hunt 6, 2026-10-27).
  // That read is still out and predates whatever the tab saves now: left again before
  // it lands, the tab was re-seeded from it - and re-arming it for a new read changes
  // nothing, the old answer still lands first. So it waits here, out of reach of any
  // arming, until an answer lands; then it wants a re-seed again, and one more read is
  // sent for it if it is hidden.
  const reopenedWhileArmed = useRef<Set<string>>(new Set());
  const lastSeeds = useRef(seeds);
  useEffect(() => {
    const stale: string[] = [];
    let lineupMoved = false;
    // new data, not just a tab change or a panel opening
    const freshData = seeds !== lastSeeds.current;
    lastSeeds.current = seeds;
    if (freshData && reopenedWhileArmed.current.size > 0) {
      for (const tab of reopenedWhileArmed.current) wantsReseed.current.add(tab);
      reopenedWhileArmed.current.clear();
      // after this effect: armed now, it would be re-seeded from THIS answer below
      queueMicrotask(() => void reseedOnceSavedRef.current());
    }
    if (cachedCopy) {
      // The desktop's stored copy, not a server read (see the prop). A MOUNTED editor
      // keeps what it holds and the fingerprint it was seeded with - a server read
      // later is still compared against that - and the live lineup stays with its
      // panel. An unopened tab seeds from these props when it opens, so it records
      // them, as below.
      for (const [tab, fingerprint] of Object.entries(seeds)) {
        if (opened.has(tab)) continue;
        const before = seededWith.current[tab];
        seededWith.current[tab] = fingerprint;
        if (tab === "lineup" && before !== undefined && before !== fingerprint) lineupMoved = true;
      }
      if (freshData) {
        for (const tab of rekeyOnNextData.current) wantsReseed.current.add(tab);
        rekeyOnNextData.current.clear();
      }
      if (lineupMoved) setLiveLineup(lineup);
      return;
    }
    for (const [tab, fingerprint] of Object.entries(seeds)) {
      const before = seededWith.current[tab];
      seededWith.current[tab] = fingerprint;
      if (tab === view && before !== undefined && before !== fingerprint) missedWhileActive.current.add(tab);
      // armed, but its read landed while the tab is open again: it may predate what the
      // tab saved since - back to waiting for the next read sent while it is hidden
      if (tab === view && freshData && rekeyOnNextData.current.delete(tab)) wantsReseed.current.add(tab);
      if (tab !== view && freshData && rekeyOnNextData.current.delete(tab)) {
        if (tab === "lineup") lineupMoved = true;
        if (opened.has(tab)) stale.push(tab);
        continue;
      }
      // Active tab: the user's state wins, never remount — and the data that arrived
      // while it was active counts as SEEN (2026-10-27). It used to be skipped before
      // this record, so the fingerprint stayed the one from before the refresh and the
      // panel was re-keyed the moment it was LEFT, from props older than its own edits:
      // บันทึก / อัปเดต on Schedule brings back row = B, the Ar then saves C, switches
      // tab, and the panel comes back showing B — and its next blur writes B over C (a
      // trimmed song length back, and Live's AUTO cuts on the old one). The live lineup
      // was taken back from that same old list, so a member taken off after the refresh
      // was on a Mics tile again and in the first เพิ่มไมค์'s seed (the round-15 bug).
      // The active editor already holds everything it wrote; the next refresh that
      // lands while it is hidden still re-seeds it if the server moved on.
      if (tab === view) continue;
      // The live lineup follows the server on exactly the terms the Lineup panel is
      // re-seeded on (same fingerprint, same "not while it is the active tab"), so
      // the panel and the tabs that read its list never disagree. Opened or not: an
      // unopened panel has no edits of its own to protect.
      if (tab === "lineup" && before !== undefined && before !== fingerprint) lineupMoved = true;
      // An unopened tab isn't mounted — it seeds from whatever props are current
      // when it first opens, so tracking the fingerprint is all it needs.
      if (opened.has(tab) && before !== undefined && before !== fingerprint) {
        stale.push(tab);
      }
    }
    if (lineupMoved) setLiveLineup(lineup);
    if (!stale.length) return;
    setSeedRev((prev) => {
      const next = { ...prev };
      for (const tab of stale) next[tab] = (prev[tab] ?? 0) + 1;
      return next;
    });
  }, [seeds, view, opened, lineup, cachedCopy]);
  const seedKey = (tab: string) => seedRev[tab] ?? 0;

  // True from a left-button press on the Summary segment until its click (or until
  // it loses focus or the pointer leaves it). A press focuses the button BEFORE the
  // click — see the trigger.
  const summaryPress = useRef(false);

  // The tab on screen, for the refreshes below that finish after an await.
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function changeView(v: string) {
    // A field still focused on the tab being left saves NOW (iOS does not blur before
    // the click), before any refresh below reads the server (ตาที่ 3, 2026-10-27).
    if (v !== view) commitFocusedField();
    // One press can arrive twice before the first has rendered (Radix: the mousedown,
    // then the focus it causes) - the same move, not a second one: it asks for no read.
    const repeat = v !== view && viewRef.current === v;
    viewRef.current = v;
    const online = !repeat && (typeof navigator === "undefined" || navigator.onLine);
    // Opening a tab whose read is still out: that read no longer speaks for it (see
    // reopenedWhileArmed).
    if (v !== view && rekeyOnNextData.current.delete(v)) reopenedWhileArmed.current.add(v);
    let read = false;
    // Leaving a tab whose server data changed while it was the active one - or one
    // still waiting for the read that re-seeds it: read again, and let THAT answer
    // re-seed it (see missedWhileActive / wantsReseed). Offline it waits for the next
    // read sent while it is hidden.
    if (v !== view && (missedWhileActive.current.delete(view) || wantsReseed.current.has(view))) {
      wantsReseed.current.add(view);
      read = true;
    }
    // Entering Summary (which renders the export JPG / printable run-sheet) from
    // an editor tab: pull fresh server data first, so the summary and its image
    // reflect edits that auto-saved in the editor but otherwise live only in that
    // editor's local state until a refresh — the same stale-props class as the
    // overview photo-time export. Online only (offline we keep what we have
    // rather than hang on a refetch; on desktop the shim's refresh() re-loads
    // the event bundle in place).
    if (v === "summary" && view !== "summary") read = true;
    // One read for both.
    if (read && online) void refreshOnceSaved(v);
    setView(v);
    if (typeof window !== "undefined") {
      const hash = window.location.hash;
      if (hash.startsWith("#/")) {
        // HashRouter (desktop): keep the route, swap only the tab param — and
        // preserve history.state, where react-router keeps its history index.
        const path = hash.slice(1).split("?")[0];
        window.history.replaceState(window.history.state, "", `#${path}?tab=${v}`);
      } else {
        window.history.replaceState(null, "", `#${v}`);
      }
    }
  }

  // A refresh re-seeds every HIDDEN panel whose server data changed — from what the
  // server held when the refresh READ it. Both refreshes here follow a blur (the click
  // on Summary or on บันทึก / อัปเดต takes focus from the field being edited), and that
  // blur has just STARTED the field's save: refreshing at once raced it, and a read
  // that won the race re-seeded the panel just left without the last edit — which its
  // next blur then wrote back over the server (2026-10-27). So wait for the writes on
  // the wire to land first (bounded, as confirmSaved's own wait: past it, refresh
  // anyway). Nothing pending — the usual case — refreshes at once, synchronously.
  // `shown`: the tab that will be on screen when the read goes out (changeView calls
  // this before its setView lands).
  async function refreshOnceSaved(shown: string = viewRef.current) {
    const deadline = Date.now() + 2500;
    let waited = false;
    while (unsavedWork().pending > 0 && Date.now() < deadline) {
      waited = true;
      await new Promise((r) => setTimeout(r, 100));
    }
    armReseeds(waited ? viewRef.current : shown);
    router.refresh();
  }

  // The read about to go out re-seeds the hidden tabs waiting for one - if nothing is on
  // the wire, so it holds everything they saved (see wantsReseed). Past the wait with a
  // save still out, it would not: they keep waiting, and one more read goes out once
  // the saves have landed (hunt 6, 2026-10-27).
  function armReseeds(shown: string) {
    if (wantsReseed.current.size === 0) return;
    if (unsavedWork().pending > 0) {
      void reseedOnceSaved();
      return;
    }
    for (const tab of [...wantsReseed.current]) {
      if (tab === shown) continue; // on screen: never re-seeded, it asks again when left
      wantsReseed.current.delete(tab);
      rekeyOnNextData.current.add(tab);
    }
  }

  const reseedWaiting = useRef(false);
  // the seeds effect above calls it from a microtask: always this render's copy
  const reseedOnceSavedRef = useRef(reseedOnceSaved);
  reseedOnceSavedRef.current = reseedOnceSaved;
  async function reseedOnceSaved() {
    if (reseedWaiting.current) return;
    reseedWaiting.current = true;
    try {
      // bounded: past it the tab simply waits for the next read the user starts
      const deadline = Date.now() + 30_000;
      while (unsavedWork().pending > 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 250));
      }
      if (!mounted.current || unsavedWork().pending > 0) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      const shown = viewRef.current;
      if (![...wantsReseed.current].some((tab) => tab !== shown)) return;
      armReseeds(shown);
      router.refresh();
    } finally {
      reseedWaiting.current = false;
    }
  }

  // Reassurance "save" — data already auto-saves on edit; this just pulls fresh
  // server data WITHOUT leaving the current tab and confirms with a toast.
  async function confirmSaved() {
    setSaving(true);
    // This button used to assert success unconditionally. Now that the app knows
    // when a write did not land, saying "บันทึกเรียบร้อยแล้ว" over a failed one
    // would be the same false receipt lib/write-guard.ts exists to stop — and the
    // person pressing it is asking precisely because they are unsure.
    //
    // ⚠️ BUT IT MUST WAIT FIRST. Pressing this button blurs the field you were just
    // in, which STARTS a save; reading the counters on the next line would find
    // that write in flight and call a perfectly healthy autosave "ยังไม่ได้บันทึก"
    // — on the single most common path this button has. Only `failed` is an answer
    // at this instant, so give the writes a moment to land and then judge on that.
    // (The refresh waits for them too — see refreshOnceSaved.)
    commitFocusedField();
    await refreshOnceSaved();
    const { pending, failed } = unsavedWork();
    if (failed > 0) {
      toast.error("ยังบันทึกไม่ครบ", {
        description: "มีการแก้ไขที่ยังไม่ได้บันทึก — ลองแก้ช่องนั้นอีกครั้งแล้วคลิกออกจากช่อง",
      });
    } else if (pending > 0) {
      // Still on the wire after 2.5s — say what is true rather than guessing.
      toast.info("ยังบันทึกอยู่", { description: "เน็ตช้า — รอสักครู่แล้วดูป้าย “บันทึกแล้ว”" });
    } else {
      toast.success("บันทึกเรียบร้อยแล้ว");
    }
    setSaving(false);
  }

  return (
    <div className="w-full space-y-3">
      {/* An APPROVED show that has since lost something required. The auto-effect
          above only walks draft/in_progress → pending_review → draft, so once a
          show is approved nothing re-checks it — and editing is deliberately never
          gated on approval ("วงควรแก้เมื่อไหร่ก็ได้"). So an Ar can delete an STB
          row to re-enter it, get interrupted, and the event keeps its green
          Approved badge with a hole in it. Nobody inside the app notices; the crew
          at the venue does. Deliberately says so rather than un-approving on its
          own: reversing a staff decision without asking is its own kind of wrong. */}
      {!completeness.complete &&
        !event.is_template &&
        (status === "approved" || status === "overdue") && (
          <div className="no-print slab p-3 shadow-[inset_3px_0_0_hsl(var(--destructive)),inset_0_0_0_1px_hsl(var(--border))]">
            <div className="flex items-center gap-2 font-semibold text-foreground">
              <AlertTriangle aria-hidden className="h-5 w-5 shrink-0 text-destructive" />
              งานนี้อนุมัติไปแล้ว แต่ตอนนี้ข้อมูลไม่ครบ ({completeness.missing.length})
            </div>
            <ul className="ml-7 mt-1.5 list-disc space-y-0.5 text-sm text-muted-foreground">
              {completeness.missing.map((m) => (
                <li key={m.key}>{m.label}</li>
              ))}
            </ul>
            <p className="ml-7 mt-1.5 text-sm text-muted-foreground">
              เติมให้ครบก่อนวันงาน หรือแจ้งทีมค่ายให้ตรวจอีกครั้ง
            </p>
          </div>
        )}

      {/* (The big "สรุปงาน" button, Refresh and Share that sat here moved: Summary
          is the first segment below, Refresh and Share are in the hero's ⋯.) */}

      {/* WHY the page is read-only, said once, where the reader is.
          Reported through the in-app feedback channel as a BUG ("แก้ไขตารางเวลาไม่ได้",
          2026-06-27, from a Label Staff account) — and it is not one: editing a
          band's call sheet belongs to that band's Ar and to admins, while
          label-wide staff review and approve. The rule stands (พี่'s call
          2026-08-16); what was missing is that the app never said so. Disabled
          fields with no explanation read as a broken page, and the person who
          hits them has no way to tell which it is. */}
      {/* Not on the summary: nothing there is editable by anyone, and it is the
          page every member opens a show to — the box was the first thing they
          read, every time, about a limit that was not in their way. */}
      {/* ONE line on a phone (2026-10-01, §J): at two lines it pushed a member's
          first setlist row past the fold. Who can edit is the message that matters;
          the "ทักได้เลย" after it was dropped for the room. */}
      {!editable && view !== "summary" && (
        <div
          className="no-print flex items-start gap-2 rounded-[2px] bg-muted px-3 py-1.5 text-[12.5px] leading-snug text-muted-foreground shadow-edge"
          data-testid="read-only-notice"
        >
          <Eye aria-hidden className="mt-px h-4 w-4 flex-none" />
          {readOnlyNote ? (
            <span>{readOnlyNote}</span>
          ) : (
            <span>
              <span className="font-semibold text-foreground">ดูอย่างเดียว</span> — แก้ได้โดย{" "}
              <span className="font-semibold text-foreground">Ar ของวง</span> หรือ{" "}
              <span className="font-semibold text-foreground">แอดมิน</span>
              {event.is_template ? " (แม่แบบแก้ที่หน้าแม่แบบ)" : ""}
            </span>
          )}
        </div>
      )}

      {/* "summary" from Radix is ignored: it reports it on MOUSEDOWN, on focus and on
          Enter/Space, every one of them before the field being edited has started
          its autosave — see the Summary segment below, which switches itself. */}
      <Tabs
        value={view}
        onValueChange={(v) => {
          if (v !== "summary") changeView(v);
        }}
        className="w-full"
      >
        {/* ⚠️ THESE HAVE TO LOOK LIKE BUTTONS. Reported from a phone on 2026-09-06:
            "แก้เซ็ตลิสต์ในงานไม่ได้ กดตรงไหน" — not broken, unfindable. The default
            view, Summary, used to sit OUTSIDE this row as a big button, so on arrival
            nothing in the row was selected and it read as a line of headings.
            Summary is now the row's first segment (spec G.3), so one segment is
            always the solid foreground block and the row always reads as a control.

            Sticky under the header, on an OPAQUE bar (glass is for the header and
            tab bar only), so the way between the editors is always one tap away.
            Offline the header is taller by its offline strip, whose measured height
            components/offline-banner.tsx publishes as --offline-strip-h.
            `lit-bar` (app/stage.css) fills it with the page colour AND the page
            light, so stuck in the hot core it no longer cuts a flat unlit band
            through it; it needs the sticky z-30 (a stacking context) and no bg.
            On a phone held sideways (under 500 px tall) the row gives back 8 px,
            as the save bars drop out of sticky there (CQ-43). */}
        <div className="lit-bar no-print sticky top-[calc(var(--header-h)+var(--offline-strip-h,0px)+env(safe-area-inset-top))] z-30 -mx-1 px-1 py-2 [@media(max-height:500px)]:py-1">
          <TabsList className="en">
            {/* A TabsTrigger like its neighbours, so it sits IN the roving-focus
                group: Tab enters the strip at the SELECTED segment and the arrow
                keys walk the whole row. As a plain button outside the group it made
                Tab land on Setlist, and Radix's automatic activation then switched
                the page to Setlist the moment the strip got focus (CQ-47, WCAG 3.2.1).

                What stays different is WHEN it switches. Radix switches on MOUSEDOWN
                (and on focus, and on Enter/Space), before the field being edited
                loses focus and starts its autosave; entering Summary refreshes the
                page data for the run sheet and its JPG (changeView), so that refresh
                would read the database a moment before the last edit lands, and the
                sheet would miss it. So the Tabs above ignore "summary", and this
                switches itself: on CLICK (after the blur, as the old Summary button
                did — Enter and Space click too), or on focus that arrives from a
                SIBLING tab (arrow keys, Home/End), where there is no field left to
                blur. Focus from anywhere else must not switch: Radix makes the
                LAST-FOCUSED trigger the strip's tab stop, so Shift+Tab out of a field
                can land here while another tab is open, and switching then would be
                the same context change on focus that CQ-47 removed. A press focuses
                the button before it clicks (and may come from a focused sibling),
                hence the flag. */}
            <TabsTrigger
              value="summary"
              onMouseDown={(e) => {
                if (e.button === 0 && !e.ctrlKey) summaryPress.current = true;
              }}
              onMouseLeave={() => {
                // Pressed, then dragged away: no click is coming. (Radix Tabs
                // ≥1.1.16 focuses the trigger on a press, so a blur now follows too;
                // this is the clear that does not wait for one.)
                summaryPress.current = false;
              }}
              onFocus={(e) => {
                const from = e.relatedTarget;
                if (
                  view !== "summary" &&
                  !summaryPress.current &&
                  from?.getAttribute("role") === "tab" &&
                  from.closest('[role="tablist"]') === e.currentTarget.closest('[role="tablist"]')
                ) {
                  changeView("summary");
                }
              }}
              onBlur={() => {
                summaryPress.current = false;
              }}
              onClick={() => {
                summaryPress.current = false;
                changeView("summary");
              }}
            >
              Summary
            </TabsTrigger>
            <TabsTrigger value="setlist">Setlist</TabsTrigger>
            <TabsTrigger value="schedule">Schedule</TabsTrigger>
            {modules.micMap && <TabsTrigger value="mic">Mics</TabsTrigger>}
            <TabsTrigger value="lineup">Lineup</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="summary" className="mt-2">
          <EventSummary
            event={event}
            schedule={schedule}
            setlist={setlist}
            members={members}
            micMap={micMap}
            showMic={modules.micMap}
            onNavigate={changeView}
            lineup={liveLineup}
            completeness={completeness}
            editable={editable}
            canRunLive={canRunLive}
            showLive={!liveInHero}
            tenantId={tenantId}
            runSeq={runSeq}
          />
        </TabsContent>
        {summaryFooter && (
          <div hidden={view !== "summary"} className="mt-3">
            {summaryFooter}
          </div>
        )}

        {/* forceMount keeps an already-opened editor alive across tab switches;
            Radix only sets `hidden` on content it would have unmounted, so a
            force-mounted panel has to be hidden here. */}
        <TabsContent
          value="setlist"
          className="mt-1"
          forceMount={keepMounted("setlist")}
          hidden={view !== "setlist"}
        >
          <SetlistBuilder
            key={seedKey("setlist")}
            eventId={eventId}
            tenantId={tenantId}
            editable={editable}
            initialItems={setlist}
            showStartTime={showStartTime}
            hardOutTime={hardOutTime}
            members={members}
            songs={songs}
            eventName={event.name}
          />
        </TabsContent>

        <TabsContent
          value="schedule"
          className="mt-1"
          forceMount={keepMounted("schedule")}
          hidden={view !== "schedule"}
        >
          <ScheduleEditor
            key={seedKey("schedule")}
            eventId={eventId}
            tenantId={tenantId}
            editable={editable}
            initialItems={schedule}
            eventName={event.name}
          />
        </TabsContent>

        <TabsContent
          value="lineup"
          className="mt-1"
          forceMount={keepMounted("lineup")}
          hidden={view !== "lineup"}
        >
          <LineupEditor
            key={seedKey("lineup")}
            eventId={eventId}
            tenantId={tenantId}
            editable={editable}
            members={members}
            initialLineup={liveLineup}
            eventName={event.name}
            onChange={setLiveLineup}
          />
        </TabsContent>

        {modules.micMap && (
          <TabsContent
            value="mic"
            className="mt-1"
            forceMount={keepMounted("mic")}
            hidden={view !== "mic"}
          >
            <MicMapEditor
              key={seedKey("mic")}
              eventId={eventId}
              tenantId={tenantId}
              editable={editable}
              initialMics={micMap}
              members={members}
              lineup={liveLineup}
              setlist={setlist}
              eventName={event.name}
            />
          </TabsContent>
        )}
      </Tabs>

      {/* Bottom action bar — the "save" button STAYS on the current tab and just
          confirms with a toast (data already auto-saves). No page bounce. A solid
          slab floating just above the tab bar (spec §G.4), primary at the right.
          Only for someone who can edit: a read-only member has nothing to save, and
          on first paint the bar sat over their first setlist row (§J). The way back
          to the run sheet is the Summary segment, always in the sticky row above. */}
      {editable && view !== "summary" && (
        <SaveBar
          saving={saving}
          onSummary={() => changeView("summary")}
          onSave={confirmSaved}
        />
      )}
    </div>
  );
}

/** The sticky save bar. Its own component only so it can HOLD the bottom slot
 *  (lib/bottom-slot.ts) for exactly as long as it is on screen: it floats on the
 *  same pixels as the push nudge, and the nudge (z-50, outside <main>) used to
 *  cover ดูสรุปงาน / บันทึก on every width. The nudge now waits — hidden, not
 *  dismissed — and shows on the next page that has no bar.
 *
 *  Kept BELOW the workspace on purpose: lib/stage-wash.test.ts reads this file
 *  for the FIRST sticky className and expects it to be the tab strip's. */
function SaveBar({
  saving,
  onSummary,
  onSave,
}: {
  saving: boolean;
  onSummary: () => void;
  onSave: () => void;
}) {
  useHoldBottomSlot();
  // `has-action-bar` is the marker app/globals.css reads (`html:has(.has-action-bar)`)
  // to widen the bottom scroll-padding by this bar's height, so keyboard focus is
  // never scrolled to sit under it. On a phone held sideways (under 500 px tall) the
  // bar leaves sticky and rests at the end of the page: header + tab row + tab bar +
  // this slab left ~150 px for the rows being edited, and nothing is lost by it
  // (every editor autosaves; this button only confirms).
  return (
    <div className="has-action-bar no-print sticky bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+8px)] z-30 mt-2 flex items-center justify-end gap-2 rounded-[3px] bg-card p-2 shadow-float lg:bottom-4 [@media(max-height:500px)]:static">
      <Button type="button" variant="secondary" onClick={onSummary}>
        <ClipboardList aria-hidden /> ดูสรุปงาน
      </Button>
      <Button type="button" onClick={onSave} disabled={saving}>
        <Check aria-hidden /> บันทึก / อัปเดต
      </Button>
    </div>
  );
}
