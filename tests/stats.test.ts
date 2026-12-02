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

test("teamStats: รวมรอบ/ชั่วโมงต่อ MC และ % ไลฟ์ไม่ครบจากรอบที่บันทึกแล้ว", async () => {
  const { teamStats, partialRate } = await import("../lib/stats.ts");
  const now = dayIndex("2026-12-03") * 1440;
  const list = [
    s("a", "2026-12-01", { report: { status: "DONE" } }),
    s("b", "2026-12-01", { report: { status: "PARTIAL" } }),
    s("c", "2026-12-02"), // จบแล้ว ยังไม่บันทึก
    s("d", "2026-12-02", { hostId: "h2", status: "CANCELLED" }), // ยกเลิก ไม่นับ
    s("e", "2026-12-05", { hostId: "h2" }), // ยังไม่ถึงเวลา
  ];
  const t = teamStats(list, "2026-12-01", "2026-12-07", now);
  assert.equal(t.count, 4);
  assert.equal(t.minutes, 480);
  assert.equal(t.hosts, 2);
  const h1 = t.byHost.get("h1")!;
  assert.deepEqual([h1.count, h1.recorded, h1.partial, h1.unrecorded], [3, 2, 1, 1]);
  assert.equal(partialRate(h1), 50);
  assert.equal(partialRate(t.byHost.get("h2")!), null);
});
