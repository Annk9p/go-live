// สรุปตัวเลขสำหรับ Dashboard / รายงาน / สรุปผลงาน
import type { Schedule } from "./types.ts";
import { absInterval, addDays, dayIndex, daysInMonth, durationMinutes, fromDayIndex } from "./time.ts";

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
    if (s.status === "CANCELLED") { st.cancelled++; continue; }
    const m = durationMinutes(s);
    st.count++; st.minutes += m;
    if (s.status === "DONE") st.done++;
    shops.add(s.shopId);
    st.byPlatform.set(s.platform, (st.byPlatform.get(s.platform) ?? 0) + m);
    const sh = st.byShop.get(s.shopId) ?? { count: 0, minutes: 0 }; sh.count++; sh.minutes += m; st.byShop.set(s.shopId, sh);
    const h = st.byHost.get(s.hostId) ?? { count: 0, minutes: 0 }; h.count++; h.minutes += m; st.byHost.set(s.hostId, h);
    st.byDay[Number(s.date.slice(8)) - 1] += m;
  }
  st.shops = shops.size;
  return st;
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
    if (s.status === "CANCELLED") { st.cancelled++; continue; }
    const m = durationMinutes(s);
    st.count++; st.minutes += m;
    if (s.status === "DONE") st.done++;
    st.byPlatform.set(s.platform, (st.byPlatform.get(s.platform) ?? 0) + m);
    const sh = st.byShop.get(s.shopId) ?? { count: 0, minutes: 0, sales: 0, salesN: 0 };
    sh.count++; sh.minutes += m;
    st.byDay[i] += m;
    const sales = s.report?.sales;
    if (sales != null) { st.sales += sales; st.salesN++; sh.sales += sales; sh.salesN++; st.salesByDay[i] += sales; }
    else if (!s.report && nowAbs != null && absInterval(s)[1] <= nowAbs) st.unrecorded++;
    st.byShop.set(s.shopId, sh);
  }
  return st;
}
