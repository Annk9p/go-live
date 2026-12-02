// บันทึกผลรอบไลฟ์ (เก็บที่ Supabase) — ส่วนที่เป็นตรรกะล้วน ใช้ได้ทั้งหน้าเว็บและเทสต์
// 1 รอบไลฟ์ (Schedule ID) = 1 บันทึก · MC เจ้าของรอบ / คนที่รับไลฟ์แทน / แอดมิน แก้ได้
import type { Member, PlatformCode, Schedule } from "./types.ts";
import { absInterval, dayIndex, toMinutes } from "./time.ts";

export type ReportStatus = "DONE" | "PARTIAL" | "CANCELLED" | "HANDOVER";

export const REPORT_LABEL: Record<ReportStatus, string> = {
  DONE: "ไลฟ์ครบ",
  PARTIAL: "ไลฟ์ไม่ครบเวลา",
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
  note: string;
  recordedBy: string;
  recordedByName: string;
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
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** ตรวจฟอร์มก่อนส่ง — คืนข้อความผิดพลาดต่อช่อง (ว่าง = ผ่าน) */
export function validateReport(s: Pick<Schedule, "hostId" | "date" | "startTime" | "endTime">, v: ReportInput, nowAbs: number): Partial<Record<keyof ReportInput, string>> {
  const e: Partial<Record<keyof ReportInput, string>> = {};
  const [start] = absInterval(s);
  const lived = v.status === "DONE" || v.status === "PARTIAL";
  if (lived && nowAbs < start) e.status = "ยังไม่ถึงเวลาไลฟ์ — บันทึกยอดได้หลังเริ่มรอบ";
  if (lived) {
    if (v.sales.trim() === "") e.sales = "กรุณากรอกยอดขาย (ไม่มียอดให้ใส่ 0)";
    else if (!/^\d+(\.\d{1,2})?$/.test(v.sales.replace(/,/g, "").trim())) e.sales = "กรอกเป็นตัวเลข เช่น 12500 หรือ 12500.50";
  }
  if (v.status === "PARTIAL") {
    if (!HHMM.test(v.actualStart)) e.actualStart = "ระบุเวลาเริ่มจริง";
    if (!HHMM.test(v.actualEnd)) e.actualEnd = "ระบุเวลาจบจริง";
    if (!e.actualStart && !e.actualEnd && v.actualStart === v.actualEnd) e.actualEnd = "เวลาจบต้องไม่เท่ากับเวลาเริ่ม";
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

/** สิทธิ์บันทึก: แอดมิน · MC เจ้าของรอบ · คนที่รับไลฟ์แทน (ตามบันทึกล่าสุด) — ฝั่งเซิร์ฟเวอร์ตรวจซ้ำพร้อม PIN */
export function canRecord(me: Pick<Member, "id" | "role">, ownerHostId: string, report?: Pick<LiveReport, "liveHostId"> | null) {
  return me.role === "ADMIN" || me.id === ownerHostId || (!!report && me.id === report.liveHostId);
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
export const ownerOf = (s: Schedule) => s.origHostId ?? s.hostId;

/* ---------- แปลงแถวจากฐานข้อมูล (snake_case) ---------- */
export interface ReportRow {
  schedule_id: string; platform: PlatformCode; shop_id: string; shop_name: string; date: string; start_time: string; end_time: string;
  host_id: string; host_name: string; status: ReportStatus; live_host_id: string; live_host_name: string;
  actual_start: string | null; actual_end: string | null; sales: number | string | null; note: string | null;
  recorded_by: string; recorded_by_name: string; updated_at: string;
}

export function fromRow(r: ReportRow): LiveReport {
  return {
    scheduleId: r.schedule_id, platform: r.platform, shopId: r.shop_id, shopName: r.shop_name, date: r.date,
    startTime: r.start_time, endTime: r.end_time, hostId: r.host_id, hostName: r.host_name, status: r.status,
    liveHostId: r.live_host_id, liveHostName: r.live_host_name, actualStart: r.actual_start, actualEnd: r.actual_end,
    sales: r.sales == null ? null : Number(r.sales), note: r.note ?? "", recordedBy: r.recorded_by, recordedByName: r.recorded_by_name, updatedAt: r.updated_at,
  };
}

/** ข้อมูลที่ส่งให้ฟังก์ชัน gl_save_report */
export function toPayload(s: Schedule, v: ReportInput, liveHostName: string) {
  const lived = v.status === "DONE" || v.status === "PARTIAL";
  return {
    schedule_id: s.id, platform: s.platform, shop_id: s.shopId, shop_name: s.shopName, date: s.date, start_time: s.startTime, end_time: s.endTime,
    host_id: ownerOf(s), host_name: s.origHostName ?? s.hostName,
    status: v.status, live_host_id: v.liveHostId, live_host_name: liveHostName,
    actual_start: v.status === "PARTIAL" ? v.actualStart : null, actual_end: v.status === "PARTIAL" ? v.actualEnd : null,
    sales: lived ? parseSales(v.sales) : null, note: v.note.trim(),
  };
}

/** ค่าเริ่มต้นของฟอร์ม */
export function initialInput(s: Schedule, nowAbs: number): ReportInput {
  const r = s.report;
  if (r) return { status: r.status, liveHostId: r.liveHostId, actualStart: r.actualStart ?? s.startTime, actualEnd: r.actualEnd ?? s.endTime, sales: r.sales == null ? "" : String(r.sales), note: r.note };
  const started = absInterval(s)[0] <= nowAbs;
  return { status: started ? "DONE" : "HANDOVER", liveHostId: started ? s.hostId : "", actualStart: s.startTime, actualEnd: s.endTime, sales: "", note: "" };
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
