// หน้าผลงานของฉัน (Performance) — ตรรกะล้วน ใช้ได้ทั้งหน้าเว็บ ไฟล์ดาวน์โหลด และเทสต์
// ใช้ข้อมูลจริงที่มีอยู่แล้วเท่านั้น: ตาราง (หลังรวมบันทึกผล + การยกเลิก/คนแทน/จอง) · ยอดขาย + ค่าคอมที่ฐานข้อมูลคำนวณไว้ในบันทึกผล
// ไม่มีสูตรค่าคอมใหม่ · ในเวลา/นอกเวลา: ใช้ค่าที่คำนวณค่าคอมไว้ในบันทึกผล ถ้าไม่มีใช้ตารางเวลาทำงานของ MC (lib/commission)
//
// "รอบจองที่คอนเฟิร์มแล้ว" (ฐานคำนวณ %) — อนุมัติ 2026-12-08:
//   รอบในตารางที่แอดมินเผยแพร่ซึ่ง MC เป็นเจ้าของ (ไม่รวมรอบที่ชีตยกเลิกเอง) · รอบที่ได้จากจองเพิ่ม/รับแทนไม่นับในฐาน (กันนับซ้ำ)
//   ภายหลังเมื่อแอดมินลงตารางจองในแอป ให้เปลี่ยนที่ confirmedBase() ที่เดียว
import type { PlatformCode, Schedule } from "./types.ts";
import { absInterval, addDays, addMonths, dayIndex, daysInMonth, roundsOf, sumRounds } from "./time.ts";
import { countedMinutes, ownerOf, slotMinutes } from "./live-report.ts";
import { inWorkHoursFor, type McType, type WorkSchedule } from "./commission.ts";

export type PlatformFilter = "ALL" | PlatformCode;
export type WorkTimeFilter = "ALL" | "IN" | "OUT";

/** ช่วงวันที่ (รวมทั้งสองวัน) รูปแบบ YYYY-MM-DD */
export interface DateRange { from: string; to: string }
/** ช่วงที่ใช้เทียบ: ทั้งเดือน → เดือนก่อน · ช่วงอื่น → ช่วงยาวเท่ากันก่อนหน้า */
export interface PrevRange extends DateRange { kind: "month" | "period" }

export const monthRange = (month: string): DateRange => ({ from: `${month}-01`, to: `${month}-${String(daysInMonth(month)).padStart(2, "0")}` });
/** ช่วงนี้เป็นเดือนเต็ม (วันที่ 1 ถึงวันสุดท้ายของเดือนเดียวกัน) หรือไม่ */
export const fullMonthOf = (r: DateRange): string | null => {
  const m = r.from.slice(0, 7);
  return r.from === `${m}-01` && r.to === monthRange(m).to ? m : null;
};
export const rangeDays = (r: DateRange) => dayIndex(r.to) - dayIndex(r.from) + 1;
export function prevRangeOf(r: DateRange): PrevRange {
  const m = fullMonthOf(r);
  if (m) return { ...monthRange(addMonths(m, -1)), kind: "month" };
  const n = rangeDays(r);
  return { from: addDays(r.from, -n), to: addDays(r.from, -1), kind: "period" };
}

export interface Session {
  s: Schedule;
  inHours: boolean;
  /** นาทีที่ไลฟ์จริง (บันทึกผลแล้ว) หรือความยาว slot (ยังไม่บันทึก) */
  minutes: number;
  sales: number | null;
  commission: number | null;
  /** ที่มาของรอบ: ของตัวเอง · จองเพิ่ม (Slot ว่าง) · ไลฟ์แทน */
  source: "OWN" | "BOOKED" | "COVER";
}

export interface Totals { count: number; minutes: number; sales: number; salesN: number; commission: number; commissionN: number }
export interface StatCount { n: number; pct: number | null }

export interface Performance {
  range: DateRange;
  /** ช่วงที่ใช้เทียบยอดขาย/ค่าคอม */
  prevRange: PrevRange;
  /** รอบที่ไลฟ์แล้ว (จบแล้วหรือบันทึกผลแล้ว) ตามตัวกรอง */
  sessions: Session[];
  /** รอบที่ยังไม่ถึงเวลา (อยู่ในตารางของฉัน) */
  upcoming: number;
  totals: Totals;
  prev: Pick<Totals, "sales" | "commission" | "salesN" | "commissionN">;
  salesDelta: number | null;
  commissionDelta: number | null;
  base: number;
  cancelled: StatCount & { noShow: number };
  /** รอบที่นับเป็น "ยกเลิก" (ชุดเดียวกับ cancelled.n) — ใช้แสดงรายการเมื่อกดการ์ด */
  cancelledSlots: Schedule[];
  partial: StatCount;
  booked: StatCount;
  covered: StatCount;
  unrecorded: number;
  inHours: Totals;
  outHours: Totals;
  byPlatform: Record<PlatformCode, Totals & { share: number | null }>;
}

