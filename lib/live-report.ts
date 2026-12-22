// บันทึกผลรอบไลฟ์ (เก็บที่ Supabase) — ส่วนที่เป็นตรรกะล้วน ใช้ได้ทั้งหน้าเว็บและเทสต์
// 1 รอบไลฟ์ (Schedule ID) = 1 บันทึก · MC เจ้าของรอบ / คนที่รับไลฟ์แทน / แอดมิน แก้ได้
import type { Member, PlatformCode, Schedule } from "./types.ts";
import { absInterval, dayIndex, toMinutes } from "./time.ts";
import { coverOf } from "./slot-actions.ts";

export type ReportStatus = "DONE" | "PARTIAL" | "RELIVE" | "CANCELLED" | "HANDOVER";

export const REPORT_LABEL: Record<ReportStatus, string> = {
  DONE: "ไลฟ์ครบเวลา",
  PARTIAL: "ไลฟ์ไม่ครบเวลา",
  RELIVE: "รีไลฟ์",
  CANCELLED: "ยกเลิก",
  HANDOVER: "ส่งต่อให้คนอื่น",
};

export interface LiveReport {
  scheduleId: string;
  /** สำเนาข้อมูลรอบ ณ ตอนบันทึก (ใช้ทำรายงานได้แม้ชีตเปลี่ยนภายหลัง) */
  platform: PlatformCode;
  shopId: string;
  shopName: string;
  date: string;
  startTime: string;
  endTime: string;
  /** MC เจ้าของรอบตามชีต */
  hostId: string;
  hostName: string;
  status: ReportStatus;
  /** คนที่ไลฟ์จริง (ส่งต่อ = คนที่รับไลฟ์แทน) */
  liveHostId: string;
  liveHostName: string;
  actualStart: string | null;
  actualEnd: string | null;
  sales: number | null;
  /** รีไลฟ์: นาที + ยอดขายของรอบที่ 1 และ 2 (sales = ยอดรวม 2 รอบ) */
  reliveMin1?: number | null;
  reliveMin2?: number | null;
  reliveSales1?: number | null;
  reliveSales2?: number | null;
  /** ค่าคอมของคนที่ไลฟ์ (เห็นเฉพาะเจ้าตัว + แอดมิน · supabase/014) */
  commission?: number | null;
  commissionRate?: number | null;
  commissionInHours?: boolean | null;
  /** % ค่าคอมพิเศษที่นับในรอบนี้ · ประเภท MC ตอนคำนวณ (supabase/015) */
  commissionBonus?: number | null;
  commissionMcType?: "INTERNAL" | "FREELANCE" | null;
  /** MC ขอค่าคอมพิเศษ (ลงชื่อแทน slot ที่ยกเลิก) · สถานะการอนุมัติ */
  bonusClaim?: boolean;
  bonusStatus?: "PENDING" | "APPROVED" | "REJECTED" | null;
  note: string;
  recordedBy: string;
  recordedByName: string;
  /** แอดมินบันทึกแทนคนที่ไลฟ์ (supabase/033) */
  recordedByAdmin?: boolean;
  updatedAt: string;
}

/** ข้อมูลที่กรอกในฟอร์ม */
export interface ReportInput {
  status: ReportStatus;
  liveHostId: string;
  actualStart: string;
  actualEnd: string;
  sales: string;
  note: string;
  /** รีไลฟ์ */
  reliveMin1: string;
  reliveMin2: string;
  sales1: string;
  sales2: string;
  /** ขอค่าคอมพิเศษ: ลงชื่อแทน slot ที่ถูกยกเลิก */
  bonusClaim?: boolean;
}

