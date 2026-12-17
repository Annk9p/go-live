import { test } from "node:test";
import assert from "node:assert/strict";
import { applyReports, canRecord, liveHostOf, countedMinutes, fromRow, needsReport, requiredMinutes, toPayload, validateReport, type LiveReport, type ReportInput, type ReportRow } from "../lib/live-report.ts";
import { detectConflicts } from "../lib/conflicts.ts";
import { dayIndex } from "../lib/time.ts";

const sch = (id: string, hostId: string, date = "2026-11-20", startTime = "10:00", endTime = "12:00"): any =>
  ({ id, date, startTime, endTime, platform: "SHOPEE", shopId: "s1", shopName: "EloopTH", hostId, hostName: hostId, status: "SCHEDULED" });
const rep = (scheduleId: string, status: LiveReport["status"], liveHostId: string, extra: Partial<LiveReport> = {}): LiveReport => ({
  scheduleId, platform: "SHOPEE", shopId: "s1", shopName: "EloopTH", date: "2026-11-20", startTime: "10:00", endTime: "12:00",
  hostId: "h1", hostName: "h1", status, liveHostId, liveHostName: liveHostId, actualStart: null, actualEnd: null, sales: null, note: "",
  recordedBy: "h1", recordedByName: "h1", updatedAt: "2026-11-20T05:00:00Z", ...extra,
});
const input = (p: Partial<ReportInput>): ReportInput => ({ status: "DONE", liveHostId: "h1", actualStart: "10:00", actualEnd: "12:00", sales: "1000", note: "", reliveMin1: "", reliveMin2: "", sales1: "", sales2: "", ...p });
const at = (date: string, hhmm: string) => dayIndex(date) * 1440 + Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

test("report: ยกเลิก → สถานะ CANCELLED", () => {
  const [s] = applyReports([sch("a", "h1")], new Map([["a", rep("a", "CANCELLED", "h1")]]));
  assert.equal(s.status, "CANCELLED");
  assert.equal(s.hostId, "h1");
});

test("report: ส่งต่อ → รอบย้ายไปอยู่กับคนที่ไลฟ์แทน และตรวจเวลาซ้อนตามคนจริง", () => {
  const list = applyReports([sch("a", "h1"), sch("b", "h2", "2026-11-20", "11:00", "13:00")], new Map([["a", rep("a", "HANDOVER", "h2")]]));
  assert.equal(list[0].hostId, "h2");
  assert.equal(list[0].origHostId, "h1");
  assert.equal(detectConflicts(list).pairs.length > 0, true); // h2 มี 2 รอบซ้อนกันแล้ว
});

test("report: สิทธิ์บันทึก = แอดมิน / เจ้าของรอบ / คนที่รับไลฟ์แทน", () => {
  assert.equal(canRecord({ id: "h1", role: "EMPLOYEE" }, "h1"), true);
  assert.equal(canRecord({ id: "h2", role: "EMPLOYEE" }, "h1"), false);
  assert.equal(canRecord({ id: "h2", role: "EMPLOYEE" }, "h1", { liveHostId: "h2" }), true);
  assert.equal(canRecord({ id: "x", role: "ADMIN" }, "h1"), true);
  // รับไลฟ์แทน (กดรับคำขอ / จอง Slot ว่าง) ก่อนมีบันทึก
  assert.equal(canRecord({ id: "h3", role: "EMPLOYEE" }, "h1", null, "h3"), true);
  assert.equal(canRecord({ id: "h4", role: "EMPLOYEE" }, "h1", null, "h3"), false);
});

test("report: คนไลฟ์จริง = คนรับไลฟ์แทน → ตามบันทึก → เจ้าของรอบ", () => {
  const base = { hostId: "h3", origHostId: "h1" };
  const accepted = { cancelKind: "HANDOVER", handoverStatus: "ACCEPTED", handoverTo: "h3", handoverToName: "C" } as never;
  assert.equal(liveHostOf({ ...base, action: accepted }), "h3");
  // บันทึกเก่าที่ลงชื่อเจ้าของเดิมผิด → บันทึกใหม่เป็นคนรับแทน
  assert.equal(liveHostOf({ ...base, action: accepted, report: { liveHostId: "h1" } as never }), "h3");
  assert.equal(liveHostOf({ hostId: "h1", report: { liveHostId: "h2" } as never }), "h2");
  assert.equal(liveHostOf({ hostId: "h1" }), "h1");
});

