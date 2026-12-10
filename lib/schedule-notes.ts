// แถวเหนือตาราง · supabase/021 + 022
// - Campaign: แคมเปญ / หมายเหตุ (kind = CAMPAIGN)
// - Day Off: วันหยุดพิเศษของ MC (supabase/019 · คิด % นอกเวลา) + วันหยุดที่ "แจ้งเฉยๆ" เช่น OFFICE หยุด (kind = DAYOFF · ไม่กระทบ %)
// ข้อความในตารางนี้ไม่เกี่ยวกับรอบไลฟ์ ค่าคอม หรือเวลางาน — มีแค่วันหยุดพิเศษ (019) ที่มีผลกับ % ตามกติกาเดิม
import type { PlatformCode } from "./types.ts";
import { dayIndex } from "./time.ts";
import type { Holiday } from "./holidays.ts";

export type NoteKind = "CAMPAIGN" | "DAYOFF";

export interface ScheduleNote {
  id: string;
  /** null = ทั้ง Shopee และ TikTok */
  platform: PlatformCode | null;
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD (รวมวันนี้)
  text: string;
  color: string; // #RRGGBB
  /** ไม่มี = CAMPAIGN (ข้อมูลก่อนรัน 022) */
  kind?: NoteKind;
}
export interface NoteRow { id: number | string; platform: string | null; date_from: string; date_to: string; text: string; color: string; kind?: string | null }
export const noteFromRow = (r: NoteRow): ScheduleNote => ({
  id: String(r.id), platform: r.platform === "SHOPEE" || r.platform === "TIKTOK" ? r.platform : null,
  from: r.date_from, to: r.date_to, text: r.text, color: r.color.toUpperCase(), kind: r.kind === "DAYOFF" ? "DAYOFF" : "CAMPAIGN",
});
export const kindOf = (n: Pick<ScheduleNote, "kind">): NoteKind => n.kind ?? "CAMPAIGN";

/** สีให้เลือก (พื้นเข้ม ตัวอักษรขาว · อ่านชัด) */
export const NOTE_COLORS = ["#1D4ED8", "#E1122D", "#B45309", "#047857", "#6D28D9", "#374151"] as const;
/** สีแถว Day Off แบบชีตของทีม (เหลือง ฟ้า ดำ ม่วง ส้ม เทา) · ตัวอักษรเลือกขาว/ดำให้เองตามพื้น */
export const DAYOFF_COLORS = ["#FDE047", "#67E8F9", "#111827", "#9333EA", "#FB923C", "#9CA3AF"] as const;
/** วันหยุดพิเศษ (019) ใช้สีตามขอบเขต: ทุกคน = ดำ "Day Off" · บางคน = ฟ้า (เช่น พักร้อน) */
export const HOLIDAY_ALL_COLOR = "#111827";
export const HOLIDAY_SOME_COLOR = "#67E8F9";
export const DAYOFF_LABEL_COLOR = "#9333EA";

const lum = (hex: string) => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 1;
  const v = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
};
/** ตัวอักษรบนพื้นสีนี้: ขาว หรือ ดำเข้ม (เลือกอันที่คอนทราสต์สูงกว่า) */
export const textOn = (bg: string) => ((lum(bg) + 0.05) / 0.05 >= 1.05 / (lum(bg) + 0.05) ? "#111827" : "#FFFFFF");

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function validNote(n: Pick<ScheduleNote, "from" | "to" | "text" | "color" | "platform" | "kind">): boolean {
  if (n.kind !== undefined && n.kind !== "CAMPAIGN" && n.kind !== "DAYOFF") return false;
  if (!DATE.test(n.from) || !DATE.test(n.to) || n.to < n.from) return false;
  if (dayIndex(n.to) - dayIndex(n.from) > 61) return false;
  const t = n.text.trim();
  return t.length >= 1 && t.length <= 80 && /^#[0-9A-Fa-f]{6}$/.test(n.color) && (n.platform === null || n.platform === "SHOPEE" || n.platform === "TIKTOK");
}

/** รายการที่แสดงในตารางของ Platform + เดือน (ทับช่วงเดือน) */
export function notesFor(notes: readonly ScheduleNote[], platform: PlatformCode, dates: readonly string[], kind: NoteKind = "CAMPAIGN"): ScheduleNote[] {
  if (!dates.length) return [];
  const a = dates[0], b = dates[dates.length - 1];
  return notes.filter((n) => kindOf(n) === kind && (n.platform === null || n.platform === platform) && n.to >= a && n.from <= b)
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

/** ช่องในแถว Campaign / Day Off */
export interface BandItem { key: string; from: string; to: string; text: string; color: string; note?: ScheduleNote; holiday?: Holiday }

export const campaignItems = (notes: readonly ScheduleNote[], platform: PlatformCode, dates: readonly string[]): BandItem[] =>
  notesFor(notes, platform, dates).map((n) => ({ key: `n${n.id}`, from: n.from, to: n.to, text: n.text, color: n.color, note: n }));

/** ข้อความวันหยุดพิเศษ: ชื่อ (+ ชื่อ MC ถ้าเป็นของบางคนและชื่อยังไม่อยู่ในข้อความ) */
export function holidayText(h: Holiday, hostName: (id: string) => string): string {
  const names = h.hostIds.map(hostName).filter((n) => n && !h.name.toLowerCase().includes(n.toLowerCase()));
  return names.length ? `${h.name} · ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` +${names.length - 3}` : ""}` : h.name;
}

/** แถว Day Off: วันหยุดพิเศษ (019) + วันหยุดแจ้งเฉยๆ (DAYOFF) ที่ทับเดือนนี้ */
export function dayOffItems(notes: readonly ScheduleNote[], holidays: readonly Holiday[], platform: PlatformCode, dates: readonly string[], hostName: (id: string) => string): BandItem[] {
  if (!dates.length) return [];
  const a = dates[0], b = dates[dates.length - 1];
  const hs: BandItem[] = holidays.filter((h) => h.to >= a && h.from <= b).map((h) => ({
    key: `h${h.id}`, from: h.from, to: h.to, holiday: h, text: holidayText(h, hostName),
    color: h.hostIds.length ? HOLIDAY_SOME_COLOR : HOLIDAY_ALL_COLOR,
  }));
  const ns: BandItem[] = notesFor(notes, platform, dates, "DAYOFF").map((n) => ({ key: `n${n.id}`, from: n.from, to: n.to, text: n.text, color: n.color, note: n }));
  return [...hs, ...ns].sort((x, y) => x.from.localeCompare(y.from) || y.to.localeCompare(x.to) || x.key.localeCompare(y.key));
}
