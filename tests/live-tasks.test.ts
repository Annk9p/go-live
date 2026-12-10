import { test } from "node:test";
import assert from "node:assert/strict";
import { adminTasks, mcTasks } from "../lib/live-tasks.ts";
import type { SlotAction } from "../lib/slot-actions.ts";
import { absInterval } from "../lib/time.ts";
import type { Schedule } from "../lib/types.ts";

const slot = (id: string, hostId: string, x: Partial<Schedule> = {}): Schedule => ({
  id, date: "2026-12-12", startTime: "20:00", endTime: "22:00", platform: "TIKTOK", shopId: "shp", shopName: "Shop", hostId, hostName: hostId,
  status: "SCHEDULED", source: "test", importRef: null, updatedAt: "", ...x,
});
const act = (x: Partial<SlotAction> & { scheduleId: string }): SlotAction => ({
  ownerHostId: "host_a", ownerName: "A", confirmedAt: null, cancelKind: null, cancelledAt: null, cancelLead: null, note: "",
  handoverTo: null, handoverToName: null, handoverStatus: null, handoverAt: null, handoverAnsweredAt: null, bookedBy: null, bookedByName: null, bookedAt: null, updatedBy: "", updatedAt: "", ...x,
});
const opts = { platforms: ["SHOPEE", "TIKTOK"] as const, dismissed: new Set<string>(), actionsOn: true, reportsOn: true };

test("MC: เตือนยืนยัน 30 นาทีก่อนเริ่ม · ขาดไลฟ์ · ยังไม่บันทึกยอด · คำขอไลฟ์แทน", () => {
  const s = slot("s1", "host_a");
  const [a, b] = absInterval(s);
  assert.deepEqual(mcTasks("host_a", [s], a - 40, opts).map((t) => t.kind), []);
  assert.deepEqual(mcTasks("host_a", [s], a - 30, opts).map((t) => [t.kind, t.minutes]), [["CONFIRM", 30]]);
  assert.deepEqual(mcTasks("host_a", [s], b + 5, opts).map((t) => t.kind), ["MISSED"]);
  const confirmed = { ...s, action: act({ scheduleId: "s1", confirmedAt: "x" }) };
  assert.deepEqual(mcTasks("host_a", [confirmed], b + 5, opts).map((t) => t.kind), ["REPORT"]);
  assert.deepEqual(mcTasks("host_b", [s], a - 30, opts).map((t) => t.kind), [], "รอบของคนอื่นไม่เตือน");
  const ho = { ...s, action: act({ scheduleId: "s1", handoverStatus: "PENDING", handoverTo: "host_b", handoverAt: "t" }) };
  assert.deepEqual(mcTasks("host_b", [ho], a - 60, opts).map((t) => t.kind), ["HANDOVER_IN"]);
  assert.deepEqual(mcTasks("host_a", [ho], a - 10, opts).map((t) => t.kind), [], "ส่งคำขอคนแทนอยู่ = ยังไม่ต้องยืนยัน");
});

test("MC: Slot ว่างเฉพาะแพลตฟอร์มที่เปิด · ไม่แจ้งรอบที่ตัวเองยกเลิก · ส่งต่อแบบระบุคน คนอื่นไม่เห็น", () => {
  const open = { ...slot("s1", "host_a"), action: act({ scheduleId: "s1", cancelKind: "CANCEL" }) };
  const now = absInterval(open)[0] - 600;   // 10:00 วันเดียวกัน (อยู่ในช่วงประกาศ Slot ว่าง)
  assert.deepEqual(mcTasks("host_b", [open], now, opts).map((t) => t.kind), ["OPEN_SLOT"]);
  assert.deepEqual(mcTasks("host_b", [open], now, { ...opts, platforms: ["SHOPEE"] }).map((t) => t.kind), []);
  assert.deepEqual(mcTasks("host_a", [open], now, opts).map((t) => t.kind), []);
  const ho = { ...slot("s2", "host_a"), action: act({ scheduleId: "s2", handoverStatus: "PENDING", handoverTo: "host_b" }) };
  assert.deepEqual(mcTasks("host_c", [ho], now, opts).map((t) => t.kind), []);
});

test("แอดมิน: เลยเวลาเริ่ม 10 นาทียังไม่ยืนยัน · คำขอคนแทนที่รอตอบ · ขาดไลฟ์", () => {
  const s = slot("s1", "host_a");
  const [a, b] = absInterval(s);
  assert.deepEqual(adminTasks([s], a + 9, true).map((t) => t.kind), []);
  assert.deepEqual(adminTasks([s], a + 10, true).map((t) => [t.kind, t.minutes]), [["ADMIN_LATE", 10]]);
  assert.deepEqual(adminTasks([s], b, true).map((t) => t.kind), ["ADMIN_MISSED"]);
  assert.deepEqual(adminTasks([s], a + 10, false), [], "ยังไม่ติดตั้ง 017 = ไม่แจ้ง");
  const ho = { ...s, action: act({ scheduleId: "s1", handoverStatus: "PENDING", handoverTo: "host_b" }) };
  assert.deepEqual(adminTasks([ho], a - 60, true).map((t) => t.kind), ["ADMIN_HANDOVER"]);
});
