// การกระทำกับรอบไลฟ์ก่อนเริ่ม (supabase/017-slot-actions.sql) — ตรรกะล้วน ใช้ได้ทั้งหน้าเว็บและเทสต์
// อนุมัติ 2026-12-08
// - ยืนยันพร้อมไลฟ์: MC เจ้าของรอบกดได้ก่อนรอบเริ่ม
// - ยกเลิก: มีผลทันที (รอบเป็น "ยกเลิก" ในแอป · ตารางในชีตไม่ถูกแก้) · เก็บเวลาที่กด + ประเภทตามเวลาล่วงหน้า · แอดมินเห็นรายการ
// - แจ้งคนแทน: เลือก MC → คนแทนต้องกดรับก่อน → รับแล้วรอบย้ายไปเป็นของคนแทน
//   คนแทนยืนยันพร้อมไลฟ์เอง (การยืนยันของเจ้าของเดิมไม่ติดไป) · คนแทนยกเลิก/ส่งต่อต่อไม่ได้ ต้องแจ้งแอดมิน
//   นับเป็นการยกเลิกของเจ้าของรอบ ตามเวลาที่แจ้ง (ประเภทคิดจากเวลาที่ส่งคำขอ) · ไม่รับ/ถอนคำขอ = ไม่นับ
// - ไม่ขึ้นไลฟ์ตามกำหนด / ไม่แจ้งล่วงหน้า: แอดมินกดระบุ
// - Slot ว่าง (supabase/018, อนุมัติ 2026-12-08): รอบที่เจ้าของกดยกเลิก (ยังไม่เริ่ม) ประกาศให้ MC คนอื่นจอง
//   กดจอง = ได้รอบทันที (คนแรกที่กด) · จองไม่ได้ถ้าเวลาชนกับรอบของตัวเอง · ยังนับเป็นการยกเลิกของเจ้าของเดิม
//   คนจองยืนยันพร้อมไลฟ์เองได้ ยกเลิก/ส่งต่อไม่ได้ (แจ้งแอดมิน) · กด "ไม่สนใจ" = ประกาศนั้นหายไปสำหรับคนนั้น (เก็บในฐานข้อมูล)
//   ประกาศแสดงบนหน้าแรกเฉพาะเวลา 06:00–02:00 (เวลาไทย)
// อนุมัติ 2026-12-10 (supabase/024):
// - ยืนยันพร้อมไลฟ์ได้จนจบรอบ · ระหว่างที่ยังไม่ยืนยัน สถานะค้าง "รอยืนยัน" จนครบเวลาไลฟ์
// - จบรอบแล้วไม่ยืนยัน ไม่ยกเลิก/ส่งต่อ และไม่มีบันทึกผล = "ขาดไลฟ์" (แอปแสดงเอง) · บันทึกยอดภายหลัง = ไม่เป็นขาดไลฟ์
// - เตือน MC ก่อนเริ่ม 30 นาทีถ้ายังไม่ยืนยัน · เตือนแอดมินเมื่อเริ่มไปแล้ว 10 นาทียังไม่ยืนยัน
// ประเภทการยกเลิก (ตามเวลาก่อนรอบเริ่ม): มากกว่า 24 ชม. · มากกว่า 4 ชม. (ไม่เกิน 24 ชม.) · น้อยกว่า 4 ชม. · ไม่ขึ้นไลฟ์
import type { Schedule } from "./types.ts";
import { absInterval } from "./time.ts";

export type CancelLead = "OVER_24H" | "OVER_4H" | "UNDER_4H" | "NO_SHOW";
export const CANCEL_LEADS: CancelLead[] = ["OVER_24H", "OVER_4H", "UNDER_4H", "NO_SHOW"];
export const CANCEL_LEAD_LABEL: Record<CancelLead, string> = {
  OVER_24H: "แจ้งล่วงหน้ามากกว่า 24 ชั่วโมง",
  OVER_4H: "แจ้งล่วงหน้ามากกว่า 4 ชั่วโมง (ไม่เกิน 24 ชั่วโมง)",
  UNDER_4H: "แจ้งล่วงหน้าน้อยกว่า 4 ชั่วโมง",
  NO_SHOW: "ไม่ขึ้นไลฟ์ตามกำหนด หรือไม่แจ้งล่วงหน้า",
};
export const CANCEL_LEAD_SHORT: Record<CancelLead, string> = { OVER_24H: "> 24 ชม.", OVER_4H: "4–24 ชม.", UNDER_4H: "< 4 ชม.", NO_SHOW: "ไม่ขึ้นไลฟ์" };