test("report: ตรวจฟอร์ม", () => {
  const s = sch("a", "h1");
  const after = at("2026-11-20", "13:00"), before = at("2026-11-20", "09:00");
  assert.deepEqual(validateReport(s, input({}), after), {});
  assert.ok(validateReport(s, input({}), before).status, "ยังไม่ถึงเวลา บันทึกยอดไม่ได้");
  assert.deepEqual(validateReport(s, input({ status: "HANDOVER", liveHostId: "h2", sales: "" }), before), {}, "ส่งต่อล่วงหน้าได้");
  assert.ok(validateReport(s, input({ status: "HANDOVER", liveHostId: "h1" }), before).liveHostId);
  assert.ok(validateReport(s, input({ sales: "" }), after).sales);
  assert.ok(validateReport(s, input({ sales: "12a" }), after).sales);
  assert.deepEqual(validateReport(s, input({ sales: "12,500.50" }), after), {});
  assert.ok(validateReport(s, input({ status: "CANCELLED" }), after).note, "ยกเลิกต้องมีเหตุผล");
  assert.ok(validateReport(s, input({ status: "PARTIAL", note: "เน็ตหลุด", actualEnd: "10:00" }), after).actualEnd);
});

test("report: รอบที่จบแล้วและยังไม่บันทึก", () => {
  const s = sch("a", "h1");
  assert.equal(needsReport(s, at("2026-11-20", "12:00")), true);
  assert.equal(needsReport(s, at("2026-11-20", "11:59")), false);
  assert.equal(needsReport({ ...s, report: rep("a", "DONE", "h1") }, at("2026-11-21", "00:00")), false);
});

test("report: payload ใช้เจ้าของรอบตามชีต แม้รอบถูกส่งต่อแล้ว · ยกเลิกไม่ส่งยอด", () => {
  const [s] = applyReports([sch("a", "h1")], new Map([["a", rep("a", "HANDOVER", "h2")]]));
  const p = toPayload(s, input({ liveHostId: "h2", sales: "1,250" }), "h2");
  assert.equal(p.host_id, "h1");
  assert.equal(p.live_host_id, "h2");
  assert.equal(p.sales, 1250);
  assert.equal(toPayload(s, input({ status: "CANCELLED", note: "x" }), "h2").sales, null);
});

test("minimum time: 1:50 per every 2 hours of slot, admin can change it", () => {
  assert.equal(requiredMinutes(120), 110);
  assert.equal(requiredMinutes(240), 220);
  assert.equal(requiredMinutes(180), 165);
  assert.equal(requiredMinutes(120, { minPer2h: 100, graceStart: 10, graceEnd: 10 }), 100);
});

test("partial: may start up to 10 min early / end up to 10 min late; those minutes count", () => {
  const s = sch("a", "h1"); // 10:00–12:00
  const after = at("2026-11-20", "13:00");
  const partial = (actualStart: string, actualEnd: string) => validateReport(s, input({ status: "PARTIAL", note: "เน็ตหลุด", actualStart, actualEnd }), after);
  assert.deepEqual(partial("09:50", "11:30"), {});
  assert.ok(partial("09:49", "11:30").actualStart, "ก่อนเวลาเกิน 10 นาที");
  assert.ok(partial("10:30", "12:11").actualEnd, "ลงช้าเกิน 10 นาที");
  assert.ok(partial("09:55", "11:45").status, "1:50 ถึงขั้นต่ำแล้ว ต้องเลือกครบเวลา");
  assert.deepEqual(partial("10:00", "11:49"), {});
  assert.ok(validateReport(s, input({ status: "PARTIAL", note: "x", actualStart: "09:40", actualEnd: "11:00" }), after, { minPer2h: 110, graceStart: 20, graceEnd: 10 }).actualStart === undefined, "แอดมินขยายเป็น 20 นาที");
  const split = { minPer2h: 110, graceStart: 5, graceEnd: 15 };
  assert.ok(validateReport(s, input({ status: "PARTIAL", note: "x", actualStart: "09:54", actualEnd: "11:00" }), after, split).actualStart, "ขึ้นก่อนได้แค่ 5 นาที");
  assert.ok(validateReport(s, input({ status: "PARTIAL", note: "x", actualStart: "10:30", actualEnd: "12:15" }), after, split).actualEnd === undefined, "ลงช้าได้ 15 นาที");
  assert.ok(validateReport(s, input({ status: "PARTIAL", note: "x", actualStart: "10:30", actualEnd: "12:16" }), after, split).actualEnd, "ลงช้าเกิน 15 นาที");
  assert.equal(countedMinutes(s, { status: "PARTIAL", actualStart: "09:52", actualEnd: "11:30" }), 98);
  assert.equal(countedMinutes(s, { status: "DONE", actualStart: null, actualEnd: null }), 120);
});

