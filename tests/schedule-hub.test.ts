import { test } from "node:test";
import assert from "node:assert/strict";
import { byPlatform, bySlotDate, chipsOf, countsAsLive, dayMarks, groupByHost, monthCells, scopeOf, slotMonths } from "../lib/schedule-hub.ts";
import { applySlotActions, type SlotAction } from "../lib/slot-actions.ts";
import { absInterval } from "../lib/time.ts";
import type { PlatformCode, Schedule } from "../lib/types.ts";

const slot = (id: string, hostId: string, date = "2026-12-10", start = "20:00", end = "22:00", platform: PlatformCode = "TIKTOK"): Schedule => ({
  id, date, startTime: start, endTime: end, platform, shopId: "shp", shopName: "Shop", hostId, hostName: hostId,
  status: "SCHEDULED", source: "test", importRef: null, updatedAt: "",
});
const act = (x: Partial<SlotAction> & { scheduleId: string }): SlotAction => ({
  ownerHostId: "host_a", ownerName: "A", confirmedAt: null, cancelKind: null, cancelledAt: null, cancelLead: null, note: "",
  handoverTo: null, handoverToName: null, handoverStatus: null, handoverAt: null, handoverAnsweredAt: null, bookedBy: null, bookedByName: null, bookedAt: null, updatedBy: "", updatedAt: "", ...x,
});
const before = (s: Schedule) => absInterval(s)[0] - 600;

test("ปฏิทินรายเดือนเริ่มวันจันทร์ · ธ.ค. 2026 เริ่มวันอังคาร", () => {
  const c = monthCells("2026-12");
  assert.equal(c[0], null);
  assert.equal(c[1], "2026-12-01");
  assert.equal(c.length % 7, 0);
  assert.equal(c.filter(Boolean).length, 31);
  assert.equal(monthCells("2026-06")[0], "2026-06-01"); // 1 มิ.ย. 2026 = จันทร์
});

test("ตารางของฉัน = รอบที่ฉันไลฟ์ + รอบของฉันที่ส่งต่อไป · ตารางรวม = ทุกรอบ · ตัวกรองแพลตฟอร์มใช้ได้ทั้งสองโหมด", () => {
  const all = applySlotActions([slot("1", "host_a"), slot("2", "host_b", "2026-12-10", "10:00", "12:00", "SHOPEE"), slot("3", "host_a", "2026-12-11")],
    new Map([["3", act({ scheduleId: "3", cancelKind: "HANDOVER", handoverStatus: "ACCEPTED", handoverTo: "host_b", handoverToName: "B" })]]));
  assert.deepEqual(scopeOf(all, "mine", "host_a").map((s) => s.id), ["1", "3"]);
  assert.deepEqual(scopeOf(all, "mine", "host_b").map((s) => s.id), ["2", "3"]);
  assert.equal(scopeOf(all, "team", "host_a").length, 3);
  assert.deepEqual(byPlatform(scopeOf(all, "team", "host_a"), "SHOPEE").map((s) => s.id), ["2"]);
  assert.deepEqual(byPlatform(scopeOf(all, "mine", "host_a"), "SHOPEE"), []);
});

test("รอบที่ส่งต่อแล้ว = ยกเลิกของเจ้าของรอบ: ตารางของฉันไม่นับ · คนรับแทนนับ · ตารางรวมนับครั้งเดียว · รอตอบรับยังเป็นของเจ้าของ", () => {
  const s = slot("3", "host_a");
  const ho = (st: "ACCEPTED" | "PENDING") => applySlotActions([s], new Map([["3", act({ scheduleId: "3", cancelKind: st === "ACCEPTED" ? "HANDOVER" : null, handoverStatus: st, handoverTo: "host_b", handoverToName: "B" })]]))[0];
  assert.deepEqual([countsAsLive(ho("ACCEPTED"), "mine", "host_a"), countsAsLive(ho("ACCEPTED"), "mine", "host_b"), countsAsLive(ho("ACCEPTED"), "team", "host_a")], [false, true, true]);
  assert.equal(countsAsLive(ho("PENDING"), "mine", "host_a"), true);
  assert.deepEqual(chipsOf(ho("ACCEPTED"), before(s), "host_a", true), [{ label: "ยกเลิก · ส่งต่อให้ B", tone: "cancel" }]);
});

