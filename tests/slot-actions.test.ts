import { test } from "node:test";
import assert from "node:assert/strict";
import { applySlotActions, cancelLeadOf, clashWith, handoverRequestsFor, noShowCandidates, openSlotHours, openSlotsFor, ownerCan, slotPhase, needsConfirm, lateMinutes, isMissed, confirmLateMin, type SlotAction } from "../lib/slot-actions.ts";
import { absInterval } from "../lib/time.ts";
import type { Schedule } from "../lib/types.ts";

const slot = (id: string, hostId: string, date = "2026-12-10", start = "20:00", end = "22:00"): Schedule => ({
  id, date, startTime: start, endTime: end, platform: "TIKTOK", shopId: "shp", shopName: "Shop", hostId, hostName: hostId,
  status: "SCHEDULED", source: "test", importRef: null, updatedAt: "",
});
const act = (x: Partial<SlotAction> & { scheduleId: string }): SlotAction => ({
  ownerHostId: "host_a", ownerName: "A", confirmedAt: null, cancelKind: null, cancelledAt: null, cancelLead: null, note: "",
  handoverTo: null, handoverToName: null, handoverStatus: null, handoverAt: null, handoverAnsweredAt: null, bookedBy: null, bookedByName: null, bookedAt: null, updatedBy: "", updatedAt: "", ...x,
});

test("ประเภทการยกเลิกตามเวลาล่วงหน้า: > 24 ชม. · > 4 ชม. (ไม่เกิน 24) · < 4 ชม.", () => {
  assert.equal(cancelLeadOf(24 * 60 + 1), "OVER_24H");
  assert.equal(cancelLeadOf(24 * 60), "OVER_4H");
  assert.equal(cancelLeadOf(4 * 60 + 1), "OVER_4H");
  assert.equal(cancelLeadOf(4 * 60), "UNDER_4H");
  assert.equal(cancelLeadOf(10), "UNDER_4H");
});

test("ยกเลิก / ไม่ขึ้นไลฟ์ → รอบเป็นยกเลิก · คนแทนรับแล้ว → ย้ายรอบไปคนแทน · ยังรอตอบ = ยังเป็นของเจ้าของ", () => {
  const list = [slot("s1", "host_a"), slot("s2", "host_a"), slot("s3", "host_a"), slot("s4", "host_a")];
  const m = new Map([
    ["s1", act({ scheduleId: "s1", cancelKind: "CANCEL", cancelLead: "OVER_4H" })],
    ["s2", act({ scheduleId: "s2", cancelKind: "NO_SHOW", cancelLead: "NO_SHOW" })],
    ["s3", act({ scheduleId: "s3", cancelKind: "HANDOVER", cancelLead: "UNDER_4H", handoverTo: "host_b", handoverToName: "B", handoverStatus: "ACCEPTED" })],
    ["s4", act({ scheduleId: "s4", handoverTo: "host_b", handoverToName: "B", handoverStatus: "PENDING" })],
  ]);
  const [a, b, c, d] = applySlotActions(list, m);
  assert.equal(a.status, "CANCELLED");
  assert.equal(b.status, "CANCELLED");
  assert.deepEqual([c.status, c.hostId, c.origHostId], ["SCHEDULED", "host_b", "host_a"]);
  assert.deepEqual([d.status, d.hostId, d.origHostId], ["SCHEDULED", "host_a", undefined]);
  assert.deepEqual(slotPhase(c.action), { kind: "HANDED_OVER", to: "B" });
  assert.deepEqual(slotPhase(d.action), { kind: "HANDOVER_PENDING", to: "B" });
  assert.deepEqual(slotPhase(a.action), { kind: "CANCELLED", lead: "OVER_4H" });
  assert.deepEqual(slotPhase(undefined), { kind: "WAITING" });
});

test("ถ้ามีบันทึกผลแล้ว ไม่ย้ายรอบซ้ำตามคำขอคนแทน (ใช้คนไลฟ์จริงจากบันทึก)", () => {
  const s = { ...slot("s1", "host_a"), report: { liveHostId: "host_c" } as Schedule["report"] };
  const [x] = applySlotActions([s], new Map([["s1", act({ scheduleId: "s1", cancelKind: "HANDOVER", handoverTo: "host_b", handoverStatus: "ACCEPTED" })]]));
  assert.equal(x.hostId, "host_a");
});

