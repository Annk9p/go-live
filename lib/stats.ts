// สรุปตัวเลขสำหรับ Dashboard / รายงาน / สรุปผลงาน
import type { Schedule } from "./types.ts";
import { absInterval, addDays, addMonths, dayIndex, daysInMonth, durationMinutes, fromDayIndex, roundsOf, startOfWeek } from "./time.ts";

export interface MonthStats {
  count: number; minutes: number; done: number; cancelled: number; shops: number;
  byPlatform: Map<string, number>; byShop: Map<string, { count: number; minutes: number }>;
  byHost: Map<string, { count: number; minutes: number }>; byDay: number[];
}

export function monthStats(list: Schedule[], month: string): MonthStats {
  const rows = list.filter((s) => s.date.startsWith(month));
  const st: MonthStats = { count: 0, minutes: 0, done: 0, cancelled: 0, shops: 0, byPlatform: new Map(), byShop: new Map(), byHost: new Map(), byDay: Array(daysInMonth(month)).fill(0) };
  const shops = new Set<string>();
  for (const s of rows) {
    const n = roundsOf(s);
    if (s.status === "CANCELLED") { st.cancelled += n; continue; }
    const m = durationMinutes(s);
    st.count += n; st.minutes += m;
    if (s.status === "DONE") st.done += n;
    shops.add(s.shopId);
    st.byPlatform.set(s.platform, (st.byPlatform.get(s.platform) ?? 0) + m);
    const sh = st.byShop.get(s.shopId) ?? { count: 0, minutes: 0 }; sh.count += n; sh.minutes += m; st.byShop.set(s.shopId, sh);
    const h = st.byHost.get(s.hostId) ?? { count: 0, minutes: 0 }; h.count += n; h.minutes += m; st.byHost.set(s.hostId, h);
    st.byDay[Number(s.date.slice(8)) - 1] += m;
  }
  st.shops = shops.size;
  return st;
}

/** ตารางหน้ารายงาน แยกตาม MC / ร้าน / วัน
 *  ตาม MC: รอบที่ส่งต่อ/มีคนจองต่อ = "ยกเลิก" ของเจ้าของรอบ + จำนวนไลฟ์และชั่วโมงของคนที่ไลฟ์จริง · ตามร้าน/วัน: 1 รอบนับครั้งเดียว */
export interface HoursRow { key: string; count: number; minutes: number; cancelled: number; shopee: number; tiktok: number; sales: number; salesN: number }
export function hoursTable(rows: Schedule[], dim: "host" | "shop" | "day"): HoursRow[] {
  const m = new Map<string, HoursRow>();
  const at = (key: string) => { let x = m.get(key); if (!x) m.set(key, x = { key, count: 0, minutes: 0, cancelled: 0, shopee: 0, tiktok: 0, sales: 0, salesN: 0 }); return x; };
  for (const s of rows) {
    const x = at(dim === "host" ? s.hostId : dim === "shop" ? s.shopId : s.date);
    const n = roundsOf(s);
    if (s.report?.sales != null) { x.sales += s.report.sales; x.salesN += n; }
    if (s.status === "CANCELLED") { x.cancelled += n; continue; }
    const d = durationMinutes(s);
    x.count += n; x.minutes += d;
    if (s.platform === "SHOPEE") x.shopee += d; else x.tiktok += d;
    if (dim === "host" && s.origHostId && s.origHostId !== s.hostId) at(s.origHostId).cancelled += n;
  }
  const list = [...m.values()];
  return dim === "day" ? list.sort((a, b) => a.key.localeCompare(b.key)) : list.sort((a, b) => b.minutes - a.minutes);
}

/* ---------- สรุปตามช่วงวันที่ (หน้าสรุปผลงาน) ---------- */
export interface RangeStats {
  from: string; to: string; days: string[];
  count: number; minutes: number; done: number; cancelled: number;
  /** ยอดขายรวมของรอบที่บันทึกแล้ว (เฉพาะรอบที่ผู้ดูมีสิทธิ์เห็นยอด) */
  sales: number; salesN: number;
  /** รอบที่จบแล้วแต่ยังไม่บันทึกผล */
  unrecorded: number;
  byPlatform: Map<string, number>;
  byShop: Map<string, { count: number; minutes: number; sales: number; salesN: number }>;
  byDay: number[]; salesByDay: number[];
}

/** วันที่ทุกวันตั้งแต่ from ถึง to (รวมทั้งสองวัน) */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let i = dayIndex(from), e = dayIndex(to); i <= e && out.length < 1000; i++) out.push(fromDayIndex(i));
  return out;
}

/** ช่วงก่อนหน้าที่ยาวเท่ากัน (ใช้เทียบ %) */
export function previousRange(from: string, to: string): [string, string] {
  const len = dayIndex(to) - dayIndex(from) + 1;
  return [addDays(from, -len), addDays(from, -1)];
}

