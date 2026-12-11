// The quiet line a page shows while the show on screen came off this device's disk
// (offline package, 0.1.53): pages/live.tsx and pages/event.tsx say it the same way.

/** The copy on screen came off this device's disk, and the server has not confirmed it
 *  (yet): "checking" while the network read is out, "unreachable" once it gave up. */
export type HeldNote = { at: string | null; status: "checking" | "unreachable" };

/** " (เก็บเมื่อ 12 ธ.ค. 18:05)" from heldBundleAt's ISO time - empty when unknown. */
export function keptAt(at: string | null): string {
  if (!at) return "";
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  return ` (เก็บเมื่อ ${d.toLocaleString("th-TH", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Bangkok",
  })})`;
}

export function heldNoteText(held: HeldNote): string {
  return held.status === "checking"
    ? `เปิดจากข้อมูลในเครื่อง${keptAt(held.at)} · กำลังเช็กข้อมูลล่าสุด…`
    : `ยังต่อเซิร์ฟเวอร์ไม่ได้ — ใช้ข้อมูลในเครื่อง${keptAt(held.at)}`;
}

/** Same data, ignoring the "this came from the cache" mark (both loaders overlay the
 *  edits queued on this device, so a held copy and a server read compare fairly). */
export function sameBundle<T extends object>(a: T | null, b: T | null): boolean {
  if (!a || !b) return a === b;
  return JSON.stringify({ ...a, fromCache: undefined }) === JSON.stringify({ ...b, fromCache: undefined });
}
