import { test } from "node:test";
import assert from "node:assert/strict";
import { performance, performanceCsv, confirmedBase, deltaPct, monthRange, prevRangeOf } from "../lib/performance.ts";
import { applySlotActions, type SlotAction } from "../lib/slot-actions.ts";
import { applyReports, type LiveReport } from "../lib/live-report.ts";
import { dayIndex } from "../lib/time.ts";
import { DEFAULT_SCHEDULE } from "../lib/commission.ts";
import type { PlatformCode, Schedule } from "../lib/types.ts";

const slot = (id: string, hostId: string, date: string, start: string, end: string, platform: PlatformCode = "SHOPEE", status: Schedule["status"] = "SCHEDULED"): Schedule => ({
  id, date, startTime: start, endTime: end, platform, shopId: "shp", shopName: "Shop", hostId, hostName: hostId, status, source: "test", importRef: null, updatedAt: "",
});
const rep = (s: Schedule, x: Partial<LiveReport>): LiveReport => ({
  scheduleId: s.id, platform: s.platform, shopId: s.shopId, shopName: s.shopName, date: s.date, startTime: s.startTime, endTime: s.endTime,
  hostId: s.hostId, hostName: s.hostName, status: "DONE", liveHostId: s.hostId, liveHostName: s.hostName, actualStart: null, actualEnd: null,
  sales: null, note: "", recordedBy: "", recordedByName: "", updatedAt: "", ...x,
});
const act = (x: Partial<SlotAction> & { scheduleId: string }): SlotAction => ({
  ownerHostId: "me", ownerName: "Me", confirmedAt: null, cancelKind: null, cancelledAt: null, cancelLead: null, note: "",
  handoverTo: null, handoverToName: null, handoverStatus: null, handoverAt: null, handoverAnsweredAt: null,
  bookedBy: null, bookedByName: null, bookedAt: null, updatedBy: "", updatedAt: "", ...x,
});

// ธันวาคม 2026: 1 ธ.ค. = อังคาร · 5 ธ.ค. = เสาร์ · 6 ธ.ค. = อาทิตย์
const NOW = dayIndex("2026-12-31") * 1440;
function world() {
  const s = [
    slot("a", "me", "2026-12-01", "09:00", "11:00"),                 // ในเวลา · Shopee · ครบ
    slot("b", "me", "2026-12-01", "18:00", "20:00", "TIKTOK"),       // นอกเวลา · TikTok · ไม่ครบเวลา
    slot("c", "me", "2026-12-05", "10:00", "12:00"),                 // เสาร์ = วันหยุด (จ.–ศ.) → นอกเวลา · ยกเลิกผ่านแอป
    slot("d", "me", "2026-12-02", "10:00", "12:00", "TIKTOK"),       // ส่งต่อให้ other (รับแล้ว)
    slot("e", "other", "2026-12-03", "12:00", "14:00"),              // other ยกเลิก → ฉันจอง
    slot("f", "other", "2026-12-04", "20:00", "22:00", "TIKTOK"),    // other ส่งต่อให้ฉัน
    slot("g", "me", "2026-12-08", "10:00", "12:00", "SHOPEE", "CANCELLED"), // ชีตยกเลิกเอง → ไม่นับในฐาน
    slot("h", "me", "2026-11-10", "10:00", "12:00"),                 // เดือนก่อน
    slot("i", "me", "2026-12-09", "10:00", "12:00"),                 // จบแล้ว ยังไม่บันทึก
  ];
  const byId = Object.fromEntries(s.map((x) => [x.id, x]));
  const reports = new Map<string, LiveReport>([
    ["a", rep(byId.a, { sales: 10000, commission: 300, commissionInHours: true })],
    ["b", rep(byId.b, { status: "PARTIAL", actualStart: "18:00", actualEnd: "19:30", sales: 4000, commission: 200, commissionInHours: false })],
    ["e", rep(byId.e, { liveHostId: "me", liveHostName: "Me", sales: 6000, commission: 150, commissionInHours: true })],
    ["f", rep(byId.f, { liveHostId: "me", liveHostName: "Me", sales: 2000, commission: 80, commissionInHours: false })],
    ["h", rep(byId.h, { sales: 8000, commission: 200, commissionInHours: true })],
  ]);
  const actions = new Map<string, SlotAction>([
    ["c", act({ scheduleId: "c", cancelKind: "CANCEL", cancelLead: "OVER_24H" })],
    ["d", act({ scheduleId: "d", cancelKind: "HANDOVER", handoverTo: "other", handoverToName: "O", handoverStatus: "ACCEPTED", cancelLead: "OVER_4H" })],
    ["e", act({ scheduleId: "e", ownerHostId: "other", cancelKind: "CANCEL", bookedBy: "me", bookedByName: "Me" })],
    ["f", act({ scheduleId: "f", ownerHostId: "other", cancelKind: "HANDOVER", handoverTo: "me", handoverToName: "Me", handoverStatus: "ACCEPTED" })],
  ]);
  return applySlotActions(applyReports(s, reports), actions);
}
const run = (platform: "ALL" | PlatformCode = "ALL", workTime: "ALL" | "IN" | "OUT" = "ALL") =>
  performance(world(), { meId: "me", month: "2026-12", sched: DEFAULT_SCHEDULE, nowAbs: NOW, platform, workTime });

