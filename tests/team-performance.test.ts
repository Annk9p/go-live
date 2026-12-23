import { test } from "node:test";
import assert from "node:assert/strict";
import { pendingOf, rowsOf, teamSlots, teamCounts, mcCounts, ranking, monthWeeks, weeklyCounts, pendingReview, outcomeOf, successRate, toCsv, countsHead, countsCells } from "../lib/team-performance.ts";
import { applySlotActions, type SlotAction } from "../lib/slot-actions.ts";
import { applyReports, type LiveReport } from "../lib/live-report.ts";
import { dayIndex, sumRounds } from "../lib/time.ts";
import type { PlatformCode, Schedule } from "../lib/types.ts";

const slot = (id: string, hostId: string, date: string, start: string, end: string, platform: PlatformCode = "SHOPEE", status: Schedule["status"] = "SCHEDULED", shopId = "shp"): Schedule => ({
  id, date, startTime: start, endTime: end, platform, shopId, shopName: "Shop", hostId, hostName: hostId, status, source: "test", importRef: null, updatedAt: "",
});
const rep = (s: Schedule, x: Partial<LiveReport>): LiveReport => ({
  scheduleId: s.id, platform: s.platform, shopId: s.shopId, shopName: s.shopName, date: s.date, startTime: s.startTime, endTime: s.endTime,
  hostId: s.hostId, hostName: s.hostName, status: "DONE", liveHostId: s.hostId, liveHostName: s.hostName, actualStart: null, actualEnd: null,
  sales: 99999, note: "", recordedBy: "", recordedByName: "", updatedAt: "", ...x,
});
const act = (x: Partial<SlotAction> & { scheduleId: string }): SlotAction => ({
  ownerHostId: "me", ownerName: "Me", confirmedAt: null, cancelKind: null, cancelledAt: null, cancelLead: null, note: "",
  handoverTo: null, handoverToName: null, handoverStatus: null, handoverAt: null, handoverAnsweredAt: null,
  bookedBy: null, bookedByName: null, bookedAt: null, updatedBy: "", updatedAt: "", ...x,
});

const NOW = dayIndex("2026-12-15") * 1440 + 12 * 60; // 15 ธ.ค. 12:00
function world(extraReports: [string, Partial<LiveReport>][] = []) {
  const s = [
    slot("a", "me", "2026-12-01", "09:00", "11:00"),                       // สำเร็จ
    slot("b", "me", "2026-12-01", "18:00", "20:00", "TIKTOK"),             // ไม่ครบเวลา
    slot("c", "me", "2026-12-05", "10:00", "12:00"),                       // ยกเลิกผ่านแอป
    slot("d", "me", "2026-12-02", "10:00", "12:00", "TIKTOK"),             // ส่งต่อให้ other · other ยังไม่บันทึก
    slot("e", "other", "2026-12-03", "12:00", "14:00"),                    // other ยกเลิก → me จอง · สำเร็จ
    slot("f", "other", "2026-12-04", "20:00", "22:00", "TIKTOK"),          // other ส่งต่อให้ me · สำเร็จ
    slot("g", "me", "2026-12-08", "10:00", "12:00", "SHOPEE", "CANCELLED"), // ชีตยกเลิกเอง → ไม่นับ
    slot("h", "me", "2026-11-10", "10:00", "12:00"),                       // เดือนก่อน
    slot("i", "me", "2026-12-09", "10:00", "12:00", "SHOPEE", "SCHEDULED", "shp2"), // ยังไม่บันทึก
    slot("j", "other", "2026-12-20", "10:00", "12:00"),                    // ยังไม่ถึงเวลา
    slot("k", "other", "2026-12-10", "10:00", "12:00"),                    // แอดมินระบุไม่ขึ้นไลฟ์
  ];
  const byId = Object.fromEntries(s.map((x) => [x.id, x]));
  const reports = new Map<string, LiveReport>([
    ["a", rep(byId.a, {})],
    ["b", rep(byId.b, { status: "PARTIAL", actualStart: "18:00", actualEnd: "19:30" })],
    ["e", rep(byId.e, { liveHostId: "me", liveHostName: "Me" })],
    ["f", rep(byId.f, { liveHostId: "me", liveHostName: "Me" })],
    ["h", rep(byId.h, {})],
    ...extraReports.map(([id, x]) => [id, rep(byId[id], x)] as [string, LiveReport]),
  ]);
  const actions = new Map<string, SlotAction>([
    ["c", act({ scheduleId: "c", cancelKind: "CANCEL", cancelLead: "OVER_24H", note: "ป่วย" })],
    ["d", act({ scheduleId: "d", cancelKind: "HANDOVER", handoverTo: "other", handoverToName: "O", handoverStatus: "ACCEPTED" })],
    ["e", act({ scheduleId: "e", ownerHostId: "other", cancelKind: "CANCEL", bookedBy: "me", bookedByName: "Me" })],
    ["f", act({ scheduleId: "f", ownerHostId: "other", cancelKind: "HANDOVER", handoverTo: "me", handoverToName: "Me", handoverStatus: "ACCEPTED" })],
    ["k", act({ scheduleId: "k", ownerHostId: "other", cancelKind: "NO_SHOW", cancelLead: "NO_SHOW" })],
  ]);
  return applySlotActions(applyReports(s, reports), actions);
}
const name = (id: string) => (id === "me" ? "Ann" : "Bee");
const rows = (w = world(), f: Partial<Parameters<typeof teamSlots>[1]> = {}) => teamSlots(w, { month: "2026-12", platform: "ALL", shopId: "ALL", ...f }, NOW, name);

