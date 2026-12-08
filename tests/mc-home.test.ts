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

test("recent lives: own finished slots only, newest first, cancelled excluded, at most 3", () => {
  const date = "2026-12-05", now = at(date, "10:00");
  const view = mcHomeOverview([
    slot("d1", "2026-12-01", "20:00", "22:00"),
    slot("d3", "2026-12-03", "09:00", "11:00"),
    slot("d3-late", "2026-12-03", "19:00", "21:00"),
    slot("d4-cancel", "2026-12-04", "10:00", "12:00", { status: "CANCELLED" }),
    slot("d4-report-cancel", "2026-12-04", "13:00", "14:00", { report: { status: "CANCELLED" } }),
    slot("today-done", date, "08:00", "09:30"),
    slot("live-now", date, "09:30", "10:30"),
    slot("later", date, "14:00", "15:00"),
  ], date, now);
  assert.deepEqual(view.recent.map((s) => s.id), ["today-done", "d3-late", "d3"]);
});

test("recent lives handle overnight slots and an empty history", () => {
  const date = "2026-12-05";
  const overnight = slot("night", "2026-12-04", "23:00", "01:00");
  assert.deepEqual(mcHomeOverview([overnight], date, at(date, "00:30")).recent, []);
  assert.deepEqual(mcHomeOverview([overnight], date, at(date, "01:00")).recent.map((s) => s.id), ["night"]);
  assert.deepEqual(mcHomeOverview([], date, at(date, "10:00")).recent, []);
});

test("countdown units can be translated", () => {
  assert.equal(countdownText(29 * 3600, { day: "d", hour: "h" }), "1 d 5 h");
});
