import { test } from "node:test";
import assert from "node:assert/strict";
import { bonusEligible, commissionFor, configToSettings, DEFAULT_CONFIG, DEFAULT_SCHEDULE, inBonusWindow, isInWorkHours, parseClock, ruleKey, toConfig, validSchedule, validValue, workHoursReason, type WorkSchedule } from "../lib/commission.ts";

const c = DEFAULT_CONFIG; // โบนัส 08:00–00:00
const MON = "2026-12-07", SAT = "2026-12-12", SUN = "2026-12-13";
// ค่าเริ่มต้นของ MC: จันทร์–ศุกร์ 08:00–16:00
const tt = (start: string, end: string, date = MON) => ({ platform: "TIKTOK" as const, date, startTime: start, endTime: end });
const sp = (start: string, end: string, date = MON) => ({ platform: "SHOPEE" as const, date, startTime: start, endTime: end });
const D = DEFAULT_SCHEDULE;
const monFri: WorkSchedule = { days: "MON_FRI", start: 480, end: 960 };
const monSat: WorkSchedule = { days: "MON_SAT", start: 480, end: 960 };

test("TikTok MC ใน: ในเวลา 1% · นอกเวลา 3% · นอกเวลายอด ≥ 20,000 = 4% ทั้งยอด", () => {
  assert.deepEqual(commissionFor(tt("10:00", "12:00"), 50000, "INTERNAL", c), { rate: 1, baseRate: 1, bonus: 0, inHours: true, tier: false, amount: 500 });
  assert.equal(commissionFor(tt("20:00", "22:00"), 19999, "INTERNAL", c)!.rate, 3);
  const hi = commissionFor(tt("20:00", "22:00"), 20000, "INTERNAL", c)!;
  assert.equal(hi.rate, 4);
  assert.equal(hi.tier, true);
  assert.equal(hi.amount, 800);
});

test("TikTok MC นอก: 3% ทุกช่วงเวลา ไม่มีขั้นยอด", () => {
  assert.equal(commissionFor(tt("10:00", "12:00"), 30000, "FREELANCE", c)!.rate, 3);
  assert.equal(commissionFor(tt("20:00", "22:00"), 30000, "FREELANCE", c)!.rate, 3);
});

test("Shopee: MC ใน ในเวลา 1% / นอกเวลา 3% ไม่มีขั้นยอด · MC นอก 3% · ไม่มีค่าคอมพิเศษ", () => {
  assert.equal(commissionFor(sp("10:00", "12:00"), 30000, "INTERNAL", c)!.rate, 1);
  assert.equal(commissionFor(sp("20:00", "22:00"), 30000, "INTERNAL", c)!.rate, 3);
  assert.equal(commissionFor(sp("10:00", "12:00"), 30000, "FREELANCE", c)!.rate, 3);
  assert.equal(bonusEligible(sp("10:00", "12:00"), c), false);
  assert.equal(commissionFor(sp("10:00", "12:00"), 10000, "INTERNAL", c, D, true)!.rate, 1);
});

test("ค่าคอมพิเศษ +0.5% นับเมื่ออนุมัติแล้ว · ได้ทั้ง MC ใน และ MC นอก", () => {
  assert.equal(commissionFor(tt("10:00", "12:00"), 10000, "INTERNAL", c, D, false)!.rate, 1);
  const a = commissionFor(tt("10:00", "12:00"), 10000, "INTERNAL", c, D, true)!;
  assert.deepEqual([a.baseRate, a.bonus, a.rate, a.amount], [1, 0.5, 1.5, 150]);
  assert.equal(commissionFor(tt("20:00", "22:00"), 10000, "INTERNAL", c, D, true)!.rate, 3.5);
  assert.equal(commissionFor(tt("20:00", "22:00"), 25000, "INTERNAL", c, D, true)!.rate, 4.5);
  assert.equal(commissionFor(tt("20:00", "22:00"), 10000, "FREELANCE", c, D, true)!.rate, 3.5);
});

test("ค่าคอมพิเศษเฉพาะ slot ที่อยู่ใน 08:00–00:00 ทั้ง slot", () => {
  assert.equal(inBonusWindow("08:00", "10:00", c), true);
  assert.equal(inBonusWindow("22:00", "00:00", c), true);
  assert.equal(inBonusWindow("06:00", "08:00", c), false);
  assert.equal(inBonusWindow("07:00", "09:00", c), false);
  assert.equal(inBonusWindow("23:00", "01:00", c), false);
  assert.equal(inBonusWindow("00:00", "02:00", c), false);
  assert.equal(commissionFor(tt("06:00", "08:00"), 10000, "INTERNAL", c, D, true)!.bonus, 0);
});

