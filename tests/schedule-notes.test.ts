import { test } from "node:test";
import assert from "node:assert/strict";
import { dayOffItems, holidayText, noteLanes, notesFor, textOn, validNote, HOLIDAY_ALL_COLOR, HOLIDAY_SOME_COLOR, type ScheduleNote } from "../lib/schedule-notes.ts";
import { contrast, mcColors, matrixRows, isWorkHour } from "../lib/schedule-export.ts";
import { monthDates } from "../lib/app-schedule.ts";
import { assignHostColors } from "../lib/published.ts";

const n = (id: string, from: string, to: string, platform: ScheduleNote["platform"] = null): ScheduleNote => ({ id, from, to, platform, text: `note ${id}`, color: "#1D4ED8" });

test("validNote: ช่วงวันที่ ข้อความ สี Platform", () => {
  assert.equal(validNote({ from: "2027-01-11", to: "2027-01-15", text: "12.12", color: "#1D4ED8", platform: null }), true);
  assert.equal(validNote({ from: "2027-01-15", to: "2027-01-11", text: "x", color: "#1D4ED8", platform: null }), false);
  assert.equal(validNote({ from: "2027-01-01", to: "2027-01-01", text: "  ", color: "#1D4ED8", platform: null }), false);
  assert.equal(validNote({ from: "2027-01-01", to: "2027-01-01", text: "x", color: "red", platform: null }), false);
  assert.equal(validNote({ from: "2027-01-01", to: "2027-01-01", text: "x".repeat(81), color: "#1D4ED8", platform: "SHOPEE" }), false);
  assert.equal(validNote({ from: "2027-01-01", to: "2027-04-01", text: "x", color: "#1D4ED8", platform: "TIKTOK" }), false);
});

test("notesFor + noteLanes: กรอง Platform/เดือน · จัดแถวไม่ทับกัน · ตัดส่วนนอกเดือน", () => {
  const dates = monthDates("2027-01");
  const list = notesFor([n("a", "2027-01-11", "2027-01-15"), n("b", "2027-01-14", "2027-01-16", "SHOPEE"), n("c", "2027-01-20", "2027-01-20", "TIKTOK"), n("d", "2026-12-30", "2027-01-02")], "SHOPEE", dates);
  assert.deepEqual(list.map((x) => x.id), ["d", "a", "b"]);
  const lanes = noteLanes(list, dates);
  assert.equal(lanes.length, 2);
  assert.deepEqual(lanes[0].map((l) => [l.item.id, l.start, l.span]), [["d", 0, 2], ["a", 10, 5]]);
  assert.deepEqual(lanes[1].map((l) => [l.item.id, l.start, l.span]), [["b", 13, 3]]);
});

test("mcColors: ตัวอักษรกับพื้นโทนเดียวกัน คอนทราสต์ ≥ 5.5:1 ทุกสีของ MC", () => {
  const names = Array.from({ length: 48 }, (_, i) => `MC${i}`);
  for (const hex of assignHostColors(names).values()) {
    const c = mcColors(hex);
    assert.ok(contrast(c.fg, c.bg) >= 5.5, `${hex} → ${c.fg} on ${c.bg} = ${contrast(c.fg, c.bg).toFixed(2)}`);
  }
  assert.deepEqual(mcColors("bad"), { bg: "#F1F3F6", fg: "#1F2937" });
});

test("เวลางาน 08:00–16:00 · CSV แบบชีตมีแถว Campaign", () => {
  assert.deepEqual([7, 8, 15, 16].map(isWorkHour), [false, true, true, false]);
  const rows = matrixRows("2027-01", [], [], new Map(), [n("a", "2027-01-11", "2027-01-15")], "SHOPEE");
  assert.equal(rows.length, 1);
  assert.equal(rows[0][1], "Campaign");
  assert.equal(rows[0][3 + 10], "note a (11–15)");
});

test("แถว Day Off: วันหยุดพิเศษ (ทุกคน = ดำ · บางคน = ฟ้า + ชื่อ MC) + วันหยุดแจ้งเฉยๆ · แคมเปญไม่ปน", () => {
  const dates = monthDates("2027-01");
  const name = (id: string) => ({ host_fah: "Fah", host_bow: "Bow" })[id] ?? id;
  const hol = [
    { id: "1", from: "2027-01-01", to: "2027-01-01", name: "Day Off", hostIds: [] },
    { id: "2", from: "2027-01-05", to: "2027-01-06", name: "พักร้อน", hostIds: ["host_fah"] },
    { id: "3", from: "2027-01-08", to: "2027-01-08", name: "ฟ้าพักร้อน Fah", hostIds: ["host_fah"] },
    { id: "4", from: "2027-02-01", to: "2027-02-02", name: "นอกเดือน", hostIds: [] },
  ];
  const notes: ScheduleNote[] = [{ ...n("o", "2027-01-07", "2027-01-07"), text: "OFFICE หยุด", color: "#FDE047", kind: "DAYOFF" }, n("c", "2027-01-11", "2027-01-15")];
  const items = dayOffItems(notes, hol, "SHOPEE", dates, name);
  assert.deepEqual(items.map((i) => [i.text, i.color]), [["Day Off", HOLIDAY_ALL_COLOR], ["พักร้อน · Fah", HOLIDAY_SOME_COLOR], ["OFFICE หยุด", "#FDE047"], ["ฟ้าพักร้อน Fah", HOLIDAY_SOME_COLOR]]);
  assert.deepEqual(notesFor(notes, "SHOPEE", dates).map((x) => x.id), ["c"]);
  assert.equal(holidayText({ id: "9", from: "", to: "", name: "หยุด", hostIds: ["host_fah", "host_bow"] }, name), "หยุด · Fah, Bow");
  assert.equal(textOn("#FDE047"), "#111827");
  assert.equal(textOn("#111827"), "#FFFFFF");
  const rows = matrixRows("2027-01", [], [], new Map([["host_fah", "Fah"]]), notes, "SHOPEE", hol);
  assert.deepEqual(rows.map((r) => r[1]), ["Campaign", "Day Off"]);
  assert.equal(rows[1][3 + 4], "พักร้อน · Fah (05–06)");
  assert.equal(validNote({ ...notes[0], kind: "DAYOFF" }), true);
  assert.equal(validNote({ ...notes[0], kind: "X" as never }), false);
});