const inRange = (s: Schedule, r: DateRange) => s.date >= r.from && s.date <= r.to;
const passPlatform = (s: Schedule, p: PlatformFilter) => p === "ALL" || s.platform === p;
const passWorkTime = (inHours: boolean, w: WorkTimeFilter) => w === "ALL" || (w === "IN") === inHours;

/** ในเวลางานหรือไม่ — ตามวัน-เวลาทำงานของ MC คนนั้นเท่านั้น (ไม่ใช้ค่าที่บันทึกไว้ในค่าคอม)
 *  วันที่ไม่ใช่วันทำงาน และวันหยุดพิเศษ (sched.off) = นอกเวลาทั้งวัน · MC นอก = นอกเวลาเสมอ
 *  กติกาเดียวกับเซิร์ฟเวอร์ (_gl_in_work_hours · supabase/029) — ค่าคอมเก่าที่ไม่ตรงให้กด "คำนวณค่าคอมใหม่" */
export const inHoursOf = (s: Schedule, sched: WorkSchedule, type: McType = "INTERNAL") =>
  inWorkHoursFor(type, s.date, s.startTime, sched);

/** ชีตยกเลิกรอบเอง (ไม่ใช่ MC ยกเลิกผ่านแอป / บันทึกผลว่ายกเลิก) — ไม่นับเป็นรอบจอง */
const sheetCancelled = (s: Schedule) => s.status === "CANCELLED" && !s.action?.cancelKind && s.report?.status !== "CANCELLED";

/** ฐานคำนวณ %: รอบที่ฉันเป็นเจ้าของในตารางที่เผยแพร่ของช่วงวันที่นั้น */
export const confirmedBase = (all: Schedule[], meId: string, range: DateRange) =>
  all.filter((s) => inRange(s, range) && ownerOf(s) === meId && !s.isDemo && !sheetCancelled(s));

/** รอบของฉันที่ถูกยกเลิก/ส่งต่อ/ไม่ขึ้นไลฟ์ (นับเป็นการยกเลิกของเจ้าของรอบ) */
const isCancelEvent = (s: Schedule, meId: string) =>
  !!s.action?.cancelKind || s.report?.status === "CANCELLED" || s.report?.status === "HANDOVER" || s.hostId !== meId;

const emptyTotals = (): Totals => ({ count: 0, minutes: 0, sales: 0, salesN: 0, commission: 0, commissionN: 0 });
function add(t: Totals, x: Session) {
  const n = roundsOf(x.s);
  t.count += n; t.minutes += x.minutes;
  if (x.sales != null) { t.sales += x.sales; t.salesN += n; }
  if (x.commission != null) { t.commission += x.commission; t.commissionN += n; }
}
const pctOf = (n: number, base: number): number | null => (base ? (n / base) * 100 : null);
export const deltaPct = (cur: number, prev: number): number | null => (prev ? ((cur - prev) / prev) * 100 : null);

/** รอบที่ฉันไลฟ์ (ของตัวเอง + จองเพิ่ม + รับแทน) ในช่วงวันที่นั้น ไม่รวมที่ยกเลิก · แยกจบแล้ว/ยังไม่ถึง */
function liveSessions(all: Schedule[], meId: string, range: DateRange, sched: WorkSchedule, nowAbs: number, type: McType) {
  const done: Session[] = [], upcoming: Schedule[] = [];
  for (const s of all) {
    if (!inRange(s, range) || s.hostId !== meId || s.status === "CANCELLED" || s.isDemo) continue;
    const ended = absInterval(s)[1] <= nowAbs;
    if (!ended && !s.report) { upcoming.push(s); continue; }
    const owner = ownerOf(s);
    done.push({
      s, inHours: inHoursOf(s, sched, type),
      minutes: (s.report && countedMinutes(s, s.report)) ?? slotMinutes(s),
      sales: s.report?.sales ?? null,
      commission: s.report?.commission ?? null,
      source: owner === meId ? "OWN" : s.action?.bookedBy === meId ? "BOOKED" : "COVER",
    });
  }
  return { done, upcoming };
}