test("ทีม: 1 Slot = 1 สถานะ ไม่นับซ้ำ · ไม่รวมชีตยกเลิก/เดือนอื่น · ผลรวมสถานะ = รอบที่ได้รับมอบหมาย", () => {
  const r = rows();
  assert.deepEqual(r.map((x) => x.s.id).sort(), ["a", "b", "c", "d", "e", "f", "i", "j", "k"]);
  const c = teamCounts(r);
  assert.equal(c.assigned, 9);
  assert.deepEqual([c.success, c.partial, c.cancelled, c.unrecorded, c.upcoming, c.beforeStart], [3, 1, 2, 2, 1, 0]); // a e f · b · c k · d i · j
  assert.equal(c.success + c.partial + c.cancelled + c.unrecorded + c.upcoming + c.beforeStart, c.assigned);
  assert.deepEqual([c.booked, c.covered], [1, 2]); // e จอง · f d รับแทน
  assert.equal(successRate(c)!.toFixed(1), "33.3");
});

test("ยังไม่บันทึก ค้างรอตรวจสอบ ไม่ถูกนับเป็นสำเร็จ/ยกเลิก/ไม่ครบเวลา · ผู้รับผิดชอบ = คนที่ต้องไลฟ์จริง", () => {
  const p = pendingReview(rows());
  assert.deepEqual(p.map((x) => [x.s.id, x.liveHost, x.owner]), [["d", "other", "me"], ["i", "me", "me"]]);
});

test("บันทึกผลย้อนหลัง → คำนวณใหม่ทันที (ยังไม่บันทึก → สำเร็จ)", () => {
  const c = teamCounts(rows(world([["i", {}]])));
  assert.deepEqual([c.success, c.unrecorded, c.assigned], [4, 1, 9]);
});

test("ราย MC: ฐาน = รอบที่เป็นเจ้าของ · ส่งต่อ/มีคนจองต่อ = ยกเลิกของเจ้าของ · รับแทน/จองเพิ่มแยกต่างหาก", () => {
  const me = mcCounts(rows(), "me");
  assert.deepEqual([me.assigned, me.success, me.partial, me.cancelled, me.unrecorded, me.booked, me.covered], [5, 1, 1, 2, 1, 1, 1]); // a b c d i · d ส่งต่อ = ยกเลิก
  const o = mcCounts(rows(), "other");
  assert.deepEqual([o.assigned, o.success, o.cancelled, o.upcoming, o.covered, o.booked], [4, 0, 3, 1, 1, 0]); // e f k ยกเลิก(ส่งต่อ/จองต่อ/ไม่ขึ้นไลฟ์) j · d รับแทน
  // ผลรวมฐานราย MC = ฐานทีม (ไม่นับซ้ำ) · ยังไม่บันทึกนับให้คนที่ต้องไลฟ์จริง (d = other รับแทน)
  assert.equal(me.assigned + o.assigned, teamCounts(rows()).assigned);
  assert.deepEqual([pendingOf(me), pendingOf(o), o.takenUnrecorded], [1, 1, 1]);
  assert.equal(pendingOf(me) + pendingOf(o), teamCounts(rows()).unrecorded);
});