/** กติกาเวลาที่แอดมินกำหนด (gl_settings) */
export interface ReportRules {
  /** เวลาขั้นต่ำ (นาที) ต่อทุก 2 ชม. ของ slot */
  minPer2h: number;
  /** ขึ้นไลฟ์ก่อนเวลาได้ไม่เกิน (นาที) */
  graceStart: number;
  /** ลงไลฟ์ช้ากว่าเวลาได้ไม่เกิน (นาที) */
  graceEnd: number;
}
export const DEFAULT_RULES: ReportRules = { minPer2h: 110, graceStart: 10, graceEnd: 10 };

export const isLived = (st: ReportStatus) => st === "DONE" || st === "PARTIAL" || st === "RELIVE";

/** ความยาว slot ตามตาราง (นาที) */
export const slotMinutes = (s: Pick<Schedule, "date" | "startTime" | "endTime">) => { const [a, b] = absInterval(s); return b - a; };

/** เวลาขั้นต่ำของ slot: minPer2h ต่อทุก 2 ชม. (slot 2 ชม. → 1:50 · 4 ชม. → 3:40) */
export const requiredMinutes = (slotMin: number, rules: ReportRules = DEFAULT_RULES) => Math.ceil((slotMin * rules.minPer2h) / 120);

/** แปลง HH:MM เป็นนาทีสัมบูรณ์ที่ใกล้ ref ที่สุด (รองรับรอบข้ามเที่ยงคืน) */
function nearAbs(hhmm: string, ref: number) {
  const base = Math.floor(ref / 1440) * 1440 + toMinutes(hhmm);
  return [base - 1440, base, base + 1440].reduce((best, c) => (Math.abs(c - ref) < Math.abs(best - ref) ? c : best));
}

/** ช่วงไลฟ์จริงของรอบที่ไม่ครบเวลา เทียบกับ slot (นาทีสัมบูรณ์) */
export function actualRange(s: Pick<Schedule, "date" | "startTime" | "endTime">, actualStart: string, actualEnd: string): [number, number] {
  const [a, b] = absInterval(s);
  const st = nearAbs(actualStart, a);
  let en = nearAbs(actualEnd, b);
  if (en <= st) en += 1440;
  return [st, en];
}

