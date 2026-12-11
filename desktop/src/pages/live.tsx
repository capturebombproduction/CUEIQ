// Desktop Show Runner — mirrors app/(app)/events/[id]/live/page.tsx. Reuses the
// full LiveMode component verbatim (2.5k lines of show-running + multi-device
// audio), plus the readiness preflight and the on-device snapshot writer, driven
// by a client-fetched bundle. This is the milestone the whole desktop pivot is for.
import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LiveMode } from "@/components/event/live-mode";
import { ShowReadinessCheck } from "@/components/event/show-readiness-check";
import { canLiveEdit, canViewGroup } from "@/lib/permissions";
import {
  resolveAudioTargets,
  resolveLocalOnlyCandidates,
  type SongAudioMap,
} from "@/lib/audio-targets";
import {
  heldBundleAt,
  loadEventBundleStatus,
  readHeldBundle,
  type EventBundle,
  type EventBundleLoad,
} from "~/data/event-bundle";
import { useWorkspace } from "~/data/workspace-context";
import { ImmersiveLoading } from "~/components/immersive-loading";
import { songSignalMap } from "@/lib/song-signal";
import { isLiveShowActive } from "@/lib/live-guard";
import { heldNoteText, sameBundle, type HeldNote } from "~/components/held-note";

type PageState = {
  loading: boolean;
  bundle: EventBundle | null;
  held: HeldNote | null;
  /** LiveMode's key: bumped only when a server answer DIFFERENT from the held copy
   *  replaced it before any show started here (see settle). */
  gen: number;
};

/**
 * What the page shows once the NETWORK read settles (offline package, 0.1.53).
 *
 * Nothing from disk on screen → exactly today's behaviour: whatever the loader answered.
 * A held copy on screen →
 *   • a server bundle: take it (readiness card, name, song signal follow the server) -
 *     unless a show is running on this device, which keeps what it has: LiveMode heals
 *     its own setlist through its refetch, and a running show is never touched.
 *     When it DIFFERS from the held copy and no show runs, LiveMode is remounted on it
 *     (key): it reads its seeds once at mount, and its own refetch needs the realtime
 *     channel - on a hall network that blocks websockets it would keep the older order
 *     and audio paths with nothing on screen saying so, and an Admin's quick reorder
 *     in the first second would write the older sort_order values (review, 12-11);
 *   • the server PROVED the show gone / not ours (null, not unreachable): the dead end -
 *     again never while a show runs;
 *   • anything else (unreachable, the cache again): keep the held copy, say so.
 */
function settle(prev: PageState, res: EventBundleLoad): PageState {
  if (!prev.held) return { loading: false, bundle: res.bundle, held: null, gen: prev.gen };
  if (res.bundle && !res.bundle.fromCache) {
    if (isLiveShowActive()) return { ...prev, held: null };
    return {
      loading: false,
      bundle: res.bundle,
      held: null,
      gen: sameBundle(prev.bundle, res.bundle) ? prev.gen : prev.gen + 1,
    };
  }
  if (!res.bundle && !res.unreachable) {
    return isLiveShowActive() ? { ...prev, held: null } : { loading: false, bundle: null, held: null, gen: prev.gen };
  }
  return { ...prev, held: { ...prev.held, status: "unreachable" } };
}

