// Desktop event detail — mirrors app/(app)/events/[id]/page.tsx (read view).
// Reuses EventWorkspace verbatim (Summary tab + the code-split editors), driven
// by a client-fetched bundle — plus the same action bar the web has: Export
// Excel, resubmit-after-rejection, and the copyright warning/triage. Those were
// deferred at M2 and stayed deferred long after the desktop became the copy that
// actually goes to the venue, which is exactly where the run sheet is needed.
import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Pencil, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EventWorkspace } from "@/components/event/event-workspace";
import { ApprovalControl } from "@/components/event/approval-control";
import { EventApproveButton } from "@/components/event/event-approve-button";
import { ExportButton } from "@/components/event/export-button";
import { EventCopyrightPanel } from "@/components/event/event-copyright-panel";
import { EventHero } from "@/components/event/event-hero";
import { EventMoreMenu } from "@/components/event/event-more-menu";
import { ShareButton } from "@/components/event/share-button";
import { RefreshButton } from "@/components/refresh-button";
import { BandSkin } from "@/components/band-skin";
import type { RunSeqLive } from "@/components/event/event-live-caller";
import { createClient } from "@/lib/supabase/client";
import { canApprove, canEditGroup, canLiveEdit, canViewGroup } from "@/lib/permissions";
import { eventCompleteness, performersHaveMics } from "@/lib/completeness";
import { type EventType, type GroupStatus } from "@/lib/types";
import { bkkTodayKey } from "@/lib/time";
import { callTimeOf, showTimesLabel } from "@/lib/next-show";
import {
  heldBundleAt,
  loadEventBundle,
  loadEventBundleStatus,
  readHeldBundle,
  type EventBundle,
  type EventBundleLoad,
} from "~/data/event-bundle";
import { heldNoteText, type HeldNote } from "~/components/held-note";
import { isOffline, readCache, writeCache } from "~/data/cache";
import { hasLiveSession } from "@/lib/auth-session";
import { QuickShowLink } from "~/components/quick-show-link";
import { onRouterRefresh } from "~/shims/next-navigation";
import { useWorkspace } from "~/data/workspace-context";
import { withTimeout } from "@/lib/with-timeout";

/** How long the band's live-queue read (run_sequence) may wait before the cached order is
 *  shown - the same budget as the event read (EVENT_BUNDLE_TIMEOUT_MS). It had none, so on
 *  venue wifi that is joined but answers nothing the read never settled, the fallback never
 *  ran and the card stayed away with its order sitting on disk (2026-10-27, hunt 7). */
export const RUNSEQ_CARD_TIMEOUT_MS = 8000;
/** …and the "was that empty answer really empty?" session probe after it (as
 *  EVENT_BUNDLE_SESSION_TIMEOUT_MS): getSession() can try a refresh over the same dead link. */
export const RUNSEQ_CARD_SESSION_TIMEOUT_MS = 2000;

/** Shown when the load came back with NOTHING because the server could not be
 *  reached — as opposed to because the show is gone or is not this account's.
 *
 *  Those two used to render the same dead end, so an Ar opening a show at load-in
 *  on a congested venue hotspot was told the show did not exist, with one button
 *  back to a dashboard that would tell them the same thing. Same shape as
 *  ~/components/shell.tsx's ShellFallback and App.tsx's BootScreen, deliberately:
 *  say plainly that this is the network, offer ลองใหม่, and keep Quick Show one
 *  click away — when the wifi is the problem, running the show from this machine's
 *  own files is the operator's real next move. */
function EventUnreachable({ onRetry }: { onRetry: () => void }) {
  return (
    // data-stage-centred: one centred column (components/stage-light.tsx)
    <div data-stage-centred className="mx-auto w-full max-w-sm space-y-6 py-16">
      <div className="space-y-1 text-center">
        <p className="text-muted-foreground">โหลดข้อมูลงานไม่สำเร็จ — อาจออฟไลน์อยู่หรือเน็ตมีปัญหา</p>
        {/* Same instruction the dashboard's readiness badge gives — see
            components/event/events-list.tsx (7 = its AUTO_PREPARE_DAYS). */}
        <p className="text-xs text-muted-foreground">
          เครื่องนี้ยังไม่ได้เก็บข้อมูลงานนี้ไว้ — งานใน 7 วันข้างหน้าเครื่องจะเตรียมให้เองเมื่อเปิดหน้างานทั้งหมดตอนออนไลน์ ถ้ายังไม่ครบกด ‘เตรียมทุกงานที่จะถึง’ ที่หน้านั้น หรือเปิดงานนี้ตอนออนไลน์ 1 ครั้ง
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button variant="outline" size="sm" onClick={onRetry}>
          ลองใหม่
        </Button>
        <Button asChild variant="ghost" size="sm">
          <Link to="/dashboard">
            <ArrowLeft className="h-4 w-4" /> กลับไปหน้างานทั้งหมด
          </Link>
        </Button>
      </div>
      {/* Same Quick Show entry as the sign-in, boot + shell fallback screens. */}
      <QuickShowLink />
    </div>
  );
}