test("เวลาทำงานรายคน: ตัวอย่างตามข้อกำหนด (จ–ศ และ จ–ส)", () => {
  // MC จ–ศ ไลฟ์วันเสาร์ 10:00 = นอกเวลา · MC จ–ส ไลฟ์วันเสาร์ 10:00 = ในเวลา
  assert.equal(workHoursReason(SAT, "10:00", monFri), "DAY_OFF");
  assert.equal(isInWorkHours(SAT, "10:00", monSat), true);
  // วันอาทิตย์ = วันหยุดทั้งสองกลุ่ม
  assert.equal(workHoursReason(SUN, "10:00", monFri), "DAY_OFF");
  assert.equal(workHoursReason(SUN, "10:00", monSat), "DAY_OFF");
  // วันทำงาน: 06:00 นอก · 08:00 ใน · 14:00 ใน · 15:59 ใน · 16:00 นอก (ทั้งสองกลุ่ม)
  for (const s of [monFri, monSat]) {
    assert.equal(workHoursReason(MON, "06:00", s), "BEFORE");
    assert.equal(workHoursReason(MON, "07:59", s), "BEFORE");
    assert.equal(workHoursReason(MON, "08:00", s), "IN");
    assert.equal(workHoursReason(MON, "14:00", s), "IN");
    assert.equal(workHoursReason(MON, "15:59", s), "IN");
    assert.equal(workHoursReason(MON, "16:00", s), "AFTER");
    assert.equal(workHoursReason(MON, "22:00", s), "AFTER");
    // เสาร์ก่อน/หลังเวลา ของ จ–ส ก็ยังนอกเวลา
  }
  assert.equal(workHoursReason(SAT, "06:00", monSat), "BEFORE");
  assert.equal(workHoursReason(SAT, "16:00", monSat), "AFTER");
});

test("เวลาทำงานรายคน: แอดมินปรับเวลาเริ่ม-เลิกได้", () => {
  const late: WorkSchedule = { days: "MON_FRI", start: 600, end: 1140 }; // 10:00–19:00
  assert.equal(workHoursReason(MON, "08:00", late), "BEFORE");
  assert.equal(workHoursReason(MON, "16:00", late), "IN");
  assert.equal(workHoursReason(MON, "19:00", late), "AFTER");
  const toMidnight: WorkSchedule = { days: "MON_SAT", start: 960, end: 1440 }; // 16:00–24:00
  assert.equal(isInWorkHours(MON, "23:00", toMidnight), true);
  assert.equal(validSchedule(monFri), true);
  assert.equal(validSchedule({ days: "MON_FRI", start: 960, end: 480 }), false);
  assert.equal(validSchedule({ days: "MON_FRI", start: 0, end: 1441 }), false);
  assert.equal(validSchedule({ days: "SUN" as never, start: 480, end: 960 }), false);
});

test("เวลาทำงานรายคนเลือก % ตามกติกาเดิม · อัตราไม่เปลี่ยน", () => {
  // TikTok MC ใน: เสาร์ 10:00 ยอด 25,000
  assert.equal(commissionFor(tt("10:00", "12:00", SAT), 25000, "INTERNAL", c, monFri)!.rate, 4); // จ–ศ → นอกเวลา + ขั้นยอด
  assert.equal(commissionFor(tt("10:00", "12:00", SAT), 25000, "INTERNAL", c, monSat)!.rate, 1); // จ–ส → ในเวลา
  assert.equal(commissionFor(tt("10:00", "12:00", SAT), 15000, "INTERNAL", c, monFri)!.rate, 3);
  // วันทำงาน: ก่อน / ระหว่าง / หลังเวลา
  assert.equal(commissionFor(tt("06:00", "08:00"), 15000, "INTERNAL", c, monSat)!.rate, 3);
  assert.equal(commissionFor(tt("08:00", "10:00"), 15000, "INTERNAL", c, monSat)!.rate, 1);
  assert.equal(commissionFor(tt("14:00", "16:00"), 15000, "INTERNAL", c, monFri)!.rate, 1);
  assert.equal(commissionFor(tt("16:00", "18:00"), 15000, "INTERNAL", c, monFri)!.rate, 3);
  // Shopee MC ใน: เสาร์ จ–ศ = 3% · จ–ส = 1%
  assert.equal(commissionFor(sp("10:00", "12:00", SAT), 30000, "INTERNAL", c, monFri)!.rate, 3);
  assert.equal(commissionFor(sp("10:00", "12:00", SAT), 30000, "INTERNAL", c, monSat)!.rate, 1);
  // MC นอก: 3% ทุกช่วงไม่ว่าตารางจะเป็นอะไร
  for (const s of [monFri, monSat]) for (const [t, d] of [["06:00", MON], ["10:00", MON], ["16:00", MON], ["10:00", SAT], ["10:00", SUN]] as const) {
    assert.equal(commissionFor(tt(t, "23:00", d), 30000, "FREELANCE", c, s)!.rate, 3);
    assert.equal(commissionFor(sp(t, "23:00", d), 30000, "FREELANCE", c, s)!.rate, 3);
  }
  // ค่าคอมพิเศษยังคิดเหมือนเดิม (ช่วง slot 08:00–00:00 · อนุมัติแล้ว)
  assert.equal(commissionFor(tt("10:00", "12:00", SAT), 25000, "INTERNAL", c, monFri, true)!.rate, 4.5);
  assert.equal(commissionFor(tt("10:00", "12:00", SAT), 25000, "INTERNAL", c, monSat, true)!.rate, 1.5);
});

