// รายการที่ต้องจัดการ (อนุมัติ 2026-12-10 · supabase/024) — ตรรกะล้วน ใช้ทั้งกระดิ่งแจ้งเตือน Pop-up หน้าแรก และเทสต์
// MC: ยืนยันพร้อมไลฟ์ (ตั้งแต่ 30 นาทีก่อนเริ่มจนจบรอบ) · คำขอให้ไลฟ์แทน · ขาดไลฟ์ · ยังไม่บันทึกยอด · Slot ว่าง
// แอดมิน: MC ยังไม่ยืนยันหลังเริ่ม 10 นาที · คำขอคนแทนที่รอตอบ · ขาดไลฟ์ (24 ชม. ล่าสุด)
import type { PlatformCode, Schedule } from "./types.ts";
import { absInterval } from "./time.ts";
import { needsReport } from "./live-report.ts";
import { handoverRequestsFor, isMissed, lateMinutes, needsConfirm, openSlotHours, openSlotsFor } from "./slot-actions.ts";

export type TaskKind = "CONFIRM" | "HANDOVER_IN" | "MISSED" | "REPORT" | "OPEN_SLOT" | "ADMIN_LATE" | "ADMIN_HANDOVER" | "ADMIN_MISSED";
export interface LiveTask { key: string; kind: TaskKind; s: Schedule; minutes?: number }

const REPORT_DAYS = 7;

export function mcTasks(meId: string, schedules: Schedule[], nowAbs: number, o: {
  platforms: readonly PlatformCode[]; dismissed: ReadonlySet<string> | null; actionsOn: boolean; reportsOn: boolean;
}): LiveTask[] {
  const out: LiveTask[] = [];
  const mine = schedules.filter((s) => s.hostId === meId).sort((a, b) => absInterval(a)[0] - absInterval(b)[0]);
  if (o.actionsOn) {
    for (const s of mine) if (needsConfirm(s, nowAbs)) out.push({ key: `confirm:${s.id}`, kind: "CONFIRM", s, minutes: absInterval(s)[0] - nowAbs });
    for (const s of handoverRequestsFor(meId, schedules, nowAbs)) out.push({ key: `handover:${s.id}:${s.action?.handoverAt ?? ""}`, kind: "HANDOVER_IN", s });
  }
  if (o.reportsOn) {
    for (const s of [...mine].reverse()) {
      const end = absInterval(s)[1];
      if (end > nowAbs || end < nowAbs - REPORT_DAYS * 1440) continue;
      if (o.actionsOn && isMissed(s, nowAbs)) out.push({ key: `missed:${s.id}`, kind: "MISSED", s });
      else if (needsReport(s, nowAbs)) out.push({ key: `report:${s.id}`, kind: "REPORT", s });
    }
  }
  if (o.actionsOn && o.dismissed && openSlotHours(((nowAbs % 1440) + 1440) % 1440)) {
    for (const s of openSlotsFor(meId, schedules, nowAbs, o.dismissed)) if (o.platforms.includes(s.platform)) out.push({ key: `open:${s.id}`, kind: "OPEN_SLOT", s });
  }
  return out;
}

export function adminTasks(schedules: Schedule[], nowAbs: number, actionsOn: boolean): LiveTask[] {
  if (!actionsOn) return [];
  const out: LiveTask[] = [];
  const sorted = [...schedules].sort((a, b) => absInterval(a)[0] - absInterval(b)[0]);
  for (const s of sorted) {
    const late = lateMinutes(s, nowAbs);
    if (late !== null) out.push({ key: `late:${s.id}`, kind: "ADMIN_LATE", s, minutes: late });
  }
  for (const s of sorted) if (s.action?.handoverStatus === "PENDING" && absInterval(s)[0] > nowAbs) out.push({ key: `ho:${s.id}:${s.action.handoverAt ?? ""}`, kind: "ADMIN_HANDOVER", s });
  for (const s of [...sorted].reverse()) {
    const end = absInterval(s)[1];
    if (end >= nowAbs - 1440 && isMissed(s, nowAbs)) out.push({ key: `missed:${s.id}`, kind: "ADMIN_MISSED", s });
  }
  return out;
}

/** รายการที่เด้ง Pop-up ตอนเปิดแอป (ไม่รวม Slot ว่าง — อยู่บนหน้าแรกแล้ว) */
export const POPUP_KINDS: ReadonlySet<TaskKind> = new Set(["CONFIRM", "HANDOVER_IN", "MISSED", "REPORT", "ADMIN_LATE", "ADMIN_MISSED"]);