export type CancelKind = "CANCEL" | "HANDOVER" | "NO_SHOW";
export const CANCEL_KIND_LABEL: Record<CancelKind, string> = { CANCEL: "ยกเลิก", HANDOVER: "ส่งต่อให้คนแทน", NO_SHOW: "ไม่ขึ้นไลฟ์" };
export type HandoverStatus = "PENDING" | "ACCEPTED" | "DECLINED" | "WITHDRAWN";

export interface SlotAction {
  scheduleId: string;
  /** MC เจ้าของรอบตามชีต ณ ตอนกด */
  ownerHostId: string;
  ownerName: string;
  confirmedAt: string | null;
  /** ยกเลิก / ส่งต่อที่คนแทนรับแล้ว / ไม่ขึ้นไลฟ์ (null = ไม่ได้ยกเลิก) */
  cancelKind: CancelKind | null;
  /** เวลาที่กดยกเลิก หรือเวลาที่ส่งคำขอคนแทน หรือเวลาที่แอดมินระบุว่าไม่ขึ้นไลฟ์ (ISO) */
  cancelledAt: string | null;
  cancelLead: CancelLead | null;
  note: string;
  handoverTo: string | null;
  handoverToName: string | null;
  handoverStatus: HandoverStatus | null;
  handoverAt: string | null;
  handoverAnsweredAt: string | null;
  /** MC ที่จองรอบที่ถูกยกเลิก (Slot ว่าง) */
  bookedBy: string | null;
  bookedByName: string | null;
  bookedAt: string | null;
  /** ผู้ที่ทำรายการล่าสุด (แอดมินระบุไม่ขึ้นไลฟ์ ฯลฯ) */
  updatedBy: string;
  updatedAt: string;
}

/** ประเภทการยกเลิกจากเวลาที่เหลือก่อนรอบเริ่ม (นาที) · เท่ากับ 4 ชม. พอดี = น้อยกว่า 4 ชม. · เท่ากับ 24 ชม. พอดี = 4–24 ชม. */
export function cancelLeadOf(minutesBeforeStart: number): Exclude<CancelLead, "NO_SHOW"> {
  if (minutesBeforeStart > 24 * 60) return "OVER_24H";
  if (minutesBeforeStart > 4 * 60) return "OVER_4H";
  return "UNDER_4H";
}

/**
 * รวมการกระทำเข้ากับตาราง (เรียกหลัง applyReports):
 * - ยกเลิก / ไม่ขึ้นไลฟ์ → สถานะ CANCELLED (ไม่นับชั่วโมง ไม่ต้องบันทึกผล)
 * - คนแทนรับแล้ว และยังไม่มีบันทึกผล → ย้ายรอบไปอยู่กับคนแทน (เก็บ origHostId)
 */
export function applySlotActions(schedules: Schedule[], actions: Map<string, SlotAction>): Schedule[] {
  if (!actions.size) return schedules;
  return schedules.map((s) => {
    const a = actions.get(s.id);
    if (!a) return s;
    const cover = coverOf(a);
    const cancelled = (a.cancelKind === "CANCEL" && !a.bookedBy) || a.cancelKind === "NO_SHOW";
    const moved = !s.report && cover && cover.id !== s.hostId;
    return {
      ...s,
      action: a,
      ...(cancelled ? { status: "CANCELLED" as const } : {}),
      ...(moved ? { hostId: cover.id, hostName: cover.name, origHostId: s.hostId, origHostName: s.hostName } : {}),
    };
  });
}

/** คนที่ไลฟ์รอบนี้แทนเจ้าของเดิม: คนแทนที่กดรับ หรือคนที่จอง Slot ว่าง */
export function coverOf(a: SlotAction | undefined): { id: string; name: string; booked: boolean } | null {
  if (a?.cancelKind === "HANDOVER" && a.handoverStatus === "ACCEPTED" && a.handoverTo) return { id: a.handoverTo, name: a.handoverToName ?? a.handoverTo, booked: false };
  if (a?.cancelKind === "CANCEL" && a.bookedBy) return { id: a.bookedBy, name: a.bookedByName ?? a.bookedBy, booked: true };
  return null;
}

export type SlotPhase =
  | { kind: "CANCELLED"; lead: CancelLead | null }
  | { kind: "NO_SHOW" }
  | { kind: "HANDED_OVER"; to: string }
  | { kind: "BOOKED"; to: string }
  | { kind: "HANDOVER_PENDING"; to: string }
  | { kind: "CONFIRMED"; at: string }
  | { kind: "WAITING" };

