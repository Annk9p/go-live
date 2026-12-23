import type { Schedule } from "./types.ts";
import { absInterval, sumRounds } from "./time.ts";
import { isFinished, isLiveNow } from "./live-report.ts";

const cancelled = (slot: Schedule) => slot.status === "CANCELLED" || slot.report?.status === "CANCELLED";
const byStart = (a: Schedule, b: Schedule) => absInterval(a)[0] - absInterval(b)[0] || a.id.localeCompare(b.id);

export const RECENT_LIMIT = 3;

/** ข้อมูลหน้าแรก MC: ผู้เรียกส่งเฉพาะรอบของบัญชีปัจจุบัน */
export function mcHomeOverview(mine: Schedule[], today: string, nowAbs: number) {
  const todayList = mine.filter((slot) => slot.date === today).sort(byStart);
  const scheduled = todayList.filter((slot) => !cancelled(slot));
  const next = mine.filter((slot) => !cancelled(slot) && absInterval(slot)[0] > nowAbs).sort(byStart)[0] ?? null;
  // ไลฟ์ล่าสุด: รอบของฉันที่จบตามเวลาแล้ว ไม่รวมที่ยกเลิก เรียงจากล่าสุดไปเก่าสุด เอา 3 รอบ
  const recent = mine.filter((slot) => !cancelled(slot) && isFinished(slot, nowAbs)).sort((a, b) => byStart(b, a)).slice(0, RECENT_LIMIT);
  // กำลังไลฟ์ (รอบของฉัน · รวมรอบข้ามเที่ยงคืนจากเมื่อวาน) — หายไปเมื่อกดจบไลฟ์/บันทึกผล
  const live = mine.filter((slot) => isLiveNow(slot, nowAbs)).sort(byStart);
  return {
    today: todayList,
    total: sumRounds(scheduled),
    completed: sumRounds(scheduled.filter((slot) => isFinished(slot, nowAbs))),
    waiting: sumRounds(scheduled.filter((slot) => absInterval(slot)[0] > nowAbs)),
    next,
    live,
    recent,
  };
}

export function countdownText(seconds: number, units = { day: "วัน", hour: "ชม." }): string {
  const value = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(value / 3600), minutes = Math.floor((value % 3600) / 60), remainder = value % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  if (hours >= 24) { const days = Math.floor(hours / 24), rest = hours % 24; return rest ? `${days} ${units.day} ${rest} ${units.hour}` : `${days} ${units.day}`; }
  return hours ? `${hours}:${two(minutes)}:${two(remainder)}` : `${two(minutes)}:${two(remainder)}`;
}
