// แอดมินจัดตารางไลฟ์ในแอป (supabase/020) — รูปแบบเดียวกับชีต:
// 1 Platform + 1 เดือน · บล็อกละร้าน · แถว = ชั่วโมง 00:00–24:00 · คอลัมน์ = วันที่ · ช่อง = MC 1 คน
// ชั่วโมงที่ติดกันของ MC คนเดียวกัน (ร้าน + วันเดียวกัน) = 1 รอบ · รหัสรอบสร้างแบบเดียวกับตอนอ่านชีต (scheduleId)
// → ย้ายเดือนจากชีตมาทำในแอปได้โดยรหัสรอบเดิมไม่เปลี่ยน และข้อมูลยกเลิก/บันทึกผลยังผูกกับรอบเดิม
import type { PlatformCode, Schedule } from "./types.ts";
import { scheduleId } from "./import.ts";
import { absInterval, addDays, dayIndex, daysInMonth, roundsOf, toMinutes } from "./time.ts";
import { detectConflicts } from "./conflicts.ts";

export type PlanRow = Pick<Schedule, "id" | "date" | "startTime" | "endTime" | "platform" | "shopId" | "shopName" | "hostId" | "hostName">;
/** ช่องในตาราง: key = `${shopId}|${date}|${hour}` → hostId */
export type PlanCells = Record<string, string>;
export interface PlanShop { id: string; name: string }
export interface PlanHost { id: string; name: string; color: string }

/** ค่าเริ่มต้นของ "ทำตารางในแอปตั้งแต่เดือน" (ตรงกับ supabase/020) */
export const DEFAULT_APP_FROM = "2027-01";
export const HOURS = Array.from({ length: 24 }, (_, h) => h);

