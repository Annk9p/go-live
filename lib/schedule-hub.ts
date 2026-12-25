// หน้า "ตารางไลฟ์" ของ MC (ตารางของฉัน / ตารางรวม · ตัวกรองแพลตฟอร์ม · ดูเวลาว่าง · ปฏิทิน / รายการ) — ตรรกะล้วน ใช้ได้ทั้งหน้าเว็บและเทสต์
// - ข้อมูลรอบมาจากตารางที่เผยแพร่ (ชีต) + การกระทำกับรอบ (supabase/017, 018) เท่านั้น · ไม่สร้างรอบหรือ Slot ว่างจากช่องว่างในปฏิทิน
// - เวลาว่าง = Slot ว่างของระบบเดิม (openSlotsFor): รอบที่เจ้าของกดยกเลิก ยังไม่มีคนจอง ยังไม่เริ่ม
// - สถานะใช้ของระบบเดิม: ยืนยันแล้ว / รอยืนยัน / รอคนแทนตอบรับ / ยกเลิก / ไม่ขึ้นไลฟ์ / เปิดจอง / จองแล้ว / ไลฟ์แทน + ตามเวลา (กำลังไลฟ์ / จบแล้ว)
import type { PlatformCode, Schedule } from "./types.ts";
import { coverOf, isMissed } from "./slot-actions.ts";
import { absInterval, addDays, daysInMonth, startOfWeek } from "./time.ts";
import { endedByReport } from "./live-report.ts";

export type HubMode = "mine" | "team";
export type HubPlatform = "ALL" | PlatformCode;

/** ตารางของฉัน = รอบที่ฉันไลฟ์ (รวมที่รับแทน/จองไว้) + รอบของฉันที่ส่งต่อไปแล้ว · ตารางรวม = ทุกรอบที่มีสิทธิ์เห็น */
export const scopeOf = (all: readonly Schedule[], mode: HubMode, meId: string) =>
  mode === "mine" ? all.filter((s) => s.hostId === meId || s.origHostId === meId) : [...all];

export const byPlatform = (list: readonly Schedule[], pf: HubPlatform) => (pf === "ALL" ? [...list] : list.filter((s) => s.platform === pf));

export const sortByTime = (list: readonly Schedule[]) => [...list].sort((a, b) => absInterval(a)[0] - absInterval(b)[0] || a.hostName.localeCompare(b.hostName));

/** ช่องปฏิทินรายเดือน (เริ่มวันจันทร์) · null = ช่องว่างก่อน/หลังเดือน */
export function monthCells(month: string): (string | null)[] {
  const first = `${month}-01`;
  const lead = (absDay(first) - absDay(startOfWeek(first)));
  const n = daysInMonth(month);
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let i = 0; i < n; i++) cells.push(addDays(first, i));
  while (cells.length % 7) cells.push(null);
  return cells;
}
const absDay = (d: string) => Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000);

/** รอบของฉันที่ส่งต่อ/มีคนจองต่อไปแล้ว = นับเป็นยกเลิกของฉัน (กติกาเดียวกับ lib/performance isCancelEvent) */
export const movedAway = (s: Schedule, meId: string) => s.origHostId === meId && s.hostId !== meId;
/** รอบที่นับเป็นไลฟ์: ไม่ยกเลิก · ตารางของฉันไม่นับรอบที่ส่งต่อไปแล้ว (ตารางรวมยังนับ เพราะมีคนไลฟ์แทน) */
export const countsAsLive = (s: Schedule, mode: HubMode, meId: string) => s.status !== "CANCELLED" && !(mode === "mine" && movedAway(s, meId));

/** จุดสีบนปฏิทิน: วันไหนมีไลฟ์แพลตฟอร์มไหน (ไม่นับรอบที่ยกเลิก) */
export function dayMarks(list: readonly Schedule[]): Map<string, { SHOPEE: number; TIKTOK: number }> {
  const m = new Map<string, { SHOPEE: number; TIKTOK: number }>();
  for (const s of list) {
    if (s.status === "CANCELLED") continue;
    const x = m.get(s.date) ?? { SHOPEE: 0, TIKTOK: 0 };
    x[s.platform]++;
    m.set(s.date, x);
  }
  return m;
}