export function LivePage() {
  const { id } = useParams<{ id: string }>();
  const { ws } = useWorkspace();
  const [state, setState] = useState<PageState>({ loading: true, bundle: null, held: null, gen: 0 });

  useEffect(() => {
    if (!id) return;
    let alive = true;
    /** The network read has answered: from then on the held read is old news. */
    let settled = false;
    setState((prev) => ({ loading: true, bundle: null, held: null, gen: prev.gen }));
    // The copy on disk first (milliseconds, no network) - on a joined-but-silent venue
    // wifi the network read below waits out 8 s + 20 s before it gives up.
    readHeldBundle(id)
      .then((bundle) => {
        if (!alive || settled || !bundle) return;
        setState((prev) => ({
          loading: false,
          bundle,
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
  }, [id]);

  // Opened while the server could not be reached: ask again when the network comes back
  // (hunt 14). Before, the quiet line stayed and the readiness card kept following the held
  // setlist - a song the server gained meanwhile could show green with its file not here.
  // Same settle: a running show is never touched, a different answer remounts only before
  // one starts. Only while the held copy is still unconfirmed: an answer that lands after
  // the server already filled the page (a flapping wifi, two asks out) changes nothing.
  // The answer is applied even after this effect ended - it ends exactly when an answer lands
  // (held → null) - so a route change is told apart by the id, not by a cleanup flag.
  const routeId = useRef(id);
  routeId.current = id;
  const heldUnreachable = state.held?.status === "unreachable";
  useEffect(() => {
    if (!id || !heldUnreachable) return;
    const askAgain = () => {
      loadEventBundleStatus(id).then(
        (res) => {
          if (routeId.current === id) setState((prev) => (prev.held ? settle(prev, res) : prev));
        },
        () => {}
      );
    };
    window.addEventListener("online", askAgain);
    return () => window.removeEventListener("online", askAgain);
  }, [id, heldUnreachable]);

  if (state.loading) {
    // Immersive route: no header to leave by while the load runs out its budgets.
    return <ImmersiveLoading eventId={id} label="กำลังโหลดโชว์…" />;
  }

  const bundle = state.bundle;
  // Anyone who can VIEW the event may open Live Mode to rehearse; in-show editing
  // (canLiveEdit) is Admin-only. Band-tier users can't open another band's Live.
  if (!bundle || (ws && !canViewGroup(ws.perms, bundle.event.group_id))) {
    return (
      <div className="space-y-4 py-16 text-center">
        <p className="text-muted-foreground">ไม่พบโชว์นี้ หรือไม่มีสิทธิ์เข้าถึง</p>
        <Button asChild variant="outline">
          <Link to="/dashboard">
            <ArrowLeft className="h-4 w-4" /> กลับไปหน้างานทั้งหมด
          </Link>
        </Button>
      </div>
    );
  }

  const { event } = bundle;
  const canEdit = !!ws && canLiveEdit(ws.perms);

  // song_id → audio, so a library-linked setlist item plays its song file.
  const songAudio: SongAudioMap = Object.fromEntries(
    bundle.songs.map((s) => [s.id, { path: s.audio_path ?? null, name: s.audio_name ?? null }])
  );
  const audioTargets = resolveAudioTargets(bundle.setlist, songAudio);
  // Rows whose song has no online master — either this device holds the file
  // (an upload queued at a venue) or that row will be silent. Either way the
  // preflight has to see them; resolveAudioTargets deliberately does not.
  const localOnly = resolveLocalOnlyCandidates(bundle.setlist, songAudio);

  // Immersive (the shell drops its header and its <main> padding on this route):
  // the back link is in Live Mode's own top bar.
  // Stage size: Live Mode's root is one screen tall over a FIXED 112 px dock, so the
  // card in flow above it pushed the board's bottom — the NOW card's fade and volume
  // rows — under the dock. The page is that one-screen column instead: the card takes
  // its share (capped, scrolling inside itself once it opens) and Live Mode's root the
  // rest; `> .live-root` (0,2,0) outranks the root's own `stage:h-[100dvh]` (0,1,0).
  // Where the card should live in the end is still พี่'s call
  // (review-shots/design/PLANS-surfaces-critic.md, finding L6).
  return (
    <div className="stage:flex stage:h-[100dvh] stage:flex-col stage:[&>.live-root]:h-auto stage:[&>.live-root]:min-h-0 stage:[&>.live-root]:flex-1">
      {/* `setlist` is what lets the preflight reconcile rows against the resolvers —
          without it a row whose song was deleted leaves no trace in either list and
          the check prints a green "พร้อมโชว์ออฟไลน์" over a track that plays nothing.
          Round 10 built that guard and never passed this prop. */}
      {/* Its own gutter now that <main> has none; `empty:hidden` when it has nothing to say. */}
      {/* Below `stage` the card is in flow with no row to share, so an opened one (a
          long list of missing files) pushed Live Mode a screen down; capped here at
          40dvh, scrolling inside itself. At `stage` the 30dvh cap on this same element
          takes over (it wins: variants come after the plain utility). */}
      <div className="px-4 pt-3 empty:hidden max-h-[40dvh] overflow-y-auto stage:max-h-[30dvh] stage:shrink-0 stage:overflow-y-auto stage:px-5">
        {/* The copy on screen is this device's own (0.1.53): one quiet line until the
            server confirms it, inside the card's strip so the stage board keeps its
            one-screen layout. */}
        {state.held && (
          <p data-testid="live-held-note" className="pb-2 text-xs text-muted-foreground">
            {heldNoteText(state.held)}
          </p>
        )}
        <ShowReadinessCheck
          eventId={event.id}
          targets={audioTargets}
          localOnly={localOnly}
          setlist={bundle.setlist}
        />
      </div>
      <LiveMode
        // a held copy replaced by a DIFFERENT server answer before any show started
        // here (see settle) - never while a show runs
        key={state.gen}
        eventId={event.id}
        groupId={event.group_id}
        eventName={event.name}
        items={bundle.setlist}
        songAudio={songAudio}
        songSignal={songSignalMap(bundle.songs)}
        canEdit={canEdit}
        lastRunSeconds={event.last_run_seconds ?? null}
        lastRunAt={event.last_run_at ?? null}
        eventDate={event.event_date ?? null}
        showStartTime={event.show_start_time ?? null}
        hardOutTime={event.hard_out_time ?? null}
        userId={ws?.user?.id ?? null}
        tenantId={ws?.membership?.tenant_id ?? null}
      />
    </div>
  );
}