test("จุดบนปฏิทินแยกแพลตฟอร์ม ไม่นับรอบที่ยกเลิก · แยกรายการตาม MC", () => {
  const l = [slot("1", "host_a"), slot("2", "host_b", "2026-12-10", "10:00", "12:00", "SHOPEE"), { ...slot("3", "host_a", "2026-12-11"), status: "CANCELLED" as const }];
  const m = dayMarks(l);
  assert.deepEqual(m.get("2026-12-10"), { SHOPEE: 1, TIKTOK: 1 });
  assert.equal(m.has("2026-12-11"), false);
  assert.deepEqual(groupByHost(l.slice(0, 2)).map((g) => g.hostId), ["host_b", "host_a"]); // คนที่เริ่มก่อนขึ้นก่อน
});

test("ป้ายสถานะใช้สถานะเดิมของระบบ: รอยืนยัน · ยืนยันแล้ว · ยกเลิก + เปิดจอง · จองแล้ว · ส่งต่อ", () => {
  const s = slot("1", "host_a");
  const now = before(s);
  assert.deepEqual(chipsOf(s, now, "host_a", true).map((c) => c.label), ["รอยืนยัน"]);
  assert.deepEqual(chipsOf(s, now, "host_a", false), []); // ยังไม่ติดตั้ง 017
  const [conf] = applySlotActions([s], new Map([["1", act({ scheduleId: "1", confirmedAt: "x" })]]));
  assert.deepEqual(chipsOf(conf, now, "host_a", true).map((c) => c.label), ["ยืนยันแล้ว"]);
  const [cancel] = applySlotActions([s], new Map([["1", act({ scheduleId: "1", cancelKind: "CANCEL" })]]));
  assert.deepEqual(chipsOf(cancel, now, "host_b", true).map((c) => c.label), ["ยกเลิก", "เปิดจอง"]);
  assert.deepEqual(chipsOf(cancel, now, "host_a", true).map((c) => c.label), ["ยกเลิก"]); // เจ้าของจองเองไม่ได้
  assert.deepEqual(chipsOf(cancel, absInterval(s)[0] + 1, "host_b", true).map((c) => c.label), ["ยกเลิก"]); // เริ่มแล้ว ไม่เปิดจอง
  const [booked] = applySlotActions([s], new Map([["1", act({ scheduleId: "1", cancelKind: "CANCEL", bookedBy: "host_b", bookedByName: "B" })]]));
  assert.deepEqual(chipsOf(booked, now, "host_b", true).map((c) => c.label), ["รอยืนยัน", "ฉันจองรอบนี้"]);
  assert.deepEqual(chipsOf(booked, now, "host_a", true).map((c) => c.label), ["B จองแล้ว"]);
  assert.deepEqual(chipsOf(booked, now, "host_c", true).map((c) => c.label), ["รอยืนยัน", "จองแล้ว"]);
  assert.deepEqual(chipsOf(s, absInterval(s)[0] + 5, "host_a", true).map((c) => c.label), ["กำลังไลฟ์", "รอยืนยัน"]);
  const s2 = slot("9", "host_a", "2026-12-12");
  assert.deepEqual(chipsOf(s2, absInterval(s2)[1], "host_a", true).map((c) => c.label), ["ขาดไลฟ์"]); // จบแล้ว ไม่ยืนยัน ไม่บันทึกผล
  assert.deepEqual(chipsOf(s, absInterval(s)[1], "host_a", true).map((c) => c.label), ["จบแล้ว"]); // ก่อนวันเริ่มใช้กติกา ไม่นับขาดไลฟ์
  assert.deepEqual(chipsOf(s, absInterval(s)[1], "host_a", false).map((c) => c.label), ["จบแล้ว"]);
});

test("เวลาว่าง: กรองตามวัน / เดือน · เดือนที่มี Slot", () => {
  const l = [slot("1", "a", "2026-12-10"), slot("2", "a", "2026-12-20"), slot("3", "a", "2027-01-05")];
  assert.deepEqual(bySlotDate(l, { kind: "ALL" }).length, 3);
  assert.deepEqual(bySlotDate(l, { kind: "DAY", date: "2026-12-20" }).map((s) => s.id), ["2"]);
  assert.deepEqual(bySlotDate(l, { kind: "MONTH", month: "2027-01" }).map((s) => s.id), ["3"]);
  assert.deepEqual(slotMonths(l), ["2026-12", "2027-01"]);
});