/** range = ช่วงวันที่ที่เลือก (หรือส่ง month = ทั้งเดือน) */
export function performance(all: Schedule[], o: { meId: string; range?: DateRange; month?: string; sched: WorkSchedule; type?: McType; nowAbs: number; platform: PlatformFilter; workTime: WorkTimeFilter }): Performance {
  const { meId, sched, nowAbs, platform, workTime } = o;
  const type = o.type ?? "INTERNAL";
  const range = o.range ?? monthRange(o.month!);
  const pass = (s: Schedule, inHours: boolean) => passPlatform(s, platform) && passWorkTime(inHours, workTime);

  const { done, upcoming } = liveSessions(all, meId, range, sched, nowAbs, type);
  const sessions = done.filter((x) => pass(x.s, x.inHours)).sort((a, b) => absInterval(b.s)[0] - absInterval(a.s)[0]);
  const totals = emptyTotals(), inHours = emptyTotals(), outHours = emptyTotals();
  const byPlatform = { SHOPEE: { ...emptyTotals(), share: null as number | null }, TIKTOK: { ...emptyTotals(), share: null as number | null } };
  for (const x of sessions) { add(totals, x); add(x.inHours ? inHours : outHours, x); add(byPlatform[x.s.platform], x); }
  for (const p of ["SHOPEE", "TIKTOK"] as const) byPlatform[p].share = totals.sales ? (byPlatform[p].sales / totals.sales) * 100 : null;

  // ช่วงก่อนหน้า (ตัวกรองเดียวกัน) — เทียบยอดขายและค่าคอม
  const prevRange = prevRangeOf(range);
  const prev = emptyTotals();
  for (const x of liveSessions(all, meId, prevRange, sched, nowAbs, type).done) if (pass(x.s, x.inHours)) add(prev, x);

  // จำนวนรอบทุกช่องนับด้วย roundsOf (lib/time): 1–3 ชม. = 1 · 4 ชม. = 2
  const baseList = confirmedBase(all, meId, range).filter((s) => pass(s, inHoursOf(s, sched, type)));
  const base = sumRounds(baseList);
  const cancelledList = baseList.filter((s) => isCancelEvent(s, meId));
  const cancelled = sumRounds(cancelledList);
  const roundsWhere = (f: (x: Session) => boolean) => sumRounds(sessions.filter(f).map((x) => x.s));
  const noShow = sumRounds(cancelledList.filter((s) => s.action?.cancelKind === "NO_SHOW"));
  const partial = roundsWhere((x) => x.s.report?.status === "PARTIAL");
  const booked = roundsWhere((x) => x.source === "BOOKED");
  const covered = roundsWhere((x) => x.source === "COVER");

  return {
    range, prevRange, sessions,
    upcoming: sumRounds(upcoming.filter((s) => pass(s, inHoursOf(s, sched, type)))),
    totals,
    prev: { sales: prev.sales, salesN: prev.salesN, commission: prev.commission, commissionN: prev.commissionN },
    salesDelta: prev.salesN && totals.salesN ? deltaPct(totals.sales, prev.sales) : null,
    commissionDelta: prev.commissionN && totals.commissionN ? deltaPct(totals.commission, prev.commission) : null,
    base,
    cancelled: { n: cancelled, pct: pctOf(cancelled, base), noShow },
    cancelledSlots: cancelledList,
    partial: { n: partial, pct: pctOf(partial, base) },
    booked: { n: booked, pct: pctOf(booked, base) },
    covered: { n: covered, pct: pctOf(covered, base) },
    unrecorded: roundsWhere((x) => !x.s.report),
    inHours, outHours, byPlatform,
  };
}

/* ---------- CSV (UTF-8 BOM · เปิดใน Excel ภาษาไทยถูกต้อง) ---------- */
const csvCell = (v: string | number | null | undefined) => {
  const t = v == null ? "" : String(v);
  return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
export function performanceCsv(p: Performance, meta: { name: string; rangeLabel: string; platformLabel: string; workTimeLabel: string; shopName(s: Schedule): string }): string {
  const pctTxt = (x: number | null) => (x == null ? "" : x.toFixed(1) + "%");
  const lines: (string | number | null)[][] = [
    ["ผลงานของฉัน", meta.name], ["ช่วงวันที่", meta.rangeLabel, `${p.range.from} ถึง ${p.range.to}`], ["แพลตฟอร์ม", meta.platformLabel], ["ช่วงเวลางาน", meta.workTimeLabel], [],
    ["ยอดขายรวม", p.totals.sales], ["ค่าคอมมิชชันรวม", Math.round(p.totals.commission * 100) / 100],
    ["รอบไลฟ์", p.totals.count], ["เวลาไลฟ์รวม (นาที)", p.totals.minutes],
    ["รอบจองที่คอนเฟิร์ม (ฐาน %)", p.base],
    ["ยกเลิกไลฟ์", p.cancelled.n, pctTxt(p.cancelled.pct)], ["ไลฟ์ไม่ครบเวลา", p.partial.n, pctTxt(p.partial.pct)],
    ["จองไลฟ์เพิ่ม", p.booked.n, pctTxt(p.booked.pct)], ["ไลฟ์แทน", p.covered.n, pctTxt(p.covered.pct)], [],
    ["วันที่", "เริ่ม", "สิ้นสุด", "นาที", "แพลตฟอร์ม", "ร้าน", "ช่วงเวลางาน", "ที่มา", "สถานะบันทึก", "ยอดขาย", "ค่าคอม"],
    ...p.sessions.map((x) => [
      x.s.date, x.s.startTime, x.s.endTime, x.minutes, x.s.platform === "SHOPEE" ? "Shopee" : "TikTok", meta.shopName(x.s),
      x.inHours ? "ในเวลางาน" : "นอกเวลางาน", x.source === "OWN" ? "ของตัวเอง" : x.source === "BOOKED" ? "จองเพิ่ม" : "ไลฟ์แทน",
      x.s.report ? x.s.report.status : "ยังไม่บันทึก", x.sales, x.commission,
    ]),
  ];
  return "﻿" + lines.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