export type ChipTone = "ok" | "wait" | "cancel" | "open" | "moved" | "live" | "done";
export interface Chip { label: string; tone: ChipTone }

/**
 * ป้ายสถานะของรอบ (ใช้สถานะที่ระบบรองรับอยู่แล้วเท่านั้น)
 * - actionsOn = false: ยังไม่ได้ติดตั้ง 017 → แสดงเฉพาะสถานะตามเวลา/ชีต
 * - meId = คนที่ดู (ใช้บอก "ฉันจอง" / "ส่งต่อแล้ว")
 */
export function chipsOf(s: Schedule, nowAbs: number, meId: string, actionsOn: boolean): Chip[] {
  const a = s.action;
  const [st, en] = absInterval(s);
  const out: Chip[] = [];
  const cover = coverOf(a);
  if (a?.cancelKind === "NO_SHOW") return [{ label: "ไม่ขึ้นไลฟ์", tone: "cancel" }];
  if (a?.cancelKind === "CANCEL" && !a.bookedBy) {
    out.push({ label: "ยกเลิก", tone: "cancel" });
    if (st > nowAbs && a.ownerHostId !== meId) out.push({ label: "เปิดจอง", tone: "open" });
    return out;
  }
  if (s.status === "CANCELLED") return [{ label: "ยกเลิก", tone: "cancel" }];
  // คนอื่นไลฟ์แทนรอบของฉัน
  if (cover && s.origHostId === meId && cover.id !== meId) return [{ label: cover.booked ? `${cover.name} จองแล้ว` : `ยกเลิก · ส่งต่อให้ ${cover.name}`, tone: cover.booked ? "moved" : "cancel" }];
  if (st <= nowAbs && en > nowAbs && !endedByReport(s)) {
    out.push({ label: "กำลังไลฟ์", tone: "live" });
    // supabase/024: ยังไม่ยืนยัน → สถานะค้าง "รอยืนยัน" จนจบรอบ
    if (actionsOn && !a?.confirmedAt && !s.report) out.push({ label: "รอยืนยัน", tone: "wait" });
  } else if (en <= nowAbs || st <= nowAbs) out.push(actionsOn && isMissed(s, nowAbs) ? { label: "ขาดไลฟ์", tone: "cancel" } : { label: s.report ? "บันทึกผลแล้ว" : "จบแล้ว", tone: "done" });
  else if (actionsOn) {
    if (a?.handoverStatus === "PENDING") out.push({ label: "รอคนแทนตอบรับ", tone: "wait" });
    else out.push(a?.confirmedAt ? { label: "ยืนยันแล้ว", tone: "ok" } : { label: "รอยืนยัน", tone: "wait" });
  }
  if (cover) out.push({ label: cover.booked ? (cover.id === meId ? "ฉันจองรอบนี้" : "จองแล้ว") : (cover.id === meId ? "ฉันไลฟ์แทน" : "ไลฟ์แทน"), tone: "moved" });
  return out;
}

/** แยกรายการของวันตาม MC (ตารางรวม) — เรียงตามเวลาเริ่มรอบแรกของแต่ละคน */
export function groupByHost(list: readonly Schedule[]): { hostId: string; hostName: string; items: Schedule[] }[] {
  const m = new Map<string, { hostId: string; hostName: string; items: Schedule[] }>();
  for (const s of sortByTime(list)) {
    const g = m.get(s.hostId) ?? { hostId: s.hostId, hostName: s.hostName, items: [] };
    g.items.push(s);
    m.set(s.hostId, g);
  }
  return [...m.values()];
}

/* ---------- เวลาว่าง: ตัวกรองวันที่ ---------- */
export type SlotDateFilter = { kind: "ALL" } | { kind: "DAY"; date: string } | { kind: "MONTH"; month: string };

export function bySlotDate(list: readonly Schedule[], f: SlotDateFilter): Schedule[] {
  if (f.kind === "DAY") return list.filter((s) => s.date === f.date);
  if (f.kind === "MONTH") return list.filter((s) => s.date.startsWith(f.month));
  return [...list];
}

/** เดือนที่มี Slot ว่าง (เรียงจากใกล้ไปไกล) */
export const slotMonths = (list: readonly Schedule[]) => [...new Set(list.map((s) => s.date.slice(0, 7)))].sort();