/** สถานะที่แสดงบนการ์ด · meId = คนที่ดู (คนแทนที่รับแล้วเห็นสถานะการยืนยันของตัวเอง) */
export function slotPhase(a: SlotAction | undefined, meId?: string): SlotPhase {
  if (a?.cancelKind === "NO_SHOW") return { kind: "NO_SHOW" };
  const cover = coverOf(a);
  if (cover) {
    if (meId && meId === cover.id) return a!.confirmedAt ? { kind: "CONFIRMED", at: a!.confirmedAt } : { kind: "WAITING" };
    return cover.booked ? { kind: "BOOKED", to: cover.name } : { kind: "HANDED_OVER", to: cover.name };
  }
  if (a?.cancelKind === "CANCEL") return { kind: "CANCELLED", lead: a.cancelLead };
  if (a?.handoverStatus === "PENDING") return { kind: "HANDOVER_PENDING", to: a.handoverToName ?? a.handoverTo ?? "" };
  if (a?.confirmedAt) return { kind: "CONFIRMED", at: a.confirmedAt };
  return { kind: "WAITING" };
}

/** คนแทนที่รับรอบนี้แล้ว หรือคนที่จอง Slot ว่างนี้ */
export const isCovering = (a: SlotAction | undefined, meId: string) => coverOf(a)?.id === meId;

/** ทำอะไรได้บ้างตอนนี้ (รอบยังไม่เริ่ม) · เจ้าของรอบ: ทุกปุ่ม · คนแทนที่รับแล้ว: ยืนยันพร้อมไลฟ์อย่างเดียว */
export function ownerCan(s: Schedule, a: SlotAction | undefined, nowAbs: number, meId?: string) {
  const [start, end] = absInterval(s);
  const before = start > nowAbs;
  // supabase/024: ยืนยันพร้อมไลฟ์ได้จนจบรอบ (ยืนยันช้า) · ปุ่มอื่นต้องก่อนรอบเริ่ม
  const notEnded = end > nowAbs && !s.report;
  if (meId && isCovering(a, meId)) return { confirm: notEnded && !a?.confirmedAt, cancel: false, handover: false, withdraw: false };
  const open = before && s.status !== "CANCELLED" && !a?.cancelKind;
  const pending = a?.handoverStatus === "PENDING";
  return {
    confirm: notEnded && s.status !== "CANCELLED" && !a?.cancelKind && !pending && !a?.confirmedAt,
    cancel: open && !pending,
    handover: open && !pending,
    withdraw: before && pending,
  };
}

/** คำขอไลฟ์แทนที่รอคนนี้ตอบ (รอบยังไม่เริ่ม) */
export const handoverRequestsFor = (hostId: string, schedules: Schedule[], nowAbs: number) =>
  schedules
    .filter((s) => s.action?.handoverStatus === "PENDING" && s.action.handoverTo === hostId && absInterval(s)[0] > nowAbs)
    .sort((x, y) => absInterval(x)[0] - absInterval(y)[0]);

/** ประกาศ Slot ว่างแสดงเฉพาะเวลา 06:00–02:00 (นาทีของวันตามเวลาไทย) */
export const OPEN_SLOT_FROM = 6 * 60, OPEN_SLOT_UNTIL = 2 * 60;
export const openSlotHours = (minuteOfDay: number) => minuteOfDay >= OPEN_SLOT_FROM || minuteOfDay < OPEN_SLOT_UNTIL;

/** Slot ว่าง: เจ้าของกดยกเลิก ยังไม่มีคนจอง ยังไม่เริ่ม · ไม่รวมรอบที่ตัวเองยกเลิก และที่กด "ไม่สนใจ" แล้ว */
export const openSlotsFor = (meId: string, schedules: Schedule[], nowAbs: number, dismissed: ReadonlySet<string>) =>
  schedules
    .filter((s) => s.action?.cancelKind === "CANCEL" && !s.action.bookedBy && s.action.ownerHostId !== meId && !dismissed.has(s.id) && !s.isDemo && absInterval(s)[0] > nowAbs)
    .sort((x, y) => absInterval(x)[0] - absInterval(y)[0]);

/** รอบของฉัน (ไม่ยกเลิก) ที่เวลาชนกับรอบนี้ — จองไม่ได้ */
export const clashWith = (s: Schedule, meId: string, schedules: Schedule[]) => {
  const [a0, a1] = absInterval(s);
  return schedules.find((x) => x.id !== s.id && x.hostId === meId && x.status !== "CANCELLED" && absInterval(x)[0] < a1 && absInterval(x)[1] > a0) ?? null;
};

/** รอบที่จบแล้ว ไม่ได้ยกเลิก/ส่งต่อ และยังไม่มีบันทึกผล — แอดมินพิจารณาระบุ "ไม่ขึ้นไลฟ์" */
export const noShowCandidates = (schedules: Schedule[], nowAbs: number) =>
  schedules.filter((s) => !s.report && !s.beforeStart && s.status !== "CANCELLED" && !s.action?.cancelKind && !s.isDemo && absInterval(s)[1] <= nowAbs);

