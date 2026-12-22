import { test } from "node:test";
import assert from "node:assert/strict";
import { endNowInput, isFinished, isLiveNow, validateReport } from "../lib/live-report.ts";
import { mcHomeOverview } from "../lib/mc-home.ts";
import { homeOverview } from "../lib/home.ts";
import { chipsOf } from "../lib/schedule-hub.ts";
import { dayIndex } from "../lib/time.ts";

const at = (date: string, hhmm: string) => dayIndex(date) * 1440 + Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const D = "2026-12-05";
const slot = (id: string, startTime: string, endTime: string, extra: Record<string, unknown> = {}): any =>
  ({ id, date: D, startTime, endTime, hostId: "me", hostName: "me", shopId: id, shopName: id, platform: "SHOPEE", status: "SCHEDULED", ...extra });
const partial = { status: "PARTIAL", actualStart: "10:00", actualEnd: "10:40", liveHostId: "me", sales: 100, note: "ลงก่อน" };

test("จบไลฟ์ก่อนเวลา (บันทึกไม่ครบเวลา) → ไม่ใช่กำลังไลฟ์ · นับเป็นจบแล้ว", () => {
  const now = at(D, "10:45");
  const live = slot("a", "10:00", "12:00");
  const ended = slot("b", "10:00", "12:00", { report: partial });
  assert.equal(isLiveNow(live, now), true);
  assert.equal(isLiveNow(ended, now), false);
  assert.equal(isFinished(live, now), false);
  assert.equal(isFinished(ended, now), true);
  // ยังไม่ถึงเวลาเริ่ม: บันทึกไม่ทำให้ "จบแล้ว"
  assert.equal(isFinished(ended, at(D, "09:00")), false);
  // ส่งต่อ (HANDOVER) ไม่ใช่การจบไลฟ์
  assert.equal(isLiveNow(slot("c", "10:00", "12:00", { report: { ...partial, status: "HANDOVER" } }), now), true);
});

test("หน้าแรก MC: ส่วนกำลังไลฟ์มีเฉพาะรอบของฉันที่ยังไม่จบ · รอบที่จบก่อนเวลานับเป็นเสร็จแล้ว", () => {
  const now = at(D, "10:45");
  const v = mcHomeOverview([slot("a", "10:00", "12:00"), slot("b", "10:30", "11:30", { report: partial }), slot("c", "13:00", "14:00")], D, now);
  assert.deepEqual(v.live.map((s) => s.id), ["a"]);
  assert.equal(v.completed, 1);
  assert.equal(v.next?.id, "c");
});

test("หน้าแรกแอดมิน + ป้ายตาราง: รอบที่กดจบไลฟ์แล้วไม่ขึ้นกำลังไลฟ์", () => {
  const now = at(D, "10:45");
  const ended = slot("b", "10:00", "12:00", { report: partial });
  const h = homeOverview([slot("a", "10:00", "12:00"), ended] as any, [], [], D, now);
  assert.deepEqual(h.live.map((s: any) => s.id), ["a"]);
  assert.deepEqual(chipsOf(ended, now, "me", true).map((c) => c.label), ["บันทึกผลแล้ว"]);
  assert.equal(chipsOf(slot("a", "10:00", "12:00"), now, "me", false)[0].label, "กำลังไลฟ์");
});

test("ฟอร์มจบไลฟ์: เวลาจบ = ตอนนี้ · ไม่ถึงขั้นต่ำ = ไม่ครบเวลา (ต้องกรอกยอด+เหตุผล) · ถึงขั้นต่ำ = ครบเวลา", () => {
  const s = slot("a", "10:00", "12:00");
  const early = endNowInput(s, at(D, "10:40"));
  assert.equal(early.status, "PARTIAL");
  assert.equal(early.actualStart, "10:00");
  assert.equal(early.actualEnd, "10:40");
  assert.ok(validateReport(s, early, at(D, "10:40")).sales);                // ยังไม่กรอกยอด → มีข้อผิดพลาด
  assert.deepEqual(validateReport(s, { ...early, sales: "500", note: "สัญญาณหลุด" }, at(D, "10:40")), {});
  const late = endNowInput(s, at(D, "11:55"));
  assert.equal(late.status, "DONE");
});
