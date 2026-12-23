import { test } from "node:test";
import assert from "node:assert/strict";
import { dayIndex, roundsOf, sumRounds } from "../lib/time.ts";
import { monthStats, rangeStats, teamStats } from "../lib/stats.ts";
import { mcHomeOverview } from "../lib/mc-home.ts";
import { hostTotals } from "../lib/app-schedule.ts";
import { performance } from "../lib/performance.ts";
import { DEFAULT_SCHEDULE } from "../lib/commission.ts";

const s = (id: string, startTime: string, endTime: string, extra: any = {}): any => ({
  id, date: "2026-12-01", startTime, endTime, platform: "SHOPEE", shopId: "s1", shopName: "Shop", hostId: "me", hostName: "ME", status: "SCHEDULED", ...extra });

test("นับรอบตามชั่วโมง: 1–3 ชม. = 1 · 4 ชม. = 2 · ยาวกว่านั้นทุก 2 ชม. = 1 · ข้ามเที่ยงคืนได้", () => {
  const of = (a: string, b: string) => roundsOf(s("x", a, b));
  assert.deepEqual([of("10:00", "11:00"), of("10:00", "12:00"), of("10:00", "13:00"), of("10:00", "14:00"), of("10:00", "15:00"), of("10:00", "16:00"), of("10:00", "18:00")], [1, 1, 1, 2, 2, 3, 4]);
  assert.deepEqual([of("10:00", "10:30"), of("10:00", "13:59"), of("22:00", "02:00"), of("22:00", "00:00")], [1, 1, 2, 1]);
  // 1 ชม. ที่ไม่ต่อกัน นับแยก
  assert.equal(sumRounds([s("a", "10:00", "11:00"), s("b", "13:00", "14:00")]), 2);
  assert.equal(sumRounds([]), 0);
});

test("ทุกหน้าใช้กติกาเดียวกัน: 2 + 4 + 1 ชม. = 4 รอบ · 7 ชม. (ชั่วโมงไม่เปลี่ยน)", () => {
  const list = [s("a", "08:00", "10:00"), s("b", "12:00", "16:00"), s("c", "18:00", "19:00"), s("d", "20:00", "00:00", { status: "CANCELLED" })];
  const now = dayIndex("2026-12-02") * 1440;
  const m = monthStats(list, "2026-12");
  assert.deepEqual([m.count, m.minutes, m.cancelled, m.byHost.get("me")!.count, m.byShop.get("s1")!.count], [4, 420, 2, 4, 4]);
  const r = rangeStats(list, "2026-12-01", "2026-12-31", now);
  assert.deepEqual([r.count, r.minutes, r.unrecorded], [4, 420, 4]);
  const t = teamStats(list, "2026-12-01", "2026-12-31", now);
  assert.deepEqual([t.count, t.ended, t.unrecorded, t.minutes], [4, 4, 4, 420]);
  const h = mcHomeOverview(list, "2026-12-01", dayIndex("2026-12-01") * 1440 + 17 * 60);
  assert.deepEqual([h.total, h.completed, h.waiting], [4, 3, 1]);
  const p = hostTotals(list.slice(0, 3))[0];
  assert.deepEqual([p.rounds, p.minutes], [4, 420]);
  const perf = performance(list, { meId: "me", month: "2026-12", sched: DEFAULT_SCHEDULE, nowAbs: now, platform: "ALL", workTime: "ALL" });
  assert.deepEqual([perf.totals.count, perf.totals.minutes, perf.unrecorded, perf.base], [4, 420, 4, 4]);
  assert.equal(perf.inHours.count + perf.outHours.count, perf.totals.count);
});
