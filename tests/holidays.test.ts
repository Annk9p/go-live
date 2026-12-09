import { test } from "node:test";
import assert from "node:assert/strict";
import { appliesTo, holidayDates, holidayDays, validHoliday, type Holiday } from "../lib/holidays.ts";
import { commissionFor, DEFAULT_CONFIG, DEFAULT_SCHEDULE, isInWorkHours, workHoursReason } from "../lib/commission.ts";

const H = (x: Partial<Holiday>): Holiday => ({ id: "1", from: "2026-12-31", to: "2026-12-31", name: "วันสิ้นปี", hostIds: [], ...x });

test("วันหยุดพิเศษ: ช่วงวันที่ 1–31 วัน · ชื่อ 1–60 ตัว · วันสุดท้ายไม่ก่อนวันแรก", () => {
  assert.equal(validHoliday(H({})), true);
  assert.equal(validHoliday(H({ from: "2026-04-13", to: "2026-04-15" })), true);
  assert.equal(holidayDays(H({ from: "2026-04-13", to: "2026-04-15" })), 3);
  assert.equal(validHoliday(H({ from: "2026-12-31", to: "2026-12-30" })), false);
  assert.equal(validHoliday(H({ from: "2026-01-01", to: "2026-02-01" })), false); // 32 วัน
  assert.equal(validHoliday(H({ from: "2026-01-01", to: "2026-01-31" })), true); // 31 วัน
  assert.equal(validHoliday(H({ name: "  " })), false);
  assert.equal(validHoliday(H({ name: "ก".repeat(61) })), false);
  assert.equal(validHoliday(H({ from: "2026-13-01" })), false);
});

test("วันหยุดของ MC: ทุกคน (hostIds ว่าง) หรือเฉพาะคนที่เลือก · ช่วงวันที่ขยายเป็นรายวัน", () => {
  const list = [H({ id: "a" }), H({ id: "b", from: "2027-01-02", to: "2027-01-03", name: "ลา", hostIds: ["host_a"] })];
  assert.equal(appliesTo(list[1], "host_a"), true);
  assert.equal(appliesTo(list[1], "host_b"), false);
  assert.deepEqual([...holidayDates(list, "host_a").keys()], ["2026-12-31", "2027-01-02", "2027-01-03"]);
  assert.deepEqual([...holidayDates(list, "host_b").keys()], ["2026-12-31"]);
  assert.deepEqual([...holidayDates(list).keys()], ["2026-12-31"]); // ไม่ระบุ MC = เฉพาะวันหยุดของทุกคน
});

test("รอบที่เริ่มในวันหยุดพิเศษ = นอกเวลา · วันอื่นไม่เปลี่ยน · อัตรา % เดิม", () => {
  const off = holidayDates([H({})], "host_a");
  const sched = { ...DEFAULT_SCHEDULE, off };
  // 31 ธ.ค. 2026 = วันพฤหัส · 10:00 ปกติอยู่ในเวลา
  assert.equal(isInWorkHours("2026-12-31", "10:00", DEFAULT_SCHEDULE), true);
  assert.equal(workHoursReason("2026-12-31", "10:00", sched), "HOLIDAY");
  assert.equal(isInWorkHours("2026-12-30", "10:00", sched), true);
  assert.equal(workHoursReason("2027-01-02", "10:00", sched), "DAY_OFF"); // เสาร์ = วันหยุดปกติก่อน
  const slot = { platform: "TIKTOK" as const, date: "2026-12-31", startTime: "10:00", endTime: "12:00" };
  assert.equal(commissionFor(slot, 10000, "INTERNAL", DEFAULT_CONFIG, DEFAULT_SCHEDULE)!.rate, 1);
  assert.equal(commissionFor(slot, 10000, "INTERNAL", DEFAULT_CONFIG, sched)!.rate, 3);
  assert.equal(commissionFor(slot, 25000, "INTERNAL", DEFAULT_CONFIG, sched)!.rate, 4); // ขั้นยอดนอกเวลาเดิม
});