type PageState = {
  loading: boolean;
  bundle: EventBundle | null;
  /** The load never got a trustworthy answer — see EventBundleLoad.unreachable.
   *  Only consulted when `bundle` is null; a cached bundle renders either way. */
  unreachable: boolean;
  /** The bundle on screen came off this device's disk before any network answer
   *  (offline package, 0.1.53). "checking": the network read is still out - the page
   *  is READ-ONLY, so no editor is ever seeded from a copy the server may have moved
   *  past (the hunt-6 class: a stale seed, and the next blur writes B over C). */
  held: HeldNote | null;
  /** EventWorkspace's key: bumped only when the server's answer replaced a held copy
   *  that differed from it, so every editor seeds from the server's data. */
  gen: number;
};

/** Same data, ignoring the "this came from the cache" mark (both loaders overlay the
 *  edits queued on this device, so a held copy and a server read compare fairly). */
function sameBundle(a: EventBundle | null, b: EventBundle | null): boolean {
  if (!a || !b) return a === b;
  return JSON.stringify({ ...a, fromCache: undefined }) === JSON.stringify({ ...b, fromCache: undefined });
}

/**
 * What the page shows once a network read settles.
 *
 * No held copy being checked → exactly today's behaviour: whatever the loader answered
 * (a reload keeps what is on screen unless it brought a bundle - the caller's rule).
 * A held copy on screen, read-only, while the server is asked →
 *   • a bundle equal to it: the same view simply becomes editable (no remount);
 *   • a different bundle: EventWorkspace is remounted with it (key), so no editor keeps
 *     a seed from the older copy;
 *   • the server PROVED the show gone / not ours (null, not unreachable): the dead end;
 *   • nothing could be read: the held copy stays, editable as a cached copy is today,
 *     and the quiet line says the server could not be reached.
 */
function settle(prev: PageState, res: EventBundleLoad): PageState {
  const held = prev.held;
  if (held?.status !== "checking") {
    return {
      loading: false,
      bundle: res.bundle,
      unreachable: res.unreachable,
      // a server answer ends the "could not reach the server" line; the cache again keeps it
      held: res.bundle && !res.bundle.fromCache ? null : held,
      gen: prev.gen,
    };
  }
  if (res.bundle) {
    return {
      loading: false,
      bundle: res.bundle,
      unreachable: false,
      held: res.bundle.fromCache ? { ...held, status: "unreachable" } : null,
      gen: sameBundle(prev.bundle, res.bundle) ? prev.gen : prev.gen + 1,
    };
  }
  if (!res.unreachable) {
    return { loading: false, bundle: null, unreachable: false, held: null, gen: prev.gen };
  }
  return { ...prev, held: { ...held, status: "unreachable" } };
}

