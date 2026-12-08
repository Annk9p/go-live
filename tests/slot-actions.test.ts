import { test } from "node:test";
import assert from "node:assert/strict";
import { applySlotActions, cancelLeadOf, handoverRequestsFor, noShowCandidates, ownerCan, slotPhase, type SlotAction } from "../lib/slot-actions.ts";
import { absInterval } from "../lib/time.ts";
import type { Schedule } from "../lib/types.ts";

const slot = (id: string, hostId: string, date = "2026-12-10", start = "20:00", end = "22:00"): Schedule => ({
  id, date, startTime: start, endTime: end, platform: "TIKTOK", shopId: "shp", shopName: "Shop", hostId, hostName: hostId,
  status: "SCHEDULED", source: "test", importRef: null, updatedAt: "",
});
const act = (x: Partial<SlotAction> & { scheduleId: string }): SlotAction => ({
  ownerHostId: "host_a", ownerName: "A", confirmedAt: null, cancelKind: null, cancelledAt: null, cancelLead: null, note: "",
  handoverTo: null, handoverToName: null, handoverStatus: null, handoverAt: null, handoverAnsweredAt: null, updatedBy: "", updatedAt: "", ...x,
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

test("เจ้าของรอบทำอะไรได้: ก่อนเริ่มเท่านั้น · รอคนแทนตอบอยู่ = ยกเลิกคำขอได้อย่างเดียว", () => {
  const s = slot("s1", "host_a");
  const before = absInterval(s)[0] - 60, after = absInterval(s)[0] + 1;
  assert.deepEqual(ownerCan(s, undefined, before), { confirm: true, cancel: true, handover: true, withdraw: false });
  assert.deepEqual(ownerCan(s, undefined, after), { confirm: false, cancel: false, handover: false, withdraw: false });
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
