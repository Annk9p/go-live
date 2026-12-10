// แถวรายละเอียดเหนือตาราง (แคมเปญ / หมายเหตุ) · supabase/021
// เป็นข้อความประกอบตารางเท่านั้น — ไม่เกี่ยวกับรอบไลฟ์ ค่าคอม เวลางาน หรือวันหยุดพิเศษ
import type { PlatformCode } from "./types.ts";
import { dayIndex } from "./time.ts";

export interface ScheduleNote {
  id: string;
  /** null = ทั้ง Shopee และ TikTok */
  platform: PlatformCode | null;
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD (รวมวันนี้)
  text: string;
  color: string; // #RRGGBB
}
export interface NoteRow { id: number | string; platform: string | null; date_from: string; date_to: string; text: string; color: string }
export const noteFromRow = (r: NoteRow): ScheduleNote => ({
  id: String(r.id), platform: r.platform === "SHOPEE" || r.platform === "TIKTOK" ? r.platform : null,
  from: r.date_from, to: r.date_to, text: r.text, color: r.color.toUpperCase(),
});

/** สีให้เลือก (พื้นเข้ม ตัวอักษรขาว · อ่านชัด) */
export const NOTE_COLORS = ["#1D4ED8", "#E1122D", "#B45309", "#047857", "#6D28D9", "#374151"] as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function validNote(n: Pick<ScheduleNote, "from" | "to" | "text" | "color" | "platform">): boolean {
  if (!DATE.test(n.from) || !DATE.test(n.to) || n.to < n.from) return false;
  if (dayIndex(n.to) - dayIndex(n.from) > 61) return false;
  const t = n.text.trim();
  return t.length >= 1 && t.length <= 80 && /^#[0-9A-Fa-f]{6}$/.test(n.color) && (n.platform === null || n.platform === "SHOPEE" || n.platform === "TIKTOK");
}

/** รายการที่แสดงในตารางของ Platform + เดือน (ทับช่วงเดือน) */
export function notesFor(notes: readonly ScheduleNote[], platform: PlatformCode, dates: readonly string[]): ScheduleNote[] {
  if (!dates.length) return [];
  const a = dates[0], b = dates[dates.length - 1];
  return notes.filter((n) => (n.platform === null || n.platform === platform) && n.to >= a && n.from <= b)
    .sort((x, y) => x.from.localeCompare(y.from) || y.to.localeCompare(x.to) || x.id.localeCompare(y.id));
}

export interface LaneItem<T> { item: T; start: number; span: number }
/** จัดเป็นแถว (lane) ไม่ให้ทับกัน · start/span = ตำแหน่งคอลัมน์ในเดือน (ตัดส่วนที่อยู่นอกเดือน) */
export function noteLanes<T extends { from: string; to: string }>(items: readonly T[], dates: readonly string[]): LaneItem<T>[][] {
  if (!dates.length) return [];
  const first = dayIndex(dates[0]), n = dates.length;
  const lanes: LaneItem<T>[][] = [];
  const ends: number[] = [];
  for (const it of items) {
    const start = Math.max(0, dayIndex(it.from) - first), end = Math.min(n - 1, dayIndex(it.to) - first);
    if (end < start) continue;
    let lane = ends.findIndex((e) => e < start);
    if (lane < 0) { lane = lanes.length; lanes.push([]); ends.push(-1); }
    lanes[lane].push({ item: it, start, span: end - start + 1 });
    ends[lane] = end;
  }
  return lanes;
}
