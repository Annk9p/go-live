import { test } from "node:test";
import assert from "node:assert/strict";
import { commissionFor, DEFAULT_COMMISSION, effectiveRate, isInHours, parseClock, toCommissionDefaults, validRate, validSetting } from "../lib/commission.ts";

const d = DEFAULT_COMMISSION; // 3% ทุกค่า · 09:00–18:00

test("ค่าเริ่มต้น 3% เมื่อยังไม่ได้ตั้งรายคน", () => {
  const r = effectiveRate(null, d);
  assert.deepEqual(r, { type: "INTERNAL", rateIn: 3, rateOut: 3 });
  assert.deepEqual(commissionFor("10:00", 12500, r, d), { rate: 3, inHours: true, amount: 375 });
});

test("ใช้เวลาเริ่ม slot ตัดสินในเวลา / นอกเวลา", () => {
  assert.equal(isInHours("09:00", d), true);
  assert.equal(isInHours("17:00", d), true);  // 17:00–19:00 → ในเวลาทั้ง slot
  assert.equal(isInHours("18:00", d), false); // เวลาจบงานไม่นับเป็นในเวลา
  assert.equal(isInHours("08:59", d), false);
  assert.equal(isInHours("23:00", d), false);
});

test("เวลาทำงานข้ามเที่ยงคืน และเริ่ม = จบ", () => {
  const night = { ...d, workStart: 1320, workEnd: 360 }; // 22:00–06:00
  assert.equal(isInHours("23:30", night), true);
  assert.equal(isInHours("02:00", night), true);
  assert.equal(isInHours("12:00", night), false);
  assert.equal(isInHours("12:00", { ...d, workStart: 600, workEnd: 600 }), true);
});

test("ค่าเริ่มต้นตามประเภท และ % รายคนทับค่าเริ่มต้น", () => {
  const dd = { ...d, internalIn: 2, internalOut: 4, freelanceIn: 5, freelanceOut: 8 };
  assert.deepEqual(effectiveRate({ type: "FREELANCE", rateIn: null, rateOut: null }, dd), { type: "FREELANCE", rateIn: 5, rateOut: 8 });
  assert.deepEqual(effectiveRate({ type: "FREELANCE", rateIn: 6.5, rateOut: null }, dd), { type: "FREELANCE", rateIn: 6.5, rateOut: 8 });
  const free = effectiveRate({ type: "FREELANCE", rateIn: null, rateOut: null }, dd);
  assert.deepEqual(commissionFor("20:00", 10000, free, dd), { rate: 8, inHours: false, amount: 800 });
  const inner = effectiveRate({ type: "INTERNAL", rateIn: null, rateOut: null }, dd);
  assert.deepEqual(commissionFor("20:00", 10000, inner, dd), { rate: 4, inHours: false, amount: 400 });
});

test("ปัดทศนิยม 2 ตำแหน่ง · ยอดว่าง = ไม่มีค่าคอม · ยอด 0 = 0", () => {
  const r = { type: "INTERNAL" as const, rateIn: 2.5, rateOut: 3 };
  assert.equal(commissionFor("10:00", 1234.57, r, d)!.amount, 30.86);
  assert.equal(commissionFor("10:00", null, r, d), null);
  assert.equal(commissionFor("10:00", 0, r, d)!.amount, 0);
});

test("ตรวจค่าที่แอดมินกรอก", () => {
  assert.equal(validRate(3), true);
  assert.equal(validRate(2.55), true);
  assert.equal(validRate(2.555), false);
  assert.equal(validRate(-1), false);
  assert.equal(validRate(51), false);
  assert.equal(validSetting("workStart", 540), true);
  assert.equal(validSetting("workStart", 540.5), false);
  assert.equal(validSetting("workEnd", 1440), false);
  assert.equal(parseClock("09:30"), 570);
  assert.ok(Number.isNaN(parseClock("9.30")));
});

test("อ่านค่าจาก gl_settings · ค่าผิด/ไม่มี = ค่าเริ่มต้น", () => {
  const x = toCommissionDefaults({ "commission.freelance_in": 5, "commission.work_start": 600, "commission.internal_in": 99, "report.grace_min": 10 });
  assert.equal(x.freelanceIn, 5);
  assert.equal(x.workStart, 600);
  assert.equal(x.internalIn, 3);
  assert.equal(x.workEnd, 1080);
});
