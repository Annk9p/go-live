import { test } from "node:test";
import assert from "node:assert/strict";
import { dateRange, previousRange, rangeStats } from "../lib/stats.ts";
import { dayIndex } from "../lib/time.ts";

const s = (id: string, date: string, extra: any = {}): any => ({ id, date, startTime: "10:00", endTime: "12:00", platform: "SHOPEE", shopId: "s1", hostId: "h1", status: "SCHEDULED", ...extra });

test("stats: ช่วงวันที่รวมหัวท้าย และช่วงก่อนหน้ายาวเท่ากัน", () => {
  assert.deepEqual(dateRange("2026-11-29", "2026-12-02"), ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
  assert.deepEqual(previousRange("2026-12-01", "2026-12-07"), ["2026-11-24", "2026-11-30"]);
});

test("stats: นับเฉพาะในช่วง · ยอดขายรวมเฉพาะรอบที่มียอด · ยกเลิกไม่นับชั่วโมง", () => {
  const list = [
    s("a", "2026-11-30"),
    s("b", "2026-12-01", { report: { sales: 1000 } }),
    s("c", "2026-12-02", { report: { sales: 500.5 } }),
    s("d", "2026-12-02", { status: "CANCELLED" }),
    s("e", "2026-12-05"),
  ];
  const now = dayIndex("2026-12-03") * 1440;
  const r = rangeStats(list, "2026-12-01", "2026-12-04", now);
  assert.equal(r.count, 2);
  assert.equal(r.minutes, 240);
  assert.equal(r.cancelled, 1);
  assert.equal(r.sales, 1500.5);
  assert.equal(r.salesN, 2);
  assert.deepEqual(r.salesByDay, [1000, 500.5, 0, 0]);
  assert.equal(r.byShop.get("s1")!.sales, 1500.5);
  const r2 = rangeStats(list, "2026-11-30", "2026-11-30", now);
  assert.equal(r2.unrecorded, 1, "รอบที่จบแล้วแต่ไม่มีบันทึก");
});
