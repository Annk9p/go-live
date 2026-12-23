// สรุปผลงานทีม (แอดมิน) — ตรรกะล้วน ใช้ได้ทั้งหน้าเว็บ ไฟล์ดาวน์โหลด และเทสต์
// ไม่ใช้ยอดขาย/ค่าคอมเลย · ใช้ข้อมูลจริงที่มีอยู่: ตารางที่เผยแพร่ (หลังรวมบันทึกผล + ยกเลิก/คนแทน/จอง)
//
// ฐาน "รอบที่ได้รับมอบหมาย" = กติกาเดียวกับหน้าผลงานของ MC (lib/performance confirmedBase · อนุมัติ 2026-12-08):
//   รอบในตารางที่เผยแพร่ ไม่รวมรอบที่ชีตยกเลิกเอง ไม่รวมข้อมูลตัวอย่าง · จำนวนรอบของ 1 Slot ตามความยาว: 1–3 ชม. = 1 · 4 ชม. = 2 (roundsOf ใน lib/time · อนุมัติ 2026-12-23)
//   รอบที่มีคนรับแทน/จองต่อ ยังเป็น Slot เดิม (ไม่นับซ้ำ) — คนรับแทนได้ตัวเลข "ไลฟ์แทน/จองเพิ่ม" แยกต่างหาก
//
// สถานะของ 1 Slot (มีได้อย่างเดียว):
//   สำเร็จ        = บันทึกผล ไลฟ์ครบเวลา / รีไลฟ์ / ส่งต่อให้คนอื่น (มีคนไลฟ์แทน)
//   ไม่ครบเวลา    = บันทึกผล ไลฟ์ไม่ครบเวลา
//   ยกเลิก        = ยกเลิกผ่านแอป / บันทึกผลว่ายกเลิก / แอดมินระบุว่าไม่ขึ้นไลฟ์
//   ยังไม่บันทึก  = จบเวลาแล้วแต่ยังไม่มีบันทึกผล → ค้างรอแอดมินตรวจสอบ ไม่เปลี่ยนเป็นสถานะอื่นเอง
//   ยังไม่ถึงเวลา = ยังไม่จบเวลา
//   ก่อนเริ่มใช้แอป = จบก่อน MC เริ่มใช้แอป (กติกาเดิม: ไม่ต้องบันทึกผล)
import type { PlatformCode, Schedule } from "./types.ts";
import { absInterval, addDays, daysInMonth, dayIndex, roundsOf } from "./time.ts";
import { ownerOf } from "./live-report.ts";
import { monthRange } from "./performance.ts";

export type SlotOutcome = "SUCCESS" | "PARTIAL" | "CANCELLED" | "UNRECORDED" | "UPCOMING" | "BEFORE_START";
export const OUTCOME_LABEL: Record<SlotOutcome, string> = {
  SUCCESS: "ไลฟ์สำเร็จ", PARTIAL: "ไลฟ์ไม่ครบเวลา", CANCELLED: "ยกเลิก", UNRECORDED: "ยังไม่บันทึก",
  UPCOMING: "ยังไม่ถึงเวลา", BEFORE_START: "ก่อนเริ่มใช้แอป",
};

export interface TeamFilter { month: string; platform: "ALL" | PlatformCode; shopId: string | "ALL"; hostId?: string | null; query?: string }

/** ชีตยกเลิกรอบเอง — ไม่นับเป็นรอบที่ได้รับมอบหมาย (เหมือน lib/performance) */
const sheetCancelled = (s: Schedule) => s.status === "CANCELLED" && !s.action?.cancelKind && s.report?.status !== "CANCELLED";

export function outcomeOf(s: Schedule, nowAbs: number): SlotOutcome {
  if (s.status === "CANCELLED" || s.report?.status === "CANCELLED" || s.action?.cancelKind === "NO_SHOW") return "CANCELLED";
  const r = s.report?.status;
  if (r === "PARTIAL") return "PARTIAL";
  if (r === "DONE" || r === "RELIVE" || r === "HANDOVER") return "SUCCESS";
  if (absInterval(s)[1] > nowAbs) return "UPCOMING";
  return s.beforeStart ? "BEFORE_START" : "UNRECORDED";
}

/** ที่มาของรอบเทียบกับคนที่ไลฟ์จริง (s.hostId หลังรวมคนแทน) */
export type SlotSource = "OWN" | "BOOKED" | "COVER";
export const sourceOf = (s: Schedule): SlotSource =>
  ownerOf(s) === s.hostId ? "OWN" : s.action?.bookedBy === s.hostId ? "BOOKED" : "COVER";