test("ฐาน % = รอบในตารางที่ฉันเป็นเจ้าของ ไม่รวมที่ชีตยกเลิก และไม่รวมรอบจองเพิ่ม/รับแทน", () => {
  assert.deepEqual(confirmedBase(world(), "me", monthRange("2026-12")).map((s) => s.id).sort(), ["a", "b", "c", "d", "i"]);
});

test("ทั้งหมด: ยอดขาย ค่าคอม รอบ ไม่นับซ้ำ · สถิติการทำงานคิด % จากฐาน", () => {
  const p = run();
  assert.equal(p.totals.count, 5);                       // a b i (ของตัวเอง) + e (จอง) + f (แทน)
  assert.equal(p.totals.sales, 22000);
  assert.equal(p.totals.commission, 730);
  assert.equal(p.totals.minutes, 120 + 90 + 120 + 120 + 120); // b ไลฟ์จริง 90 นาที
  assert.equal(p.base, 5);
  assert.deepEqual([p.cancelled.n, p.cancelled.pct], [2, 40]);   // c ยกเลิก · d ส่งต่อ
  assert.deepEqual([p.partial.n, p.partial.pct], [1, 20]);
  assert.deepEqual([p.booked.n, p.booked.pct], [1, 20]);
  assert.deepEqual([p.covered.n, p.covered.pct], [1, 20]);
  assert.equal(p.unrecorded, 1);
  assert.equal(p.salesDelta, deltaPct(22000, 8000));
  assert.equal(p.commissionDelta, deltaPct(730, 200));
  assert.equal(p.inHours.count + p.outHours.count, p.totals.count);
  assert.equal(p.byPlatform.SHOPEE.sales + p.byPlatform.TIKTOK.sales, p.totals.sales);
});

test("ตัวกรองแพลตฟอร์ม: ทุกส่วนเปลี่ยนตาม", () => {
  const p = run("TIKTOK");
  assert.deepEqual(p.sessions.map((x) => x.s.id).sort(), ["b", "f"]);
  assert.equal(p.totals.sales, 6000);
  assert.equal(p.base, 2);                // b d
  assert.equal(p.cancelled.n, 1);         // d
  assert.equal(p.byPlatform.SHOPEE.count, 0);
  assert.equal(p.byPlatform.TIKTOK.share, 100);
});

test("ในเวลา / นอกเวลา: ใช้ค่าจากค่าคอม ถ้าไม่มีใช้ตารางเวลาทำงาน (เสาร์ = วันหยุดของ จ.–ศ.)", () => {
  const inn = run("ALL", "IN"), out = run("ALL", "OUT");
  assert.deepEqual(inn.sessions.map((x) => x.s.id).sort(), ["a", "e", "i"]);
  assert.deepEqual(out.sessions.map((x) => x.s.id).sort(), ["b", "f"]);
  assert.equal(out.base, 2);              // b + c (เสาร์)
  assert.equal(out.cancelled.n, 1);       // c
  const monSat = performance(world(), { meId: "me", month: "2026-12", sched: { ...DEFAULT_SCHEDULE, days: "MON_SAT" }, nowAbs: NOW, platform: "ALL", workTime: "IN" });
  assert.equal(monSat.base, 4);           // c (เสาร์ 10:00) เป็นในเวลาเมื่อทำงาน จ.–ส.
});

test("CSV มี BOM และหัวคอลัมน์ภาษาไทย", () => {
  const csv = performanceCsv(run(), { name: "Me", rangeLabel: "ธันวาคม 2026", platformLabel: "ทั้งหมด", workTimeLabel: "ทั้งหมด", shopName: (s) => s.shopName });
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.ok(csv.includes("วันที่,เริ่ม,สิ้นสุด"));
  assert.ok(csv.includes("2026-12-03,12:00,14:00,120,Shopee,Shop,ในเวลางาน,จองเพิ่ม,DONE,6000,150"));
});