export const cellKey = (shopId: string, date: string, hour: number) => `${shopId}|${date}|${hour}`;
export const parseKey = (k: string) => { const [shopId, date, h] = k.split("|"); return { shopId, date, hour: Number(h) }; };
export const isAppMonth = (month: string, appFrom: string | null | undefined) => !!appFrom && month >= appFrom;
export const monthDates = (month: string) => Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
export const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00 - ${String((h + 1) % 24).padStart(2, "0")}:00`;
const pad = (n: number) => String(n).padStart(2, "0");

/** ชั่วโมงที่รอบครอบคลุมในวันของรอบ (จบ 00:00 / ข้ามเที่ยงคืน = ถึงชั่วโมงสุดท้ายของวัน) */
export function hoursOf(r: Pick<PlanRow, "startTime" | "endTime">): number[] {
  const s = toMinutes(r.startTime);
  let e = toMinutes(r.endTime);
  if (e <= s) e = 1440;
  const out: number[] = [];
  for (let h = Math.floor(s / 60); h * 60 < e && h < 24; h++) out.push(h);
  return out;
}

export function rowsToCells(rows: readonly PlanRow[]): PlanCells {
  const cells: PlanCells = {};
  for (const r of rows) for (const h of hoursOf(r)) cells[cellKey(r.shopId, r.date, h)] = r.hostId;
  return cells;
}

/**
 * ช่องในตาราง → รอบไลฟ์
 * fixed = รอบที่ล็อก (มีการยกเลิก/ส่งต่อ/จอง/บันทึกผล หรือเริ่มไปแล้ว) — คงไว้ตามเดิมทุกตัวอักษร และไม่รวมกับช่องข้างเคียง
 */
export function cellsToRows(
  platform: PlatformCode, month: string, cells: PlanCells,
  shops: ReadonlyMap<string, string>, hosts: ReadonlyMap<string, string>, fixed: readonly PlanRow[] = [],
): PlanRow[] {
  const locked = new Set(Object.keys(rowsToCells(fixed)));
  const byDay = new Map<string, Map<number, string>>();
  for (const [k, hostId] of Object.entries(cells)) {
    if (!hostId || locked.has(k)) continue;
    const { shopId, date, hour } = parseKey(k);
    if (!date.startsWith(month) || !shops.has(shopId) || !(hour >= 0 && hour < 24)) continue;
    const g = `${shopId}|${date}`;
    (byDay.get(g) ?? byDay.set(g, new Map()).get(g)!).set(hour, hostId);
  }
  const out: PlanRow[] = [...fixed];
  for (const [g, hours] of byDay) {
    const [shopId, date] = g.split("|");
    let run: { host: string; from: number; to: number } | null = null;
    const flush = () => {
      if (!run) return;
      const base = { platform, shopId, hostId: run.host, date, startTime: `${pad(run.from)}:00`, endTime: run.to === 24 ? "00:00" : `${pad(run.to)}:00` };
      out.push({ ...base, id: scheduleId(base), shopName: shops.get(shopId)!, hostName: hosts.get(run.host) ?? run.host.replace(/^host_/, "") });
      run = null;
    };
    for (let h = 0; h < 24; h++) {
      const host = hours.get(h);
      if (run && host === run.host) { run.to = h + 1; continue; }
      flush();
      if (host) run = { host, from: h, to: h + 1 };
    }
    flush();
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || a.shopId.localeCompare(b.shopId));
}

/** ทำไมรอบนี้แก้ไม่ได้ · null = แก้ได้ */
export type LockReason = "REPORT" | "ACTION" | "STARTED";
export const LOCK_LABEL: Record<LockReason, string> = {
  REPORT: "บันทึกผลไลฟ์แล้ว",
  ACTION: "มีการยกเลิก / ส่งต่อ / จอง",
  STARTED: "รอบเริ่มไปแล้ว",
};
export function lockReason(s: Pick<Schedule, "date" | "startTime" | "endTime" | "report" | "action">, nowAbs: number): LockReason | null {
  if (s.report) return "REPORT";
  const a = s.action;
  if (a && (a.cancelKind || a.bookedBy || a.handoverStatus === "PENDING" || a.handoverStatus === "ACCEPTED")) return "ACTION";
  if (absInterval(s)[0] <= nowAbs) return "STARTED";
  return null;
}

/** รอบในตาราง (เจ้าของรอบตามตาราง ไม่ใช่คนที่ไลฟ์แทน) */
export const planRowOf = (s: Schedule): PlanRow => ({
  id: s.id, date: s.date, startTime: s.startTime, endTime: s.endTime, platform: s.platform, shopId: s.shopId, shopName: s.shopName,
  hostId: s.origHostId ?? s.hostId, hostName: s.origHostName ?? s.hostName,
});

/** วันในเดือนก่อนที่ "ตรงกัน" กับวันนี้: วันในสัปดาห์เดียวกัน ลำดับสัปดาห์เดียวกัน (เช่น จันทร์ที่ 2 ↔ จันทร์ที่ 2) · เดือนก่อนไม่มี = ใช้สัปดาห์ก่อนหน้า */
export function sameWeekdayIn(srcMonth: string, target: string): string {
  const nth = Math.ceil(Number(target.slice(8, 10)) / 7);
  const wd = (dayIndex(target) + 4) % 7; // 1970-01-01 = พฤหัส
  const first = `${srcMonth}-01`;
  const firstWd = (dayIndex(first) + 4) % 7;
  let d = addDays(first, ((wd - firstWd + 7) % 7) + (nth - 1) * 7);
  while (!d.startsWith(srcMonth)) d = addDays(d, -7);
  return d;
}

/** คัดลอกจากเดือนก่อนตามวันในสัปดาห์ → ช่องของเดือนเป้าหมาย (ไม่แตะช่องที่ล็อก) */
export function copyFromMonth(srcRows: readonly PlanRow[], srcMonth: string, month: string, current: PlanCells, locked: ReadonlySet<string>, shopIds: ReadonlySet<string>): PlanCells {
  const src = rowsToCells(srcRows);
  const out: PlanCells = {};
  for (const [k, v] of Object.entries(current)) if (locked.has(k)) out[k] = v;
  for (const date of monthDates(month)) {
    const from = sameWeekdayIn(srcMonth, date);
    for (const shopId of shopIds) for (const h of HOURS) {
      const k = cellKey(shopId, date, h);
      if (locked.has(k)) continue;
      const host = src[cellKey(shopId, from, h)];
      if (host) out[k] = host;
    }
  }
  return out;
}

/** คัดลอก 7 วันจาก fromStart ไปเริ่มที่ toStart (วันในสัปดาห์ตรงกันเมื่อห่างกันทีละ 7 วัน) · ช่องปลายทางถูกแทนที่ · เฉพาะในเดือน */
export function copyDays(cells: PlanCells, month: string, fromStart: string, toStart: string, locked: ReadonlySet<string>, shopIds: ReadonlySet<string>, days = 7): PlanCells {
  const out = { ...cells };
  for (let i = 0; i < days; i++) {
    const from = addDays(fromStart, i), to = addDays(toStart, i);
    if (!to.startsWith(month)) continue;
    for (const shopId of shopIds) for (const h of HOURS) {
      const k = cellKey(shopId, to, h);
      if (locked.has(k)) continue;
      const host = cells[cellKey(shopId, from, h)];
      if (host) out[k] = host; else delete out[k];
    }
  }
  return out;
}

/** ล้างช่อง (ไม่แตะช่องที่ล็อก) · shopId = เฉพาะร้าน */
export function clearCells(cells: PlanCells, locked: ReadonlySet<string>, shopId?: string): PlanCells {
  const out: PlanCells = {};
  for (const [k, v] of Object.entries(cells)) if (locked.has(k) || (shopId && !k.startsWith(`${shopId}|`))) out[k] = v;
  return out;
}

/** รอบที่ MC คนเดียวกันอยู่สองที่พร้อมกัน (เทียบกับรอบของร้าน/Platform/เดือนอื่นด้วย) → รหัสรอบในแผน → รอบที่ชน */
export function planClashes(rows: readonly PlanRow[], others: readonly Pick<Schedule, "id" | "date" | "startTime" | "endTime" | "hostId" | "shopId" | "status" | "platform" | "shopName">[]): Map<string, string[]> {
  const mine = new Set(rows.map((r) => r.id));
  const hostsInPlan = new Set(rows.map((r) => r.hostId));
  const pool = [
    ...rows.map((r) => ({ ...r, status: "SCHEDULED" as const })),
    ...others.filter((o) => !mine.has(o.id) && hostsInPlan.has(o.hostId)),
  ];
  const res = detectConflicts(pool);
  const out = new Map<string, string[]>();
  for (const [a, b] of res.pairs) {
    const reason = res.reasons.get(a < b ? `${a}|${b}` : `${b}|${a}`);
    if (reason !== "HOST" && reason !== "BOTH") continue;
    for (const [x, y] of [[a, b], [b, a]]) if (mine.has(x)) (out.get(x) ?? out.set(x, []).get(x)!).push(y);
  }
  return out;
}

/** สรุปชั่วโมง/รอบต่อ MC */
export function hostTotals(rows: readonly PlanRow[]): { hostId: string; hostName: string; minutes: number; rounds: number }[] {
  const m = new Map<string, { hostId: string; hostName: string; minutes: number; rounds: number }>();
  for (const r of rows) {
    const [a, b] = absInterval(r);
    const x = m.get(r.hostId) ?? { hostId: r.hostId, hostName: r.hostName, minutes: 0, rounds: 0 };
    x.minutes += b - a; x.rounds += roundsOf(r);
    m.set(r.hostId, x);
  }
  return [...m.values()].sort((a, b) => b.minutes - a.minutes || a.hostName.localeCompare(b.hostName));
}

/** เทียบกับที่เผยแพร่อยู่ */
export function planDiff(published: readonly PlanRow[], plan: readonly PlanRow[]) {
  const a = new Set(published.map((r) => r.id)), b = new Set(plan.map((r) => r.id));
  return { added: plan.filter((r) => !a.has(r.id)), removed: published.filter((r) => !b.has(r.id)), same: plan.filter((r) => a.has(r.id)).length };
}

/** ตรวจก่อนเผยแพร่ (เหมือนกติกาใน gl_plan_publish) — ใช้ในโหมดทดสอบในเครื่อง และเตือนก่อนส่ง */
export function checkPublish(
  published: readonly PlanRow[], plan: readonly PlanRow[], protectedIds: ReadonlySet<string>, nowAbs: number,
  others: Parameters<typeof planClashes>[1],
): { ok: true } | { ok: false; error: "LOCKED_ROUNDS" | "PAST_ROUNDS" | "HOST_CLASH"; ids: string[] } {
  const { added, removed } = planDiff(published, plan);
  const locked = removed.filter((r) => protectedIds.has(r.id)).map((r) => r.id);
  if (locked.length) return { ok: false, error: "LOCKED_ROUNDS", ids: locked };
  const past = [...removed, ...added].filter((r) => absInterval(r)[0] <= nowAbs).map((r) => r.id);
  if (past.length) return { ok: false, error: "PAST_ROUNDS", ids: past };
  const clash = [...planClashes(plan, others).keys()];
  if (clash.length) return { ok: false, error: "HOST_CLASH", ids: clash };
  return { ok: true };
}

export const fmtRow = (r: Pick<PlanRow, "date" | "startTime" | "endTime" | "shopName" | "hostName">) =>
  `${Number(r.date.slice(8, 10))}/${Number(r.date.slice(5, 7))} ${r.startTime}–${r.endTime} · ${r.shopName} · ${r.hostName}`;
export const minutesLabel = (min: number) => (min % 60 ? `${Math.floor(min / 60)}:${pad(min % 60)}` : String(min / 60));