export interface Counts {
  assigned: number; success: number; partial: number; cancelled: number; unrecorded: number; upcoming: number; beforeStart: number; booked: number; covered: number;
  /** ราย MC: รอบที่รับมาจากคนอื่น (จอง/แทน) ที่จบแล้วยังไม่บันทึก — MC คนนี้ต้องบันทึก */
  takenUnrecorded: number;
}
const zero = (): Counts => ({ assigned: 0, success: 0, partial: 0, cancelled: 0, unrecorded: 0, upcoming: 0, beforeStart: 0, booked: 0, covered: 0, takenUnrecorded: 0 });
/** รอบที่ยังไม่บันทึกที่ MC คนนี้ต้องบันทึก (ของตัวเอง + ที่รับมา) · ผลรวมทุก MC = ยังไม่บันทึกของทีม */
export const pendingOf = (c: Counts) => c.unrecorded + c.takenUnrecorded;
const KEY: Record<SlotOutcome, keyof Counts> = { SUCCESS: "success", PARTIAL: "partial", CANCELLED: "cancelled", UNRECORDED: "unrecorded", UPCOMING: "upcoming", BEFORE_START: "beforeStart" };
export const pctOf = (n: number, base: number): number | null => (base ? (n / base) * 100 : null);
/** อัตราสำเร็จ = สำเร็จ ÷ รอบที่ได้รับมอบหมาย × 100 */
export const successRate = (c: Counts) => pctOf(c.success, c.assigned);

export interface SlotRow { s: Schedule; outcome: SlotOutcome; owner: string; liveHost: string; source: SlotSource }

/** รอบที่ได้รับมอบหมายตามตัวกรอง (ไม่นับซ้ำ) · query/hostId = เจ้าของรอบหรือคนไลฟ์จริงตรงกัน */
export function teamSlots(all: Schedule[], f: TeamFilter, nowAbs: number, nameOf: (id: string) => string): SlotRow[] {
  const { from, to } = monthRange(f.month);
  const q = (f.query ?? "").trim().toLowerCase();
  const out: SlotRow[] = [];
  for (const s of all) {
    if (s.date < from || s.date > to || s.isDemo || sheetCancelled(s)) continue;
    if (f.platform !== "ALL" && s.platform !== f.platform) continue;
    if (f.shopId !== "ALL" && s.shopId !== f.shopId) continue;
    const owner = ownerOf(s);
    if (f.hostId && owner !== f.hostId && s.hostId !== f.hostId) continue;
    if (q && ![owner, s.hostId].some((id) => nameOf(id).toLowerCase().includes(q))) continue;
    out.push({ s, outcome: outcomeOf(s, nowAbs), owner, liveHost: s.hostId, source: sourceOf(s) });
  }
  return out.sort((a, b) => absInterval(a.s)[0] - absInterval(b.s)[0]);
}

/** ตัวเลขของทีม: 1 Slot = 1 สถานะ · จองเพิ่ม/ไลฟ์แทน = Slot ที่คนอื่นรับไปไลฟ์ (ไม่รวมที่ยกเลิก) */
export function teamCounts(rows: SlotRow[]): Counts {
  const c = zero();
  for (const r of rows) {
    const n = roundsOf(r.s);
    c.assigned += n; c[KEY[r.outcome]] += n;
    if (r.outcome !== "CANCELLED") { if (r.source === "BOOKED") c.booked += n; else if (r.source === "COVER") c.covered += n; }
  }
  return c;
}

/**
 * ตัวเลขราย MC — ฐาน = รอบที่ MC เป็นเจ้าของ (เหมือนหน้าผลงานของ MC)
 * รอบที่ส่งต่อ/มีคนจองต่อ = "ยกเลิก" ของเจ้าของรอบ (กติกาเดิม lib/performance isCancelEvent)
 * รอบที่รับมาจากคนอื่น = นับใน จองเพิ่ม / ไลฟ์แทน ของคนรับ ไม่นับในฐานของคนรับ (กันนับซ้ำ)
 */
export function mcCounts(rows: SlotRow[], hostId: string): Counts {
  const c = zero();
  for (const r of rows) {
    const n = roundsOf(r.s);
    if (r.owner === hostId) {
      c.assigned += n;
      c[KEY[r.liveHost !== hostId ? "CANCELLED" : r.outcome]] += n;
    } else if (r.liveHost === hostId && r.outcome !== "CANCELLED") {
      if (r.source === "BOOKED") c.booked += n; else c.covered += n;
      if (r.outcome === "UNRECORDED") c.takenUnrecorded += n;
    }
  }
  return c;
}

/** การ์ดตัวเลขที่กดดูรายการได้ */
export type CountKey = "assigned" | "success" | "cancelled" | "partial" | "unrecorded" | "booked" | "covered";

/**
 * รายการรอบที่การ์ดแต่ละใบนับอยู่ — กติกาเดียวกับ teamCounts (hostId ว่าง) / mcCounts (มี hostId) ทุกข้อ
 * ใช้แสดงรายการเมื่อกดการ์ด ไม่ได้ใช้คำนวณตัวเลข (เทสต์ยืนยันว่าผลรวมรอบ sumRounds ตรงกับการ์ด)
 */