/** นาทีที่นับเป็นเวลาไลฟ์ของบันทึก: ครบเวลา = ความยาว slot · ไม่ครบ = เวลาจริง · รีไลฟ์ = รอบ 1 + รอบ 2 */
export function countedMinutes(s: Pick<Schedule, "date" | "startTime" | "endTime">, r: Pick<LiveReport, "status" | "actualStart" | "actualEnd" | "reliveMin1" | "reliveMin2">): number | null {
  if (r.status === "DONE") return slotMinutes(s);
  if (r.status === "PARTIAL") return r.actualStart && r.actualEnd ? actualRange(s, r.actualStart, r.actualEnd).reduce((x, y) => y - x) : null;
  if (r.status === "RELIVE") return (r.reliveMin1 ?? 0) + (r.reliveMin2 ?? 0) || null;
  return null;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** ตรวจฟอร์มก่อนส่ง — คืนข้อความผิดพลาดต่อช่อง (ว่าง = ผ่าน) */
export function validateReport(s: Pick<Schedule, "hostId" | "date" | "startTime" | "endTime">, v: ReportInput, nowAbs: number, rules: ReportRules = DEFAULT_RULES): Partial<Record<keyof ReportInput, string>> {
  const e: Partial<Record<keyof ReportInput, string>> = {};
  const [start, end] = absInterval(s);
  const lived = isLived(v.status);
  const slot = end - start, need = requiredMinutes(slot, rules);
  if (lived && nowAbs < start) e.status = "ยังไม่ถึงเวลาไลฟ์ — บันทึกยอดได้หลังเริ่มรอบ";
  const money = (x: string) => (x.trim() === "" ? "กรุณากรอกยอดขาย (ไม่มียอดให้ใส่ 0)" : !/^\d+(\.\d{1,2})?$/.test(x.replace(/,/g, "").trim()) ? "กรอกเป็นตัวเลข เช่น 12500 หรือ 12500.50" : null);
  if (v.status === "DONE" || v.status === "PARTIAL") { const m = money(v.sales); if (m) e.sales = m; }
  if (v.status === "PARTIAL") {
    if (!HHMM.test(v.actualStart)) e.actualStart = "ระบุเวลาเริ่มจริง";
    if (!HHMM.test(v.actualEnd)) e.actualEnd = "ระบุเวลาจบจริง";
    if (!e.actualStart && !e.actualEnd && v.actualStart === v.actualEnd) e.actualEnd = "เวลาจบต้องไม่เท่ากับเวลาเริ่ม";
    if (!e.actualStart && !e.actualEnd) {
      const [a, b] = actualRange(s, v.actualStart, v.actualEnd);
      if (a < start - rules.graceStart) e.actualStart = `ขึ้นไลฟ์ก่อนเวลาได้ไม่เกิน ${rules.graceStart} นาที (เร็วสุด ${hhmm(start - rules.graceStart)})`;
      else if (a > end) e.actualStart = "เวลาเริ่มต้องอยู่ในช่วงเวลาของรอบ";
      if (b > end + rules.graceEnd) e.actualEnd = `ลงไลฟ์ช้ากว่าเวลาได้ไม่เกิน ${rules.graceEnd} นาที (ช้าสุด ${hhmm(end + rules.graceEnd)})`;
      else if (b <= a) e.actualEnd = "เวลาจบต้องหลังเวลาเริ่ม";
      if (!e.actualStart && !e.actualEnd && b - a >= need) e.status = `ไลฟ์ ${fmtMin(b - a)} ถึงเวลาขั้นต่ำ ${fmtMin(need)} แล้ว — เลือก “ไลฟ์ครบเวลา”`;
    }
  }
  if (v.status === "RELIVE") {
    const n1 = Number(v.reliveMin1), n2 = Number(v.reliveMin2);
    const okMin = (x: string) => /^\d{1,4}$/.test(x.trim()) && Number(x) > 0;
    if (!okMin(v.reliveMin1)) e.reliveMin1 = "ระบุนาทีของรอบแรก";
    if (!okMin(v.reliveMin2)) e.reliveMin2 = "ระบุนาทีของรอบที่ 2";
    if (!e.reliveMin1 && !e.reliveMin2 && n1 + n2 > slot + rules.graceStart + rules.graceEnd) e.reliveMin2 = `รวม 2 รอบเกินเวลาของ slot (สูงสุด ${slot + rules.graceStart + rules.graceEnd} นาที)`;
    const m1 = money(v.sales1), m2 = money(v.sales2);
    if (m1) e.sales1 = m1;
    if (m2) e.sales2 = m2;
    if (!e.reliveMin1 && !e.reliveMin2 && n1 + n2 < need && !v.note.trim()) e.note = `รวม 2 รอบ ${fmtMin(n1 + n2)} ไม่ถึงขั้นต่ำ ${fmtMin(need)} — กรุณาระบุเหตุผล`;
  }
  if (v.status === "HANDOVER") {
    if (!v.liveHostId) e.liveHostId = "เลือกคนที่รับไลฟ์แทน";
    else if (v.liveHostId === s.hostId) e.liveHostId = "เลือกคนอื่นที่ไม่ใช่เจ้าของรอบ";
  }
  if ((v.status === "CANCELLED" || v.status === "PARTIAL") && !v.note.trim()) e.note = "กรุณาระบุเหตุผล";
  if (v.note.length > 500) e.note = "ไม่เกิน 500 ตัวอักษร";
  return e;
}

export const parseSales = (s: string) => (s.trim() === "" ? null : Number(s.replace(/,/g, "").trim()));

const hhmm = (abs: number) => { const m = ((abs % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
/** นาที → "1 ชม. 50 นาที" */
export const fmtMin = (min: number) => { const h = Math.floor(min / 60), m = min % 60; return h && m ? `${h} ชม. ${m} นาที` : h ? `${h} ชม.` : `${m} นาที`; };

/** สิทธิ์บันทึก: แอดมิน · MC เจ้าของรอบ · คนที่รับไลฟ์แทน (กดรับคำขอ/จอง Slot ว่าง หรือตามบันทึกล่าสุด) — ไม่จำกัดวันย้อนหลัง · ฐานข้อมูลตรวจซ้ำ */
export function canRecord(me: Pick<Member, "id" | "role">, ownerHostId: string, report?: Pick<LiveReport, "liveHostId"> | null, coverId?: string | null) {
  return me.role === "ADMIN" || me.id === ownerHostId || (!!report && me.id === report.liveHostId) || (!!coverId && me.id === coverId);
}

/** คนที่ไลฟ์รอบนี้จริง: คนที่รับไลฟ์แทน/จอง Slot (ตามการกระทำล่าสุด) → ตามบันทึก → เจ้าของรอบ */
export const liveHostOf = (s: Pick<Schedule, "action" | "report" | "hostId" | "origHostId">) =>
  coverOf(s.action)?.id ?? s.report?.liveHostId ?? ownerOf(s);

/**
 * จบไลฟ์แล้วตามบันทึก: กด "จบไลฟ์" / บันทึกผลว่าไลฟ์แล้ว (ครบ · ไม่ครบ · รีไลฟ์) → ไม่ถือว่า "กำลังไลฟ์" แม้ยังไม่ถึงเวลาจบตามตาราง
 * ยกเลิก/ส่งต่อ ใช้กติกาเดิมของแต่ละหน้า
 */
export const endedByReport = (s: Pick<Schedule, "report">) => !!s.report && isLived(s.report.status);

/** กำลังไลฟ์: อยู่ในช่วงเวลาของรอบ ไม่ถูกยกเลิก และยังไม่ได้จบไลฟ์/บันทึกผล */
export function isLiveNow(s: Pick<Schedule, "date" | "startTime" | "endTime" | "status" | "report">, nowAbs: number) {
  if (s.status === "CANCELLED" || s.report?.status === "CANCELLED" || endedByReport(s)) return false;
  const [a, b] = absInterval(s);
  return a <= nowAbs && nowAbs < b;
}

/** จบแล้ว (ตามเวลา หรือจบก่อนเวลาตามบันทึก) */
export const isFinished = (s: Pick<Schedule, "date" | "startTime" | "endTime" | "report">, nowAbs: number) => {
  const [a, b] = absInterval(s);
  return b <= nowAbs || (a <= nowAbs && endedByReport(s));
};

/** ฟอร์ม "จบไลฟ์ก่อนเวลา": เวลาจริง = เริ่มตามตาราง → ตอนนี้ · ถึงเวลาขั้นต่ำแล้ว = ครบเวลา · ไม่ถึง = ไม่ครบเวลา */
export function endNowInput(s: Schedule, nowAbs: number, rules: ReportRules = DEFAULT_RULES): ReportInput {
  const [a] = absInterval(s);
  const done = nowAbs - a >= requiredMinutes(slotMinutes(s), rules);
  return { ...initialInput(s, nowAbs), status: done ? "DONE" : "PARTIAL", actualStart: s.startTime, actualEnd: hhmm(nowAbs) };
}

/** รอบที่จบแล้วแต่ยังไม่มีบันทึก (ไม่นับรอบก่อน MC เริ่มใช้แอป) */
export const needsReport = (s: Schedule, nowAbs: number) => !s.report && !s.beforeStart && s.status !== "CANCELLED" && absInterval(s)[1] <= nowAbs;

/** เวลาเริ่มใช้แอปของ MC (ISO) → นาทีสัมบูรณ์ตามเวลาไทย เทียบกับ absInterval ได้ */
export function startAbs(iso: string): number {
  const ms = Date.parse(iso) + 7 * 3600_000;
  const day = new Date(ms).toISOString().slice(0, 10);
  return dayIndex(day) * 1440 + Math.floor((ms % 86_400_000) / 60_000);
}

/**
 * ทำเครื่องหมายรอบที่ไม่ต้องบันทึกผล: จบก่อน MC เจ้าของรอบเริ่มใช้แอป หรือ MC ยังไม่เคยเข้าใช้
 * starts = null (ยังโหลดไม่เสร็จ/โหลดไม่ได้) → ยังไม่เตือนรอบไหนเลย ดีกว่าเตือนผิด
 */
export function markBeforeStart(schedules: Schedule[], starts: Map<string, number> | null): Schedule[] {
  return schedules.map((s) => {
    if (s.report) return s;
    const st = starts?.get(s.origHostId ?? s.hostId);
    const before = st === undefined || absInterval(s)[1] < st;
    return before ? { ...s, beforeStart: true } : s;
  });
}

/**
 * รวมบันทึกเข้ากับตารางจากชีต:
 * - ยกเลิก → สถานะ CANCELLED (ไม่นับชั่วโมง)
 * - ส่งต่อ/มีคนไลฟ์แทน → ย้ายรอบไปอยู่กับคนที่ไลฟ์จริง (ตรวจเวลาซ้อนตามคนจริง) โดยเก็บ origHostId ไว้
 */
export function applyReports(schedules: Schedule[], reports: Map<string, LiveReport>): Schedule[] {
  if (!reports.size) return schedules;
  return schedules.map((s) => {
    const r = reports.get(s.id);
    if (!r) return s;
    const moved = r.liveHostId && r.liveHostId !== s.hostId;
    return {
      ...s,
      report: r,
      ...(r.status === "CANCELLED" ? { status: "CANCELLED" as const } : {}),
      ...(moved ? { hostId: r.liveHostId, hostName: r.liveHostName, origHostId: s.hostId, origHostName: s.hostName } : {}),
    };
  });
}

/** เจ้าของรอบตามชีต (ก่อนส่งต่อ) */
export const ownerOf = (s: Pick<Schedule, "hostId" | "origHostId">) => s.origHostId ?? s.hostId;

/* ---------- แปลงแถวจากฐานข้อมูล (snake_case) ---------- */
export interface ReportRow {
  schedule_id: string; platform: PlatformCode; shop_id: string; shop_name: string; date: string; start_time: string; end_time: string;
  host_id: string; host_name: string; status: ReportStatus; live_host_id: string; live_host_name: string;
  actual_start: string | null; actual_end: string | null; sales: number | string | null; note: string | null;
  recorded_by: string; recorded_by_name: string; updated_at: string;
  recorded_by_admin?: boolean | null;
  relive_min1?: number | null; relive_min2?: number | null; relive_sales1?: number | string | null; relive_sales2?: number | string | null;
  commission?: number | string | null; commission_rate?: number | string | null; commission_in_hours?: boolean | null;
  commission_bonus?: number | string | null; commission_mc_type?: "INTERNAL" | "FREELANCE" | null;
  bonus_claim?: boolean | null; bonus_status?: "PENDING" | "APPROVED" | "REJECTED" | null;
}

export function fromRow(r: ReportRow): LiveReport {
  return {
    scheduleId: r.schedule_id, platform: r.platform, shopId: r.shop_id, shopName: r.shop_name, date: r.date,
    startTime: r.start_time, endTime: r.end_time, hostId: r.host_id, hostName: r.host_name, status: r.status,
    liveHostId: r.live_host_id, liveHostName: r.live_host_name, actualStart: r.actual_start, actualEnd: r.actual_end,
    sales: r.sales == null ? null : Number(r.sales),
    reliveMin1: r.relive_min1 ?? null, reliveMin2: r.relive_min2 ?? null,
    reliveSales1: r.relive_sales1 == null ? null : Number(r.relive_sales1), reliveSales2: r.relive_sales2 == null ? null : Number(r.relive_sales2),
    commission: r.commission == null ? null : Number(r.commission), commissionRate: r.commission_rate == null ? null : Number(r.commission_rate),
    commissionInHours: r.commission_in_hours ?? null,
    commissionBonus: r.commission_bonus == null ? null : Number(r.commission_bonus), commissionMcType: r.commission_mc_type ?? null,
    bonusClaim: !!r.bonus_claim, bonusStatus: r.bonus_status ?? null,
    note: r.note ?? "", recordedBy: r.recorded_by, recordedByName: r.recorded_by_name, updatedAt: r.updated_at,
    recordedByAdmin: !!r.recorded_by_admin,
  };
}

/** ข้อมูลที่ส่งให้ฟังก์ชัน gl_save_report */
export function toPayload(s: Schedule, v: ReportInput, liveHostName: string) {
  const relive = v.status === "RELIVE";
  const s1 = relive ? parseSales(v.sales1) : null, s2 = relive ? parseSales(v.sales2) : null;
  return {
    schedule_id: s.id, platform: s.platform, shop_id: s.shopId, shop_name: s.shopName, date: s.date, start_time: s.startTime, end_time: s.endTime,
    host_id: ownerOf(s), host_name: s.origHostName ?? s.hostName,
    status: v.status, live_host_id: v.liveHostId, live_host_name: liveHostName,
    actual_start: v.status === "PARTIAL" ? v.actualStart : null, actual_end: v.status === "PARTIAL" ? v.actualEnd : null,
    sales: relive ? (s1 ?? 0) + (s2 ?? 0) : isLived(v.status) ? parseSales(v.sales) : null, note: v.note.trim(),
    relive_min1: relive ? Number(v.reliveMin1) : null, relive_min2: relive ? Number(v.reliveMin2) : null,
    relive_sales1: s1, relive_sales2: s2,
    bonus_claim: !!v.bonusClaim,
  };
}

/** ค่าเริ่มต้นของฟอร์ม */
export function initialInput(s: Schedule, nowAbs: number): ReportInput {
  const r = s.report;
  const str = (n: number | null | undefined) => (n == null ? "" : String(n));
  if (r) return { status: r.status, liveHostId: r.liveHostId, actualStart: r.actualStart ?? s.startTime, actualEnd: r.actualEnd ?? s.endTime, sales: r.status === "RELIVE" ? "" : str(r.sales), note: r.note,
    reliveMin1: str(r.reliveMin1), reliveMin2: str(r.reliveMin2), sales1: str(r.reliveSales1), sales2: str(r.reliveSales2), bonusClaim: !!r.bonusClaim };
  const started = absInterval(s)[0] <= nowAbs;
  return { status: started ? "DONE" : "HANDOVER", liveHostId: started ? s.hostId : "", actualStart: s.startTime, actualEnd: s.endTime, sales: "", note: "", reliveMin1: "", reliveMin2: "", sales1: "", sales2: "", bonusClaim: false };
}

/** ระยะเวลาไลฟ์จริง (นาที) ของรอบที่ไลฟ์ไม่ครบ */
export function actualMinutes(r: Pick<LiveReport, "actualStart" | "actualEnd">) {
  if (!r.actualStart || !r.actualEnd) return null;
  const a = toMinutes(r.actualStart), b = toMinutes(r.actualEnd);
  return b > a ? b - a : b + 1440 - a;
}

export const fmtBaht = (n: number) => `฿${n.toLocaleString("th-TH", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** วันแรกที่ต้องโหลดบันทึก (ครอบคลุมตารางทั้งหมดที่มี) */
export function reportWindowStart(schedules: Pick<Schedule, "date">[], today: string) {
  let min = today;
  for (const s of schedules) if (s.date < min) min = s.date;
  return min;
}