test("เจ้าของรอบทำอะไรได้: ยกเลิก/คนแทนก่อนเริ่ม · ยืนยันได้จนจบรอบ · รอคนแทนตอบอยู่ = ยกเลิกคำขอได้อย่างเดียว", () => {
  const s = slot("s1", "host_a");
  const before = absInterval(s)[0] - 60, after = absInterval(s)[0] + 1;
  assert.deepEqual(ownerCan(s, undefined, before), { confirm: true, cancel: true, handover: true, withdraw: false });
  // supabase/024: เริ่มแล้วยังยืนยันได้จนจบรอบ · ปุ่มอื่นไม่ได้
  assert.deepEqual(ownerCan(s, undefined, after), { confirm: true, cancel: false, handover: false, withdraw: false });
  assert.deepEqual(ownerCan(s, undefined, absInterval(s)[1]), { confirm: false, cancel: false, handover: false, withdraw: false });
  assert.deepEqual(ownerCan(s, act({ scheduleId: "s1", confirmedAt: "x" }), before), { confirm: false, cancel: true, handover: true, withdraw: false });
  assert.deepEqual(ownerCan(s, act({ scheduleId: "s1", handoverStatus: "PENDING", handoverTo: "host_b" }), before), { confirm: false, cancel: false, handover: false, withdraw: true });
  const covered = act({ scheduleId: "s1", cancelKind: "HANDOVER", handoverStatus: "ACCEPTED", handoverTo: "host_b" });
  assert.deepEqual(ownerCan(s, covered, before, "host_b"), { confirm: true, cancel: false, handover: false, withdraw: false });
  assert.deepEqual(ownerCan(s, { ...covered, confirmedAt: "x" }, before, "host_b"), { confirm: false, cancel: false, handover: false, withdraw: false });
  assert.deepEqual(slotPhase(covered, "host_b"), { kind: "WAITING" });
  assert.deepEqual(ownerCan({ ...s, status: "CANCELLED" }, act({ scheduleId: "s1", cancelKind: "CANCEL" }), before), { confirm: false, cancel: false, handover: false, withdraw: false });
});

test("คำขอไลฟ์แทนของฉัน · รอบที่แอดมินควรตรวจว่าไม่ขึ้นไลฟ์", () => {
  const s1 = { ...slot("s1", "host_a"), action: act({ scheduleId: "s1", handoverStatus: "PENDING", handoverTo: "host_b" }) };
  const s2 = { ...slot("s2", "host_a", "2026-12-01"), action: act({ scheduleId: "s2", handoverStatus: "PENDING", handoverTo: "host_b" }) };
  const now = absInterval(slot("x", "x", "2026-12-05"))[0];
  assert.deepEqual(handoverRequestsFor("host_b", [s1, s2], now).map((s) => s.id), ["s1"]);
  const done = { ...slot("d", "host_a", "2026-12-01"), report: {} as Schedule["report"] };
  const cancelled = { ...slot("c", "host_a", "2026-12-01"), status: "CANCELLED" as const };
  const missing = slot("m", "host_a", "2026-12-01");
  const future = slot("f", "host_a", "2026-12-09");
  assert.deepEqual(noShowCandidates([done, cancelled, missing, future], now).map((s) => s.id), ["m"]);
});

test("Slot ว่าง: รอบที่ยกเลิกแล้วมีคนจอง → ย้ายไปคนจอง ไม่เป็นยกเลิก · คนจองยืนยันได้อย่างเดียว · ยังนับยกเลิกของเจ้าของเดิม", () => {
  const list = [slot("s1", "host_a")];
  const a = act({ scheduleId: "s1", cancelKind: "CANCEL", cancelLead: "OVER_24H", bookedBy: "host_c", bookedByName: "C" });
  const [s] = applySlotActions(list, new Map([["s1", a]]));
  assert.equal(s.status, "SCHEDULED");
  assert.equal(s.hostId, "host_c");
  assert.equal(s.origHostId, "host_a");
  assert.equal(s.action?.cancelLead, "OVER_24H");
  assert.deepEqual(slotPhase(a, "host_c"), { kind: "WAITING" });
  assert.deepEqual(slotPhase(a, "host_b"), { kind: "BOOKED", to: "C" });
  const before = absInterval(s)[0] - 60;
  assert.deepEqual(ownerCan(s, a, before, "host_c"), { confirm: true, cancel: false, handover: false, withdraw: false });
});

