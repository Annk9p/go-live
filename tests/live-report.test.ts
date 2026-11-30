import { test } from "node:test";
import assert from "node:assert/strict";
import { applyReports, canRecord, needsReport, toPayload, validateReport, type LiveReport, type ReportInput } from "../lib/live-report.ts";
import { detectConflicts } from "../lib/conflicts.ts";
import { dayIndex } from "../lib/time.ts";

const sch = (id: string, hostId: string, date = "2026-11-20", startTime = "10:00", endTime = "12:00"): any =>
  ({ id, date, startTime, endTime, platform: "SHOPEE", shopId: "s1", shopName: "EloopTH", hostId, hostName: hostId, status: "SCHEDULED" });
const rep = (scheduleId: string, status: LiveReport["status"], liveHostId: string, extra: Partial<LiveReport> = {}): LiveReport => ({
  scheduleId, platform: "SHOPEE", shopId: "s1", shopName: "EloopTH", date: "2026-11-20", startTime: "10:00", endTime: "12:00",
  hostId: "h1", hostName: "h1", status, liveHostId, liveHostName: liveHostId, actualStart: null, actualEnd: null, sales: null, note: "",
  recordedBy: "h1", recordedByName: "h1", updatedAt: "2026-11-20T05:00:00Z", ...extra,
});
const input = (p: Partial<ReportInput>): ReportInput => ({ status: "DONE", liveHostId: "h1", actualStart: "10:00", actualEnd: "12:00", sales: "1000", note: "", ...p });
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
