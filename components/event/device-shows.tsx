"use client";

import Link from "next/link";
import { CheckCircle2, HardDriveDownload, Loader2, Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dateParts } from "@/components/event/date-parts";
import { shortClock } from "@/lib/time";

/** One show for the "On This Device" block. `ready` = the run sheet AND every file are on
 *  this device; otherwise `files` says how far the files got. */
export type DeviceShowRow = {
  id: string;
  name: string;
  event_date: string | null;
  show_start_time: string | null;
  ready: boolean;
  /** `ready` was confirmed against the server, or there is no network to confirm with. A ready
   *  row that is not checked yet can still open Live, but does not say "พร้อม". */
  checked: boolean;
  files: { ready: number; total: number };
  /** Live Mode is this person's button for this show (the ticket's own rule). */
  canLive: boolean;
};

/**
 * "On This Device" (desktop 0.1.53, offline package STEP 8). The shows of the coming days
 * that this laptop can run with NO internet, each with a straight way into Live Mode - the
 * ticket above has one only for the NEXT show, and some days have two. Drawn from what the
 * device holds, so it is still there when the venue's wifi is dead. Absent when nothing is
 * ready (no empty box). Desktop only: the caller renders it behind `native`.
 */
export function DeviceShows({ rows, preparing }: { rows: DeviceShowRow[]; /** ids a running prepare is fetching */ preparing: readonly string[] }) {
  if (!rows.some((r) => r.ready)) return null;
  return (
    <section aria-label="On this device" data-testid="device-shows" className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-0.5">
        <span className="eyebrow key">On This Device</span>
        <span className="text-[12.5px] text-muted-foreground">พร้อมเล่นบนเครื่องนี้ · ไม่ต้องใช้เน็ต</span>
      </div>
      <div className="flex flex-col gap-[2px]">
        {rows.map((r) => {
          const dp = dateParts(r.event_date);
          const time = shortClock(r.show_start_time);
          const busy = preparing.includes(r.id);
          return (
            <div
              key={r.id}
              data-testid="device-show"
              data-ready={r.ready ? "true" : "false"}
              className="slab flex min-h-[56px] items-center gap-3 px-3.5 py-2"
            >
              <div className="w-[38px] flex-none text-center leading-none">
                <div className="num text-[22px]">{dp?.day ?? "—"}</div>
                <div className="eyebrow mt-[3px] text-[10px] text-faint">{dp?.mon ?? ""}</div>
              </div>
              <div className="min-w-0 flex-1">
                <p title={r.name} className="truncate text-[14px] font-medium">
                  {r.name}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {time && <span className="num text-[15px] leading-none">{time}</span>}
                  {r.ready && !r.checked ? (
                    <span
                      className="chip chip-neutral"
                      data-testid="device-show-checking"
                      title="ในเครื่องมีครบตามที่เตรียมไว้ กำลังเช็กกับเซิร์ฟเวอร์ว่ามีอะไรเปลี่ยนไหม"
                    >
                      <Loader2 aria-hidden className="animate-spin" /> มีในเครื่อง · กำลังเช็ก
                    </span>
                  ) : r.ready ? (
                    <span className="chip chip-success" title="ข้อมูลงานและไฟล์เพลงอยู่ในเครื่องนี้ครบ เปิด Live Mode ได้แม้ไม่มีเน็ต">
                      <CheckCircle2 aria-hidden /> พร้อม
                    </span>
                  ) : (
                    <span className="chip chip-neutral">
                      {busy ? <Loader2 aria-hidden className="animate-spin" /> : <HardDriveDownload aria-hidden />}
                      {busy ? "กำลังเตรียม" : "ยังไม่ครบ"}
                      {r.files.total > 0 && ` ${r.files.ready}/${r.files.total}`}
                    </span>
                  )}
                </div>
              </div>
              {r.ready && r.canLive && (
                <Button asChild className="h-11 flex-none px-3">
                  <Link href={`/events/${r.id}/live`}>
                    <Radio aria-hidden />
                    <span className="en">Live Mode</span>
                  </Link>
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