test("Slot ว่าง: แสดงเฉพาะรอบที่ยกเลิก ยังไม่มีคนจอง ยังไม่เริ่ม · ไม่รวมของตัวเอง และที่กดไม่สนใจ", () => {
  const list = applySlotActions([slot("s1", "host_a"), slot("s2", "host_a", "2026-12-11"), slot("s3", "host_a", "2026-12-12"), slot("s4", "host_b", "2026-12-13"), slot("s5", "host_a", "2026-12-14")], new Map([
    ["s1", act({ scheduleId: "s1", cancelKind: "CANCEL" })],
    ["s2", act({ scheduleId: "s2", cancelKind: "CANCEL", bookedBy: "host_c" })],
    ["s3", act({ scheduleId: "s3", cancelKind: "NO_SHOW" })],
    ["s4", act({ scheduleId: "s4", ownerHostId: "host_b", cancelKind: "CANCEL" })],
    ["s5", act({ scheduleId: "s5", cancelKind: "CANCEL" })],
  ]));
  const now = absInterval(list[0])[0] - 10;
  assert.deepEqual(openSlotsFor("host_b", list, now, new Set(["s5"])).map((s) => s.id), ["s1"]);
  assert.deepEqual(openSlotsFor("host_c", list, now, new Set()).map((s) => s.id), ["s1", "s4", "s5"]);
  assert.deepEqual(openSlotsFor("host_c", list, absInterval(list[0])[0], new Set()).map((s) => s.id), ["s4", "s5"]);
});

test("Slot ว่าง: เวลาชนกับรอบของตัวเอง · แสดงประกาศเฉพาะ 06:00–02:00", () => {
  const open = slot("o", "host_a", "2026-12-10", "20:00", "22:00");
  assert.equal(clashWith(open, "host_c", [open, slot("m1", "host_c", "2026-12-10", "21:00", "23:00")])?.id, "m1");
  assert.equal(clashWith(open, "host_c", [open, slot("m2", "host_c", "2026-12-10", "22:00", "00:00")]), null);
  assert.equal(clashWith(open, "host_c", [open, { ...slot("m3", "host_c", "2026-12-10", "21:00", "23:00"), status: "CANCELLED" }]), null);
  assert.equal(openSlotHours(6 * 60), true);
  assert.equal(openSlotHours(23 * 60), true);
  assert.equal(openSlotHours(1 * 60 + 59), true);
  assert.equal(openSlotHours(2 * 60), false);
  assert.equal(openSlotHours(5 * 60 + 59), false);
});

test("เตือนยืนยัน 30 นาที · แจ้งแอดมินเลย 10 นาที · ขาดไลฟ์เมื่อจบรอบ (supabase/024)", () => {
  const s = slot("s1", "host_a", "2026-12-12");
  const [a, b] = absInterval(s);
  assert.equal(needsConfirm(s, a - 31), false);
  assert.equal(needsConfirm(s, a - 30), true);
  assert.equal(needsConfirm(s, a + 20), true);
  assert.equal(needsConfirm(s, b), false);
  assert.equal(needsConfirm({ ...s, action: act({ scheduleId: "s1", confirmedAt: "x" }) }, a - 10), false);
  assert.equal(lateMinutes(s, a + 9), null);
  assert.equal(lateMinutes(s, a + 12), 12);
  assert.equal(lateMinutes({ ...s, action: act({ scheduleId: "s1", cancelKind: "CANCEL" }) }, a + 12), null);
  assert.equal(isMissed(s, b - 1), false);
  assert.equal(isMissed(s, b), true);
  assert.equal(isMissed({ ...s, action: act({ scheduleId: "s1", confirmedAt: "x" }) }, b), false);
  assert.equal(isMissed({ ...s, report: { status: "DONE" } as Schedule["report"] }, b), false, "บันทึกยอดแล้ว = ไม่ขาดไลฟ์");
  assert.equal(isMissed({ ...s, beforeStart: true }, b), false);
  const late = { ...s, action: act({ scheduleId: "s1", confirmedAt: new Date(Date.parse(`${s.date}T${s.startTime}:00+07:00`) + 7 * 60000).toISOString() }) };
  assert.equal(confirmLateMin(late), 7);
  const old = slot("s0", "host_a", "2026-12-10");
  assert.equal(isMissed(old, absInterval(old)[1] + 1), false, "รอบก่อนวันเริ่มใช้กติกา ไม่นับขาดไลฟ์");
});
