// หน้าหลักแอดมิน (ภาพรวมการไลฟ์) — คำนวณทุกตัวเลขจากตารางไลฟ์จริงของวันนี้ ตามเวลา Asia/Bangkok
// ไม่แตะข้อมูล: รับรายการเดิมจาก Store แล้วสรุปอย่างเดียว
import type { PlatformCode, Schedule, Shop } from "./types.ts";
import { addDays, absInterval } from "./time.ts";
import { PLATFORMS } from "./types.ts";
import { endedByReport, isFinished } from "./live-report.ts";

export interface PlatformToday { platform: PlatformCode; planned: number; live: number; done: number }

export interface HomeOverview {
  /** รอบไลฟ์ของวันนี้ (ไม่นับที่ยกเลิก) */
  today: Schedule[];
  /** จำนวนรอบเมื่อวาน (ใช้เทียบ %) */
  yesterdayCount: number;
  /** กำลังไลฟ์ตอนนี้ (รวมรอบข้ามเที่ยงคืนจากเมื่อวาน) — เริ่มก่อนสุดอยู่บน */
  live: Schedule[];
  /** ยังไม่เริ่ม ภายในวันนี้ — เรียงตามเวลาเริ่ม */
  upcoming: Schedule[];
  /** MC ที่มีไลฟ์วันนี้ (ไม่ซ้ำ) */
  hosts: number;
  /** คู่รอบที่ซ้อนกัน ที่มีรอบใดรอบหนึ่งเป็นของวันนี้ */
  conflicts: Array<[Schedule, Schedule]>;
  byPlatform: PlatformToday[];
  /** ร้านที่เปิดใช้งาน แต่ไม่มีตารางไลฟ์วันนี้ */
  idleShops: Shop[];
  /** รอบของวันนี้ที่จบแล้วแต่ยังไม่บันทึกผล (เฉพาะหลัง MC เริ่มใช้แอป) */
  unrecorded: Schedule[];
}

/** รอบที่ยกเลิก — ในชีต หรือ MC บันทึกผลว่ายกเลิก */
const cancelled = (s: Schedule) => s.status === "CANCELLED" || s.report?.status === "CANCELLED";

/**
 * platform = null → ทุก Platform · ระบุ = นับเฉพาะ Platform นั้นในทุกส่วน (KPI, กำลังไลฟ์, ถัดไป, สถานะ Platform, แจ้งเตือน)
 * Conflict: นับคู่ที่มีรอบใดรอบหนึ่งอยู่ใน Platform ที่เลือก (MC คนเดียวกันไลฟ์ข้าม Platform ก็ยังเห็น)
 */
export function homeOverview(all: Schedule[], allShops: Shop[], pairs: Array<[string, string]>, today: string, nowAbs: number, platform: PlatformCode | null = null): HomeOverview {
  const inPf = (x: { platform: PlatformCode }) => !platform || x.platform === platform;
  const schedules = platform ? all.filter(inPf) : all;
  const shops = platform ? allShops.filter(inPf) : allShops;
  const yesterday = addDays(today, -1);
  const todays: Schedule[] = [];
  const live: Schedule[] = [];
  let yesterdayCount = 0;
  for (const s of schedules) {
    if (s.date !== today && s.date !== yesterday) continue;
    if (s.status === "CANCELLED") continue;
    if (s.date === yesterday) yesterdayCount++; else todays.push(s);
    if (s.report?.status === "CANCELLED") continue;
    const [a, b] = absInterval(s);
    if (a <= nowAbs && nowAbs < b && !endedByReport(s)) live.push(s);   // กดจบไลฟ์/บันทึกผลแล้ว = ไม่นับกำลังไลฟ์
  }
  const byStart = (x: Schedule, y: Schedule) => absInterval(x)[0] - absInterval(y)[0] || x.shopName.localeCompare(y.shopName);
  live.sort(byStart);
  const upcoming = todays.filter((s) => !cancelled(s) && absInterval(s)[0] > nowAbs).sort(byStart);

  const byPlatform = PLATFORMS.filter((p) => !platform || p.code === platform).map(({ code }) => {
    const list = todays.filter((s) => s.platform === code);
    return {
      platform: code,
      planned: list.length,
      live: live.filter((s) => s.platform === code).length,
      done: list.filter((s) => !cancelled(s) && isFinished(s, nowAbs)).length,
    };
  });

  const ids = new Map(all.map((s) => [s.id, s]));
  const conflicts = pairs
    .map(([a, b]) => [ids.get(a), ids.get(b)] as const)
    .filter((p): p is readonly [Schedule, Schedule] => !!p[0] && !!p[1] && (p[0].date === today || p[1].date === today) && (inPf(p[0]) || inPf(p[1])))
    .map(([a, b]) => (absInterval(a)[0] <= absInterval(b)[0] ? [a, b] : [b, a]) as [Schedule, Schedule])
    .sort((x, y) => absInterval(x[0])[0] - absInterval(y[0])[0]);

  const withToday = new Set(todays.map((s) => s.shopId));
  const idleShops = shops.filter((s) => s.active && !withToday.has(s.id)).sort((a, b) => a.platform.localeCompare(b.platform) || a.sortOrder - b.sortOrder);

  return {
    today: todays,
    yesterdayCount,
    live,
    upcoming,
    hosts: new Set(todays.map((s) => s.hostId)).size,
    conflicts,
    byPlatform,
    idleShops,
    unrecorded: todays.filter((s) => !s.report && !s.beforeStart && absInterval(s)[1] <= nowAbs).sort(byStart),
  };
}

/** "ไลฟ์แล้ว 1 ชม. 32 นาที" · "Live for 1 h 32 min" */
export function elapsedText(s: Pick<Schedule, "date" | "startTime" | "endTime">, nowAbs: number, lang: "th" | "en" = "th"): string {
  const m = Math.max(0, nowAbs - absInterval(s)[0]);
  const h = Math.floor(m / 60), r = m % 60;
  return lang === "en" ? `Live for ${h ? `${h} h ` : ""}${r} min` : `ไลฟ์แล้ว ${h ? `${h} ชม. ` : ""}${r} นาที`;
}