test("ยอดว่าง = ไม่มีค่าคอม · ปัดทศนิยม 2 ตำแหน่ง", () => {
  assert.equal(commissionFor(tt("10:00", "12:00"), null, "INTERNAL", c), null);
  assert.equal(commissionFor(tt("20:00", "22:00"), 1234.57, "INTERNAL", c, D, true)!.amount, 43.21);
});

test("ตรวจค่าที่แอดมินกรอก", () => {
  assert.equal(validValue(ruleKey("TIKTOK", "INTERNAL", "in"), 1.25), true);
  assert.equal(validValue(ruleKey("TIKTOK", "INTERNAL", "in"), 1.255), false);
  assert.equal(validValue(ruleKey("TIKTOK", "INTERNAL", "in"), 51), false);
  assert.equal(validValue(ruleKey("TIKTOK", "INTERNAL", "tierAt"), 20000), true);
  assert.equal(validValue(ruleKey("TIKTOK", "INTERNAL", "tierAt"), 20000.5), false);
  assert.equal(validValue("commission.tiktok.bonus", 0.5), true);
  assert.equal(validValue("commission.tiktok.bonus", 11), false);
  assert.equal(validValue("commission.bonus_end", 1440), true);
  assert.equal(validValue("commission.work_end", 960), false); // เวลาทำงานย้ายไปตั้งรายคน
  assert.equal(validValue("commission.unknown", 1), false);
  assert.equal(parseClock("00:00", true), 1440);
  assert.equal(parseClock("09:30"), 570);
});

test("แปลงไป-กลับกับ gl_settings · ค่าผิด/ไม่มี = ค่าเริ่มต้น", () => {
  assert.deepEqual(toConfig(configToSettings(c)), c);
  const x = toConfig({ "commission.tiktok.internal.in": 1.5, "commission.shopee.freelance.out": 99, "commission.bonus_start": 600 });
  assert.equal(x.rules.TIKTOK.INTERNAL.in, 1.5);
  assert.equal(x.rules.SHOPEE.FREELANCE.out, 3);
  assert.equal(x.bonusStart, 600);
  assert.equal(Object.keys(configToSettings(c)).length, 20);
});

test("ในเวลานับเฉพาะ MC ใน · MC นอกนอกเวลาทุกรอบ · วันที่ไม่ใช่วันทำงาน (ส.–อา. ของคน จ–ศ) นอกเวลาทั้งวัน", () => {
  // ตั้งอัตรา MC นอก ในเวลา ≠ นอกเวลา เพื่อให้เห็นผล
  const cfg = { ...c, rules: { ...c.rules, TIKTOK: { ...c.rules.TIKTOK, FREELANCE: { in: 2, out: 5, outHigh: 5, tierAt: 0 } } } };
  const fr = commissionFor(tt("10:00", "12:00"), 1000, "FREELANCE", cfg, monFri)!;
  assert.equal(fr.inHours, false);
  assert.equal(fr.baseRate, 5);
  const inn = commissionFor(tt("10:00", "12:00"), 1000, "INTERNAL", cfg, monFri)!;
  assert.equal(inn.inHours, true);
  // คนที่ทำ จ–ศ: เสาร์/อาทิตย์ทุกช่วงเวลา = นอกเวลา · คนที่ทำ จ–ส: เสาร์ในเวลางาน = ในเวลา
  for (const d of [SAT, SUN]) for (const h of ["00:00", "08:00", "10:00", "15:59", "20:00"]) assert.equal(commissionFor(tt(h, "23:00", d), 1000, "INTERNAL", cfg, monFri)!.inHours, false, `${d} ${h}`);
  assert.equal(commissionFor(tt("10:00", "12:00", SAT), 1000, "INTERNAL", cfg, monSat)!.inHours, true);
  assert.equal(commissionFor(tt("10:00", "12:00", SUN), 1000, "INTERNAL", cfg, monSat)!.inHours, false);
});