test("ช่วงที่เทียบ: ทั้งเดือน → เดือนก่อน · ช่วงอื่น → ช่วงยาวเท่ากันก่อนหน้า", () => {
  assert.deepEqual(prevRangeOf(monthRange("2026-12")), { from: "2026-11-01", to: "2026-11-30", kind: "month" });
  assert.deepEqual(prevRangeOf(monthRange("2026-03")), { from: "2026-02-01", to: "2026-02-28", kind: "month" });
  assert.deepEqual(prevRangeOf({ from: "2026-12-03", to: "2026-12-09" }), { from: "2026-11-26", to: "2026-12-02", kind: "period" });
  assert.deepEqual(prevRangeOf({ from: "2026-12-09", to: "2026-12-09" }), { from: "2026-12-08", to: "2026-12-08", kind: "period" });
  assert.deepEqual(prevRangeOf({ from: "2026-12-01", to: "2026-12-09" }), { from: "2026-11-22", to: "2026-11-30", kind: "period" });
});

test("กรองช่วงวันที่: นับเฉพาะรอบในช่วง ทั้งยอดขาย ฐาน % และการยกเลิก · เทียบกับช่วงก่อนหน้า", () => {
  const r = (from: string, to: string, platform: "ALL" | PlatformCode = "ALL") =>
    performance(world(), { meId: "me", range: { from, to }, sched: DEFAULT_SCHEDULE, nowAbs: NOW, platform, workTime: "ALL" });
  const d1 = r("2026-12-01", "2026-12-01");
  assert.deepEqual(d1.sessions.map((x) => x.s.id).sort(), ["a", "b"]);
  assert.equal(d1.totals.sales, 14000);
  assert.equal(d1.base, 2);
  assert.equal(d1.cancelled.n, 0);
  const w = r("2026-12-03", "2026-12-05");
  assert.deepEqual(w.sessions.map((x) => x.s.id).sort(), ["e", "f"]);
  assert.equal(w.base, 1);                // c (5 ธ.ค.)
  assert.equal(w.cancelled.n, 1);
  assert.equal(w.booked.n, 1);
  assert.equal(w.covered.n, 1);
  assert.equal(r("2026-12-03", "2026-12-05", "TIKTOK").totals.sales, 2000);
  // 2 ธ.ค. (d ส่งต่อแล้ว ไม่มียอด) เทียบ 1 ธ.ค. ที่มียอด → ไม่มีข้อมูลเทียบเพราะช่วงนี้ไม่มียอด
  assert.equal(r("2026-12-02", "2026-12-02").salesDelta, null);
  // 1–9 ธ.ค. เทียบ 22–30 พ.ย. (ไม่มีรอบ h 10 พ.ย.) → null · ทั้งเดือน ธ.ค. เทียบ พ.ย. → มีค่า
  assert.equal(r("2026-12-01", "2026-12-09").salesDelta, null);
  assert.equal(r("2026-12-01", "2026-12-31").salesDelta, deltaPct(22000, 8000));
  // ส่ง month = ทั้งเดือน ได้ผลเท่ากับส่ง range
  assert.deepEqual(run().totals, r("2026-12-01", "2026-12-31").totals);
});

test("ในเวลางานตามวัน-เวลาทำงานของคนนั้นเท่านั้น: ไม่ใช้ค่าที่บันทึกในค่าคอม · วันหยุดพิเศษ = นอกเวลาทั้งวัน · MC นอก = นอกเวลา", () => {
  const a = slot("x", "me", "2026-12-07", "20:00", "22:00");      // จันทร์ 20:00 = หลังเลิกงาน (บันทึกไว้ว่าในเวลา)
  const b = slot("y", "me", "2026-12-01", "10:00", "12:00");      // อังคาร 10:00 = ในเวลา (บันทึกไว้ว่านอกเวลา)
  const h = slot("z", "me", "2026-12-02", "10:00", "12:00");      // พุธ 10:00 แต่เป็นวันหยุดพิเศษ
  const list = applyReports([a, b, h], new Map([
    ["x", rep(a, { sales: 10000, commission: 100, commissionRate: 1, commissionInHours: true })],
    ["y", rep(b, { sales: 10000, commission: 300, commissionRate: 3, commissionInHours: false })],
  ]));
  const sched = { ...DEFAULT_SCHEDULE, off: new Map([["2026-12-02", "หยุดพิเศษ"]]) };
  const run2 = (workTime: "IN" | "OUT", type?: "INTERNAL" | "FREELANCE") => performance(list, { meId: "me", month: "2026-12", sched, type, nowAbs: NOW, platform: "ALL", workTime });
  assert.deepEqual(run2("IN").sessions.map((x) => x.s.id), ["y"]);
  assert.deepEqual(run2("OUT").sessions.map((x) => x.s.id).sort(), ["x", "z"]);
  assert.deepEqual(run2("OUT", "FREELANCE").sessions.map((x) => x.s.id).sort(), ["x", "y", "z"]);
});