/* ---------- แถวจากฐานข้อมูล ---------- */
export interface SlotActionRow {
  schedule_id: string; owner_host_id: string; owner_name: string | null;
  confirmed_at: string | null; cancel_kind: CancelKind | null; cancelled_at: string | null; cancel_lead: CancelLead | null; note: string | null;
  handover_to: string | null; handover_to_name: string | null; handover_status: HandoverStatus | null; handover_at: string | null; handover_answered_at: string | null;
  booked_by?: string | null; booked_by_name?: string | null; booked_at?: string | null;
  updated_by: string | null; updated_at: string;
}
export const actionFromRow = (r: SlotActionRow): SlotAction => ({
  scheduleId: r.schedule_id, ownerHostId: r.owner_host_id, ownerName: r.owner_name ?? r.owner_host_id,
  confirmedAt: r.confirmed_at, cancelKind: r.cancel_kind, cancelledAt: r.cancelled_at, cancelLead: r.cancel_lead, note: r.note ?? "",
  handoverTo: r.handover_to, handoverToName: r.handover_to_name, handoverStatus: r.handover_status, handoverAt: r.handover_at, handoverAnsweredAt: r.handover_answered_at,
  bookedBy: r.booked_by ?? null, bookedByName: r.booked_by_name ?? null, bookedAt: r.booked_at ?? null,
  updatedBy: r.updated_by ?? "", updatedAt: r.updated_at,
});

/* ---------- เตือนยืนยัน / ขาดไลฟ์ (supabase/024 · อนุมัติ 2026-12-10) ---------- */
export const REMIND_BEFORE_MIN = 30;
export const ADMIN_LATE_MIN = 10;

/** รอบที่ยังต้องการการยืนยัน: ไม่ยกเลิก/ส่งต่อ/ไม่ขึ้นไลฟ์ ไม่มีคำขอคนแทนค้าง ยังไม่ยืนยัน ไม่มีบันทึกผล */
const awaitingConfirm = (s: Schedule) =>
  !s.isDemo && !s.beforeStart && !s.report && s.status !== "CANCELLED" && !s.action?.cancelKind && !s.action?.confirmedAt && s.action?.handoverStatus !== "PENDING";

/** MC ต้องกดยืนยัน: ตั้งแต่ 30 นาทีก่อนเริ่ม จนจบรอบ */
export const needsConfirm = (s: Schedule, nowAbs: number) => {
  const [a, b] = absInterval(s);
  return awaitingConfirm(s) && nowAbs >= a - REMIND_BEFORE_MIN && nowAbs < b;
};

/** แจ้งแอดมิน: เริ่มไปแล้วอย่างน้อย 10 นาที ยังไม่ยืนยัน และยังไม่จบรอบ · คืนจำนวนนาทีที่เลยมา */
export const lateMinutes = (s: Schedule, nowAbs: number): number | null => {
  const [a, b] = absInterval(s);
  return awaitingConfirm(s) && nowAbs >= a + ADMIN_LATE_MIN && nowAbs < b ? nowAbs - a : null;
};

/** กติกา "ขาดไลฟ์" ใช้กับรอบตั้งแต่วันนี้เป็นต้นไป (รอบก่อนหน้าไม่ได้บังคับกดยืนยัน จึงไม่นับย้อนหลัง) · ปรับเป็นวันที่ Deploy จริง */
export const MISSED_FROM = "2026-12-11";

/** ขาดไลฟ์: จบรอบแล้ว ไม่ยืนยัน ไม่ยกเลิก/ส่งต่อ ไม่มีบันทึกผล (คำขอคนแทนที่ค้างจนเลยเวลาถือว่าไม่มีคนรับ) */
export const isMissed = (s: Schedule, nowAbs: number) =>
  s.date >= MISSED_FROM && !s.isDemo && !s.beforeStart && !s.report && s.status !== "CANCELLED" && !s.action?.cancelKind && !s.action?.confirmedAt && absInterval(s)[1] <= nowAbs;

/** ยืนยันช้ากี่นาที (หลังเวลาเริ่ม) · null = ยืนยันก่อนเริ่ม / ยังไม่ยืนยัน */
export const confirmLateMin = (s: Schedule): number | null => {
  const at = s.action?.confirmedAt;
  if (!at) return null;
  const d = Math.round((Date.parse(at) - Date.parse(`${s.date}T${s.startTime}:00+07:00`)) / 60000);
  return d > 0 ? d : null;
};
