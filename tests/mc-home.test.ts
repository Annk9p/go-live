import { test } from "node:test";
import assert from "node:assert/strict";
import { mcHomeOverview, countdownText } from "../lib/mc-home.ts";
import { dayIndex } from "../lib/time.ts";

const at = (date: string, time: string) => dayIndex(date) * 1440 + Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const slot = (id: string, date: string, startTime: string, endTime: string, extra: Record<string, unknown> = {}): any =>
  ({ id, date, startTime, endTime, hostId: "me", shopId: id, shopName: id, platform: "SHOPEE", status: "SCHEDULED", ...extra });

test("MC home counts only today's non-cancelled own slots; completion follows scheduled end time", () => {
  const date = "2026-12-05", now = at(date, "10:00");
  const view = mcHomeOverview([
    slot("later", date, "14:00", "15:00"),
    slot("past", date, "08:00", "09:00"),
    slot("live", date, "09:30", "10:30"),
    slot("cancel", date, "12:00", "13:00", { status: "CANCELLED" }),
    slot("tomorrow", "2026-12-06", "08:00", "09:00"),
  ], date, now);
  assert.equal(view.total, 3);
  assert.equal(view.completed, 1);
  assert.equal(view.waiting, 1);
  assert.deepEqual(view.today.map((s) => s.id), ["past", "live", "cancel", "later"]);
  assert.equal(view.next?.id, "later");
});

test("MC home has no upcoming live when all remaining slots were cancelled or already started", () => {
  const date = "2026-12-05", now = at(date, "10:00");
  const view = mcHomeOverview([
    slot("live", date, "09:00", "11:00"),
    slot("cancel", date, "12:00", "13:00", { report: { status: "CANCELLED" } }),
  ], date, now);
  assert.equal(view.next, null);
  assert.equal(view.total, 1);
  assert.equal(view.waiting, 0);
});

test("countdown shows real seconds remaining until the scheduled start", () => {
  assert.equal(countdownText(90), "01:30");
  assert.equal(countdownText(3661), "1:01:01");
  assert.equal(countdownText(-3), "00:00");
  assert.equal(countdownText(29 * 3600 + 22 * 60 + 38), "1 วัน 5 ชม."); // เกิน 24 ชม. แสดงเป็นวัน + ชั่วโมง
  assert.equal(countdownText(48 * 3600 + 59), "2 วัน");
  assert.equal(countdownText(23 * 3600 + 59 * 60 + 59), "23:59:59");
});