export function EventPage() {
  const { id } = useParams<{ id: string }>();
  const { ws } = useWorkspace();
  const [state, setState] = useState<PageState>({
    loading: true,
    bundle: null,
    unreachable: false,
    held: null,
    gen: 0,
  });
  const [runSeq, setRunSeq] = useState<RunSeqLive[]>([]);
  /** Bumped by the ลองใหม่ button to re-run the load below. */
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    /** The network read has answered: from then on the held read is old news. */
    let settled = false;
    setState((prev) => ({ loading: true, bundle: null, unreachable: false, held: null, gen: prev.gen }));
    // The copy on disk first (milliseconds, no network) - on a joined-but-silent venue
    // wifi the network read below waits out 8 s + 20 s before it gives up. Shown
    // read-only until that read settles (see settle).
    readHeldBundle(id)
      .then((bundle) => {
        if (!alive || settled || !bundle) return;
        setState((prev) => ({
          loading: false,
          bundle,
          unreachable: false,
          held: { at: heldBundleAt(id), status: "checking" },
          gen: prev.gen,
        }));
      })
      .catch(() => {});
    loadEventBundleStatus(id)
      .then((res) => {
        if (!alive) return;
        settled = true;
        setState((prev) => settle(prev, res));
      })
      .catch(() => {
        if (!alive) return;
        settled = true;
        setState((prev) => settle(prev, { bundle: null, unreachable: true }));
      });
    return () => {
      alive = false;
    };
  }, [id, attempt]);

  // router.refresh() from the reused components (the auto draft↔pending write,
  // and switching to the Summary tab) has to re-read the bundle here — there is
  // no server render to bust. Re-loads IN PLACE: no loading flash, and a reload
  // that fails or comes back empty (offline, or nothing cached yet) keeps what
  // is already on screen instead of blanking to "ไม่พบงานนี้".
  const reloading = useRef(false);
  const reloadQueued = useRef(false);
  useEffect(() => {
    if (!id) return;
    let alive = true;
    const reload = () => {
      // refresh() can fire on every trip to Summary, so run one load at a time —
      // but never DROP one: the last refresh is the one whose data gets printed
      // / exported. Queue it and re-run once the in-flight load settles.
      if (reloading.current) {
        reloadQueued.current = true;
        return;
      }
      reloading.current = true;
      reloadQueued.current = false;
      loadEventBundle(id)
        .then((bundle) => {
          // through settle: a reload that lands while a held copy is still being
          // checked is that check's answer (a different bundle remounts the editors)
          if (alive && bundle) setState((prev) => settle(prev, { bundle, unreachable: false }));
        })
        .catch(() => {})
        .finally(() => {
          reloading.current = false;
          if (alive && reloadQueued.current) reload();
        });
    };
    const off = onRouterRefresh(reload);
    return () => {
      alive = false;
      reloadQueued.current = false;
      off();
    };
  }, [id]);

  // This festival's running order, so the band sees its own live-queue card here
  // too ("อีก 12 นาที ถึงคิวเรา" / "กำลังเล่น" / the drift the caller is pushing) —
  // the desktop app is the one that actually goes to the venue. Same query the web
  // event page runs (app/(app)/events/[id]/page.tsx): tenant + event name + date.
  // Read only from a bundle that belongs to THIS route id — on a navigation the
  // previous event's bundle is still in state for one render, and fetching from it
  // would key another festival's order to this event.
  const seqEvent =
    state.bundle && state.bundle.event.id === id ? state.bundle.event : null;
  const seqTenantId = seqEvent?.tenant_id ?? null;
  const seqName = seqEvent?.name ?? null;
  const seqDate = seqEvent?.event_date ?? null;
  useEffect(() => {
    if (!id || !seqTenantId || !seqName) {
      // Nothing to show yet (still loading, or a different event) — never keep the
      // previous event's queue on screen.
      setRunSeq((prev) => (prev.length ? [] : prev));
      return;
    }
    let alive = true;
    const cacheKey = `runseq:${id}`;
    // Cached alongside the event bundle so the card survives a venue cold-boot;
    // any failure degrades to the last known order, or to no card at all.
    const fallback = () => {
      if (alive) setRunSeq(readCache<RunSeqLive[]>(cacheKey) ?? []);
    };
    if (isOffline()) {
      fallback();
    } else {
      (async () => {
        const sb = createClient();
        let q = sb
          .from("run_sequence")
          .select("*")
          .eq("tenant_id", seqTenantId)
          .eq("event_name", seqName)
          .order("sort_order", { ascending: true });
        q = seqDate ? q.eq("event_date", seqDate) : q.is("event_date", null);
        const res = await withTimeout(q, RUNSEQ_CARD_TIMEOUT_MS);
        if (!alive) return;
        // A read that never answered is a read that failed: the cached order.
        if (!res) {
          fallback();
          return;
        }
        const { data, error } = res;
        // postgrest reports a dead network as { data: null, error } instead of
        // throwing — caching that would wipe a good cached order with an empty one.
        if (error || !data) {
          fallback();
          return;
        }
        const rows = data as RunSeqLive[];
        // An empty answer can also mean the request went out as anon (a token
        // refresh that failed a moment ago — see hasLiveSession), which RLS
        // returns as no rows and no error. Keep the cached order rather than
        // overwrite it with a blank one we can't vouch for.
        if (
          rows.length === 0 &&
          (await withTimeout(hasLiveSession(), RUNSEQ_CARD_SESSION_TIMEOUT_MS)) !== true
        ) {
          fallback();
          return;
        }
        if (!alive) return;
        setRunSeq(rows);
        writeCache(cacheKey, rows);
      })().catch(fallback);
    }
    return () => {
      alive = false;
    };
  }, [id, seqTenantId, seqName, seqDate]);

  if (state.loading) {
    return <p className="py-16 text-center text-sm text-muted-foreground">กำลังโหลดงาน…</p>;
  }

  const bundle = state.bundle;
  // Nothing to show because nothing answered. NOT the same screen as the one below:
  // this one can be retried, and saying "ไม่พบงานนี้" here would be a lie about a
  // show that exists and is merely on the far side of a bad hotspot.
  if (!bundle && state.unreachable) {
    return <EventUnreachable onRetry={() => setAttempt((n) => n + 1)} />;
  }
  // Not found, or a band-tier user reaching another band's event by URL — and also
  // where a show this device DELETED OFFLINE lands. That one reaches no server either,
  // but it is not `unreachable`: the answer is local and final, so the dead end is the
  // truthful screen and a ลองใหม่ would only promise a retry that changes nothing.
  if (!bundle || (ws && !canViewGroup(ws.perms, bundle.event.group_id))) {
    return (
      <div className="space-y-4 py-16 text-center">
        <p className="text-muted-foreground">ไม่พบงานนี้ หรือไม่มีสิทธิ์เข้าถึง</p>
        <Button asChild variant="outline">
          <Link to="/dashboard">
            <ArrowLeft className="h-4 w-4" /> กลับไปหน้างานทั้งหมด
          </Link>
        </Button>
      </div>
    );
  }

  const { event } = bundle;
  const completeness = eventCompleteness({
    event,
    schedule: bundle.schedule,
    setlist: bundle.setlist,
    micCount: bundle.micMap.length,
    hasSongMics: bundle.setlist.some((s) => (s.mic_slots?.length ?? 0) > 0),
    memberMics: performersHaveMics(bundle.members, bundle.lineup),
  });
  /** This device's copy, shown before the server answered: read-only until it does. */
  const checking = state.held?.status === "checking";
  const canEdit = !!ws && canEditGroup(ws.perms, event.group_id);
  // Editing is not gated by approval — edit any time, any status (approval is just a
  // staff completeness badge). Matches the web event page.
  const editable = canEdit && !checking;
  const canResubmit = editable && completeness.complete;

  // Songs in THIS setlist whose copyright was rejected — a warning for the band's
  // Ar, and the approver's triage list. Same derivation as the web event page.
  const usedSongIds = new Set(
    bundle.setlist.map((s) => s.song_id).filter(Boolean) as string[]
  );
  const callTime = callTimeOf(bundle.schedule, event.show_start_time);
  const showTimes = showTimesLabel(callTime, event.show_start_time);
  const rejectedSongs = bundle.songs.filter(
    (s) => usedSongIds.has(s.id) && s.copyright_status === "rejected"
  );
  const setlistLibrarySongs = bundle.songs
    .filter((s) => usedSongIds.has(s.id))
    .map((s) => ({
      id: s.id,
      title: s.title,
      copyright_status: s.copyright_status,
    }));
  const showCopyrightPanel =
    !!ws && canApprove(ws.perms) && setlistLibrarySongs.length > 0;

  const canRunLive = !!ws && canLiveEdit(ws.perms);
  // Same rule as the web event page and the dashboard ticket.
  const leadLive =
    canRunLive || ws?.perms.tenantRole === "label_staff" || event.event_date === bkkTodayKey();

  return (
    <div className="space-y-3">
      {/* The show's band colour, as the web page wears it (overrides the device's own
          accent while on this band's pages). First child, like the web's. */}
      <BandSkin hex={event.group?.skin} />
      {/* The same hero as the web event page. The header's inline nav is the way
          back to Events here (no "← All Events" row — spec §G.3). The desktop is the
          copy that goes to the VENUE, so the ⋯ keeps Excel (from the bundle on
          disk), resubmitting a rejected show and the share link within reach. */}
      <EventHero
        event={event}
        callTime={callTime}
        leadLive={leadLive}
        // The web page finds the band's room with two reads this machine does not
        // cache (and the desktop ticket does not make either), so the practice
        // button opens the Training list here — labelled ห้องซ้อม, for where it goes.
        practiceRoomHref={null}
        statusActions={
          <>
            {/* อนุมัติ / ปฏิเสธ for an approver, on a show waiting for one — the daily
                reminder lands here, and the Overview pill is not the only place. Its
                router.refresh() goes through the shim to this page's re-read above. */}
            {/* Not from a held copy still being checked: its status may be old. */}
            {ws && canApprove(ws.perms) && !checking && (
              <EventApproveButton
                eventId={event.id}
                eventName={event.name}
                status={event.status as GroupStatus}
              />
            )}
            <ApprovalControl
              eventId={event.id}
              status={event.status as GroupStatus}
              canResubmit={canResubmit}
            />
          </>
        }
        more={
          <EventMoreMenu eventName={event.name}>
            {editable && (
              <Button asChild variant="secondary">
                <Link to={`/events/${event.id}/edit`}>
                  <Pencil aria-hidden /> แก้ไขรายละเอียดงาน
                </Link>
              </Button>
            )}
            {editable && (
              <ShareButton
                eventId={event.id}
                initialToken={event.share_token}
                initialExpiresAt={event.share_expires_at}
                variant="secondary"
              />
            )}
            <ExportButton
              eventId={event.id}
              groupId={event.group_id}
              variant="secondary"
              // From the bundle already on screen (and on disk), so the run sheet
              // can be produced with no network — at the venue, which is where it
              // is actually wanted.
              data={{
                event,
                schedule: bundle.schedule,
                setlist: bundle.setlist,
                micMap: bundle.micMap,
                members: bundle.members,
                lineup: bundle.lineup,
              }}
            />
            <RefreshButton variant="secondary" label="โหลดข้อมูลล่าสุด" />
          </EventMoreMenu>
        }
      >
        {/* Same words as the web page (lib/next-show.ts), whole, for a screen reader. */}
        {showTimes && <p className="sr-only">{showTimes}</p>}
      </EventHero>

      {/* The copy on screen is this device's own (0.1.53) - the same quiet line as the
          Live page, until the server confirms it. */}
      {state.held && (
        <p data-testid="event-held-note" className="no-print text-xs text-muted-foreground">
          {heldNoteText(state.held)}
        </p>
      )}

      {rejectedSongs.length > 0 && (
        <div className="no-print slab p-3 shadow-[inset_3px_0_0_hsl(var(--destructive)),inset_0_0_0_1px_hsl(var(--border))]">
          <div className="flex items-center gap-2 font-semibold text-foreground">
            <AlertTriangle aria-hidden className="h-5 w-5 shrink-0 text-destructive" />
            เพลงในงานนี้ถูกปฏิเสธลิขสิทธิ์ ({rejectedSongs.length})
          </div>
          <ul className="ml-7 mt-1.5 list-disc space-y-0.5 text-sm text-muted-foreground">
            {rejectedSongs.map((s) => (
              <li key={s.id}>
                <span className="font-medium text-foreground">{s.title}</span> —
                ควรเปลี่ยนเพลงหรือตรวจสอบลิขสิทธิ์ก่อนแสดง
              </li>
            ))}
          </ul>
        </div>
      )}

      <EventWorkspace
        // A held copy replaced by a DIFFERENT server answer remounts every editor
        // (see settle); every other change of data keeps them, as before.
        key={state.gen}
        event={event}
        eventId={event.id}
        tenantId={event.tenant_id}
        editable={editable}
        completeness={completeness}
        eventType={event.event_type as EventType}
        showStartTime={event.show_start_time}
        hardOutTime={event.hard_out_time}
        schedule={bundle.schedule}
        setlist={bundle.setlist}
        micMap={bundle.micMap}
        members={bundle.members}
        songs={bundle.songs}
        lineup={bundle.lineup}
        runSeq={runSeq}
        canRunLive={canRunLive}
        liveInHero
        // Served from the read-cache (offline, or a read that timed out): the Summary
        // shows it, the editors are not re-seeded from it - it is older than any edit
        // saved online since the last online read (hunt 6, 2026-10-27).
        cachedCopy={bundle.fromCache === true}
        readOnlyNote={
          checking && canEdit ? (
            <>
              <span className="font-semibold text-foreground">ดูอย่างเดียวชั่วคราว</span> —
              แก้ได้เมื่อเช็กข้อมูลล่าสุดเสร็จ
            </>
          ) : undefined
        }
        // Under the run sheet, on Summary (spec G.3) — not between the hero and the
        // tabs, where 12 songs' rows pushed the tabs off a phone's first screen.
        summaryFooter={
          showCopyrightPanel ? <EventCopyrightPanel songs={setlistLibrarySongs} /> : null
        }
      />
    </div>
  );
}