test("อันดับเรียงตามอัตราสำเร็จ", () => {
  assert.deepEqual(ranking(rows()).map((x) => x.hostId), ["me", "other"]);
});

test("ตัวกรอง Platform / ร้าน / ค้นหา MC", () => {
  assert.deepEqual(rows(undefined, { platform: "TIKTOK" }).map((x) => x.s.id).sort(), ["b", "d", "f"]);
  assert.deepEqual(rows(undefined, { shopId: "shp2" }).map((x) => x.s.id), ["i"]);
  assert.deepEqual(rows(undefined, { query: "bee" }).map((x) => x.s.id).sort(), ["d", "e", "f", "j", "k"]);
  assert.equal(rows(undefined, { month: "2026-11" }).length, 1);
});

test("สัปดาห์ของเดือน จันทร์–อาทิตย์ ตัดขอบเดือน · ผลรวมรายสัปดาห์ = ทั้งเดือน", () => {
  const w = monthWeeks("2026-12");
  assert.deepEqual(w[0], { from: "2026-12-01", to: "2026-12-06" });
  assert.deepEqual(w.at(-1), { from: "2026-12-28", to: "2026-12-31" });
  assert.equal(w.length, 5);
  const sum = weeklyCounts(rows(), "2026-12").reduce((t, x) => t + x.c.assigned, 0);
  assert.equal(sum, 9);
});

test("รอบก่อน MC เริ่มใช้แอป ไม่นับเป็นยังไม่บันทึก", () => {
  const s = { ...slot("z", "me", "2026-12-01", "09:00", "10:00"), beforeStart: true };
  assert.equal(outcomeOf(s, NOW), "BEFORE_START");
});

test("ไฟล์ CSV ไม่มียอดขาย/ค่าคอม", () => {
  const csv = toCsv([countsHead, countsCells(teamCounts(rows()))]);
  assert.ok(!/99999|ยอดขาย|ค่าคอม/.test(csv));
});

test("กดการ์ดดูรายการ: จำนวนรายการ = ตัวเลขบนการ์ด ทั้งทีมและราย MC", () => {
  for (const w of [world(), world([["i", {}]])]) {
    const r = rows(w);
    const c = teamCounts(r);
    const n = (k: Parameters<typeof rowsOf>[1], h?: string) => rowsOf(h ? rows(w).filter((x) => x.owner === h || x.liveHost === h) : r, k, h).length;
    assert.deepEqual([n("assigned"), n("success"), n("cancelled"), n("partial"), n("unrecorded"), n("booked"), n("covered")],
      [c.assigned, c.success, c.cancelled, c.partial, c.unrecorded, c.booked, c.covered]);
    for (const h of ["me", "other"]) {
      const m = mcCounts(r, h);
      assert.deepEqual([n("assigned", h), n("success", h), n("cancelled", h), n("partial", h), n("unrecorded", h), n("booked", h), n("covered", h)],
        [m.assigned, m.success, m.cancelled, m.partial, pendingOf(m), m.booked, m.covered], h);
    }
  }
  assert.deepEqual(rowsOf(rows(), "cancelled", "me").map((x) => x.s.id).sort(), ["c", "d"]);
  assert.deepEqual(rowsOf(rows(), "unrecorded", "other").map((x) => x.s.id), ["d"]);
});

test("ไลฟ์ 4 ชม. = 2 รอบ: ทุกตัวเลขของทีมและราย MC เป็นสองเท่า · อัตราสำเร็จเท่าเดิม · รายการที่กดดูรวมรอบตรงกับการ์ด", () => {
  const longer = world().map((s) => ({ ...s, endTime: `${String((+s.endTime.slice(0, 2) + 2) % 24).padStart(2, "0")}:00` }));
  const a = rows(), b = rows(longer);
  assert.equal(b.length, a.length);
  const x = teamCounts(a), y = teamCounts(b);
  for (const k of Object.keys(x) as (keyof typeof x)[]) assert.equal(y[k], x[k] * 2, k);
  assert.equal(successRate(y), successRate(x));
  for (const h of ["me", "other"]) {
    const m = mcCounts(b, h);
    for (const k of ["assigned", "success", "cancelled", "partial", "booked", "covered"] as const) assert.equal(sumRounds(rowsOf(b, k, h).map((r) => r.s)), m[k], `${h} ${k}`);
    assert.equal(sumRounds(rowsOf(b, "unrecorded", h).map((r) => r.s)), pendingOf(m));
  }
});