export function rowsOf(rows: SlotRow[], key: CountKey, hostId?: string | null): SlotRow[] {
  if (!hostId) {
    switch (key) {
      case "assigned": return rows;
      case "success": return rows.filter((r) => r.outcome === "SUCCESS");
      case "cancelled": return rows.filter((r) => r.outcome === "CANCELLED");
      case "partial": return rows.filter((r) => r.outcome === "PARTIAL");
      case "unrecorded": return rows.filter((r) => r.outcome === "UNRECORDED");
      case "booked": return rows.filter((r) => r.outcome !== "CANCELLED" && r.source === "BOOKED");
      case "covered": return rows.filter((r) => r.outcome !== "CANCELLED" && r.source === "COVER");
    }
  }
  const own = (r: SlotRow) => r.owner === hostId;
  const kept = (r: SlotRow) => own(r) && r.liveHost === hostId;
  const taken = (r: SlotRow) => !own(r) && r.liveHost === hostId && r.outcome !== "CANCELLED";
  switch (key) {
    case "assigned": return rows.filter(own);
    case "success": return rows.filter((r) => kept(r) && r.outcome === "SUCCESS");
    case "cancelled": return rows.filter((r) => own(r) && (r.liveHost !== hostId || r.outcome === "CANCELLED"));
    case "partial": return rows.filter((r) => kept(r) && r.outcome === "PARTIAL");
    case "unrecorded": return rows.filter((r) => (kept(r) || taken(r)) && r.outcome === "UNRECORDED");
    case "booked": return rows.filter((r) => taken(r) && r.source === "BOOKED");
    case "covered": return rows.filter((r) => taken(r) && r.source !== "BOOKED");
  }
}

export interface RankRow { hostId: string; c: Counts; rate: number | null }
/** อันดับ MC: อัตราสำเร็จมากสุด → รอบมากสุด → ยังไม่บันทึกน้อยสุด · MC ที่ไม่มีรอบเลยไม่แสดง */
export function ranking(rows: SlotRow[]): RankRow[] {
  const ids = new Set<string>();
  for (const r of rows) { ids.add(r.owner); ids.add(r.liveHost); }
  return [...ids].map((hostId) => { const c = mcCounts(rows, hostId); return { hostId, c, rate: successRate(c) }; })
    .filter((x) => x.c.assigned || x.c.booked || x.c.covered)
    .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.c.assigned - a.c.assigned || pendingOf(a.c) - pendingOf(b.c) || a.hostId.localeCompare(b.hostId));
}

/** สัปดาห์ของเดือน (จันทร์–อาทิตย์ ตัดที่ขอบเดือน) */
export function monthWeeks(month: string): { from: string; to: string }[] {
  const first = `${month}-01`, last = `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
  const out: { from: string; to: string }[] = [];
  let d = first;
  while (d <= last) {
    const wd = (dayIndex(d) + 3) % 7; // 0 = จันทร์ (dayIndex 0 = 1970-01-01 วันพฤหัส)
    const end = addDays(d, 6 - wd);
    out.push({ from: d, to: end < last ? end : last });
    d = addDays(end, 1);
  }
  return out;
}

export function weeklyCounts(rows: SlotRow[], month: string) {
  return monthWeeks(month).map((w) => ({ ...w, c: teamCounts(rows.filter((r) => r.s.date >= w.from && r.s.date <= w.to)) }));
}

/** รายการรอตรวจสอบ: จบเวลาแล้วแต่ยังไม่บันทึก · เก่าสุดก่อน */
export const pendingReview = (rows: SlotRow[]) => rows.filter((r) => r.outcome === "UNRECORDED");

/** เหตุผลที่ยกเลิก (จากการกดยกเลิกในแอป หรือบันทึกผลว่ายกเลิก) */
export const cancelReason = (s: Schedule) => (s.report?.status === "CANCELLED" ? s.report.note : s.action?.note ?? "").trim();

/* ---------- CSV (UTF-8 BOM) — ไม่มียอดขาย/ค่าคอม ---------- */
const cell = (v: string | number | null | undefined) => { const t = v == null ? "" : String(v); return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
const pctTxt = (x: number | null) => (x == null ? "" : x.toFixed(1) + "%");
export const countsHead = ["รอบที่ได้รับมอบหมาย", "สำเร็จ", "ยกเลิก", "ไม่ครบเวลา", "ยังไม่บันทึก", "ยังไม่ถึงเวลา", "จองเพิ่ม", "ไลฟ์แทน", "อัตราสำเร็จ"];
export const countsCells = (c: Counts) => [c.assigned, c.success, c.cancelled, c.partial, pendingOf(c), c.upcoming, c.booked, c.covered, pctTxt(successRate(c))];
export function toCsv(lines: (string | number | null | undefined)[][]) {
  return "﻿" + lines.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