test("partial handles slots that cross midnight", () => {
  const s = sch("n", "h1", "2026-11-20", "23:00", "01:00");
  const after = at("2026-11-21", "02:00");
  assert.deepEqual(validateReport(s, input({ status: "PARTIAL", note: "x", actualStart: "22:55", actualEnd: "00:30" }), after), {});
  assert.ok(validateReport(s, input({ status: "PARTIAL", note: "x", actualStart: "23:00", actualEnd: "01:15" }), after).actualEnd);
  assert.equal(countedMinutes(s, { status: "PARTIAL", actualStart: "22:55", actualEnd: "00:30" }), 95);
});

test("relive: two rounds with minutes and sales each; total is checked against the minimum", () => {
  const s = sch("a", "h1");
  const after = at("2026-11-20", "13:00");
  const relive = (p: Partial<ReportInput>) => validateReport(s, input({ status: "RELIVE", sales: "", reliveMin1: "60", reliveMin2: "55", sales1: "1,000", sales2: "500", ...p }), after);
  assert.deepEqual(relive({}), {}, "60+55 = 115 ≥ 110 ไม่ต้องมีเหตุผล");
  assert.ok(relive({ reliveMin2: "40" }).note, "100 < 110 ต้องใส่เหตุผล");
  assert.deepEqual(relive({ reliveMin2: "40", note: "ไฟดับ" }), {});
  assert.ok(relive({ reliveMin1: "0" }).reliveMin1);
  assert.ok(relive({ reliveMin1: "100", reliveMin2: "50" }).reliveMin2, "เกิน slot + 2×10 นาที");
  assert.ok(relive({ sales2: "" }).sales2);
  const p = toPayload(s, input({ status: "RELIVE", sales: "", reliveMin1: "60", reliveMin2: "55", sales1: "1,000", sales2: "500.50" }), "h1");
  assert.equal(p.sales, 1500.5);
  assert.deepEqual([p.relive_min1, p.relive_min2, p.relive_sales1, p.relive_sales2], [60, 55, 1000, 500.5]);
  assert.equal(toPayload(s, input({}), "h1").relive_min1, null);
  assert.equal(countedMinutes(s, { status: "RELIVE", actualStart: null, actualEnd: null, reliveMin1: 60, reliveMin2: 55 }), 115);
});

test("relive fields come back from the database row", () => {
  const row = { schedule_id: "a", platform: "SHOPEE", shop_id: "s", shop_name: "S", date: "2026-11-20", start_time: "10:00", end_time: "12:00",
    host_id: "h1", host_name: "h1", status: "RELIVE", live_host_id: "h1", live_host_name: "h1", actual_start: null, actual_end: null,
    sales: "1500.50", note: "", recorded_by: "h1", recorded_by_name: "h1", updated_at: "x", relive_min1: 60, relive_min2: 55, relive_sales1: "1000", relive_sales2: "500.5" } as ReportRow;
  const r = fromRow(row);
  assert.deepEqual([r.reliveMin1, r.reliveMin2, r.reliveSales1, r.reliveSales2, r.sales], [60, 55, 1000, 500.5, 1500.5]);
});