export function rangeStats(list: Schedule[], from: string, to: string, nowAbs?: number): RangeStats {
  const days = dateRange(from, to);
  const pos = new Map(days.map((d, i) => [d, i]));
  const st: RangeStats = {
    from, to, days, count: 0, minutes: 0, done: 0, cancelled: 0, sales: 0, salesN: 0, unrecorded: 0,
    byPlatform: new Map(), byShop: new Map(), byDay: days.map(() => 0), salesByDay: days.map(() => 0),
  };
  for (const s of list) {
    const i = pos.get(s.date);
    if (i === undefined) continue;
    const n = roundsOf(s);
    if (s.status === "CANCELLED") { st.cancelled += n; continue; }
    const m = durationMinutes(s);
    st.count += n; st.minutes += m;
    if (s.status === "DONE") st.done += n;
    st.byPlatform.set(s.platform, (st.byPlatform.get(s.platform) ?? 0) + m);
    const sh = st.byShop.get(s.shopId) ?? { count: 0, minutes: 0, sales: 0, salesN: 0 };
    sh.count += n; sh.minutes += m;
    st.byDay[i] += m;
    const sales = s.report?.sales;
    if (sales != null) { st.sales += sales; st.salesN += n; sh.sales += sales; sh.salesN += n; st.salesByDay[i] += sales; }
    else if (!s.report && !s.beforeStart && nowAbs != null && absInterval(s)[1] <= nowAbs) st.unrecorded += n;
    st.byShop.set(s.shopId, sh);
  }
  return st;
}

/* ---------- ช่วงเวลาสำเร็จรูป (หน้าสรุปผลงาน) ---------- */
export type RangePreset = "week" | "month" | "lastMonth" | "last30" | "custom";
export function presetRange(p: Exclude<RangePreset, "custom">, today: string): [string, string] {
  const month = today.slice(0, 7);
  const end = (m: string) => `${m}-${String(daysInMonth(m)).padStart(2, "0")}`;
  if (p === "week") { const s = startOfWeek(today); return [s, addDays(s, 6)]; }
  if (p === "month") return [`${month}-01`, end(month)];
  if (p === "lastMonth") { const m = addMonths(month, -1); return [`${m}-01`, end(m)]; }
  return [addDays(today, -29), today];
}

/* ---------- สรุปผลงานทีม (แอดมิน) — ไม่มียอดขาย ---------- */
export interface HostLiveStats {
  count: number; minutes: number;
  /** รอบที่จบแล้ว (ถึงเวลาจบ) */
  ended: number;
  /** รอบที่บันทึกผลแล้ว / บันทึกว่าไลฟ์ไม่ครบเวลา */
  recorded: number; partial: number;
  /** รอบที่จบแล้วแต่ยังไม่บันทึก */
  unrecorded: number;
}
export interface TeamStats extends HostLiveStats {
  hosts: number;
  byHost: Map<string, HostLiveStats>;
  byDay: number[]; days: string[];
}
const emptyHost = (): HostLiveStats => ({ count: 0, minutes: 0, ended: 0, recorded: 0, partial: 0, unrecorded: 0 });

/** % ไลฟ์ไม่ครบ = รอบที่บันทึกว่าไม่ครบ ÷ รอบที่บันทึกผลแล้ว (null = ยังไม่มีรอบที่บันทึก) */
export const partialRate = (x: Pick<HostLiveStats, "partial" | "recorded">) => (x.recorded ? (x.partial / x.recorded) * 100 : null);

export function teamStats(list: Schedule[], from: string, to: string, nowAbs?: number): TeamStats {
  const days = dateRange(from, to);
  const pos = new Map(days.map((d, i) => [d, i]));
  const st: TeamStats = { ...emptyHost(), hosts: 0, byHost: new Map(), byDay: days.map(() => 0), days };
  for (const s of list) {
    const i = pos.get(s.date);
    if (i === undefined || s.status === "CANCELLED") continue;
    const m = durationMinutes(s), n = roundsOf(s);
    const h = st.byHost.get(s.hostId) ?? emptyHost();
    const ended = nowAbs == null || absInterval(s)[1] <= nowAbs;
    for (const x of [st, h]) {
      x.count += n; x.minutes += m;
      if (ended) x.ended += n;
      if (s.report) { x.recorded += n; if (s.report.status === "PARTIAL") x.partial += n; }
      else if (ended && nowAbs != null && !s.beforeStart) x.unrecorded += n;
    }
    st.byHost.set(s.hostId, h);
    st.byDay[i] += m;
  }
  st.hosts = st.byHost.size;
  return st;
}

/** รายการรอบที่อยู่เบื้องหลังตัวเลขแต่ละการ์ดในหน้าสรุปผลงานทีม (นับแบบเดียวกับ teamStats) — เรียงล่าสุดก่อน */
export type TeamRowKind = "count" | "minutes" | "partial" | "unrecorded";
export function teamRows(list: Schedule[], from: string, to: string, nowAbs: number | undefined, kind: TeamRowKind): Schedule[] {
  const a = dayIndex(from), b = dayIndex(to);
  return list.filter((s) => {
    if (s.status === "CANCELLED") return false;
    const d = dayIndex(s.date);
    if (d < a || d > b) return false;
    if (kind === "partial") return s.report?.status === "PARTIAL";
    if (kind === "unrecorded") return nowAbs != null && !s.report && !s.beforeStart && absInterval(s)[1] <= nowAbs;
    return true;
  }).sort((x, y) => (y.date + y.startTime).localeCompare(x.date + x.startTime));
}
