import { test } from "node:test";
import assert from "node:assert/strict";
import { dateRange, hoursTable, previousRange, rangeStats } from "../lib/stats.ts";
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

test("ยังไม่บันทึก: นับเฉพาะรอบที่จบหลัง MC เริ่มใช้แอป · MC ที่ยังไม่เคยเข้าใช้ไม่นับ", async () => {
  const { teamStats, rangeStats } = await import("../lib/stats.ts");
  const { markBeforeStart, needsReport, startAbs } = await import("../lib/live-report.ts");
  const now = dayIndex("2026-12-05") * 1440;
  // h1 เริ่มใช้แอป 2 ธ.ค. 10:30 เวลาไทย (03:30 UTC)
  const starts = new Map([["h1", startAbs("2026-12-02T03:30:00Z")]]);
  assert.equal(starts.get("h1"), dayIndex("2026-12-02") * 1440 + 630);
  const raw = [
    s("old", "2026-12-01"), // ก่อนเริ่มใช้ → ไม่ต้องบันทึก
    s("new", "2026-12-03"), // หลังเริ่มใช้ → ยังไม่บันทึก
    s("rec", "2026-12-01", { report: { status: "DONE" } }), // บันทึกแล้ว นับตามปกติ
    s("h2", "2026-12-03", { hostId: "h2" }), // h2 ยังไม่เคยเข้าใช้
  ];
  const list = markBeforeStart(raw, starts);
  assert.deepEqual(list.filter((x) => needsReport(x, now)).map((x) => x.id), ["new"]);
  const t = teamStats(list, "2026-12-01", "2026-12-07", now);
  assert.equal(t.unrecorded, 1);
  assert.equal(t.recorded, 1);
  assert.equal(rangeStats(list, "2026-12-01", "2026-12-07", now).unrecorded, 1);
  // ยังโหลดเวลาเริ่มใช้ไม่ได้ → ไม่เตือนเลย
  assert.equal(markBeforeStart(raw, null).filter((x) => needsReport(x, now)).length, 0);
});

test("stats: รายการเบื้องหลังการ์ดสรุปผลงานทีม ตรงกับตัวเลขในการ์ด", async () => {
  const { teamStats, teamRows } = await import("../lib/stats.ts");
  const list = [
    s("a", "2026-12-01", { report: { status: "DONE" } }),
    s("b", "2026-12-01", { startTime: "13:00", endTime: "15:00", report: { status: "PARTIAL" } }),
    s("c", "2026-12-02"),
    s("d", "2026-12-02", { beforeStart: true }),
    s("e", "2026-12-02", { status: "CANCELLED" }),
    s("f", "2026-12-09"),
    s("g", "2026-11-30"),
  ];
  const nowAbs = dayIndex("2026-12-03") * 1440;
  const st = teamStats(list, "2026-12-01", "2026-12-31", nowAbs);
  const rows = (k: any) => teamRows(list, "2026-12-01", "2026-12-31", nowAbs, k).map((x: any) => x.id);
  assert.deepEqual(rows("count"), ["f", "c", "d", "b", "a"]);
  assert.equal(rows("count").length, st.count);
  assert.deepEqual(rows("partial"), ["b"]);
  assert.equal(rows("partial").length, st.partial);
  assert.deepEqual(rows("unrecorded"), ["c"]);
  assert.equal(rows("unrecorded").length, st.unrecorded);
});

test("รายงานตาม MC: ส่งต่อ = ยกเลิกของเจ้าของรอบ ชั่วโมงเป็นของคนไลฟ์แทน · ตามร้าน 1 รอบนับครั้งเดียว", () => {
  const list = [s("a", "2026-12-01"), s("b", "2026-12-02", { hostId: "h2", origHostId: "h1", endTime: "14:00" }), s("c", "2026-12-03", { status: "CANCELLED" })];
  const by = new Map(hoursTable(list, "host").map((r) => [r.key, [r.count, r.minutes, r.cancelled]]));
  assert.deepEqual(by.get("h1"), [1, 120, 3]);  // ไลฟ์เอง a · ส่งต่อ b (4 ชม. = 2 รอบ) + ยกเลิก c
  assert.deepEqual(by.get("h2"), [2, 240, 0]);
  assert.deepEqual(hoursTable(list, "shop").map((r) => [r.count, r.minutes, r.cancelled]), [[3, 360, 1]]);
});
