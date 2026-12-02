import { test } from "node:test";
import assert from "node:assert/strict";
import { elapsedText, homeOverview } from "../lib/home.ts";
import { dayIndex } from "../lib/time.ts";

const s = (id: string, date: string, start: string, end: string, extra: any = {}): any =>
  ({ id, date, startTime: start, endTime: end, platform: "SHOPEE", shopId: "s1", shopName: "A", hostId: "h1", status: "SCHEDULED", ...extra });
const shop = (id: string, platform: string, active = true): any => ({ id, platform, name: id, active, sortOrder: 0, createdAt: "" });
const at = (date: string, hhmm: string) => dayIndex(date) * 1440 + Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

test("home: กำลังไลฟ์ / กำลังจะเริ่ม / เสร็จแล้ว ตามเวลาปัจจุบัน รวมรอบข้ามเที่ยงคืนจากเมื่อวาน", () => {
  const list = [
    s("y1", "2026-12-01", "23:00", "01:00", { hostId: "h9" }),            // เมื่อวาน ข้ามเที่ยงคืน → กำลังไลฟ์
    s("y2", "2026-12-01", "10:00", "12:00"),                               // เมื่อวาน → นับเทียบ
    s("a", "2026-12-02", "00:00", "00:20", { report: { status: "DONE" } }), // จบแล้ว
    s("b", "2026-12-02", "00:10", "02:00", { platform: "TIKTOK", shopId: "t1", hostId: "h2" }), // กำลังไลฟ์
    s("c", "2026-12-02", "09:00", "11:00", { hostId: "h2" }),             // ยังไม่เริ่ม
    s("d", "2026-12-02", "08:00", "09:00"),                                // ยังไม่เริ่ม (ก่อน c)
    s("x", "2026-12-02", "08:00", "09:00", { status: "CANCELLED" }),      // ไม่นับ
    s("r", "2026-12-02", "00:15", "03:00", { report: { status: "CANCELLED" } }), // MC แจ้งยกเลิก → ไม่ถือว่ากำลังไลฟ์
  ];
  const o = homeOverview(list, [shop("s1", "SHOPEE"), shop("t1", "TIKTOK"), shop("s2", "SHOPEE"), shop("s3", "SHOPEE", false)], [], "2026-12-02", at("2026-12-02", "00:30"));
  assert.equal(o.today.length, 5);
  assert.equal(o.yesterdayCount, 2);
  assert.deepEqual(o.live.map((x) => x.id), ["y1", "b"]);
  assert.deepEqual(o.upcoming.map((x) => x.id), ["d", "c"]);
  assert.equal(o.hosts, 2);
  assert.deepEqual(o.byPlatform, [
    { platform: "SHOPEE", planned: 4, live: 1, done: 1 },
    { platform: "TIKTOK", planned: 1, live: 1, done: 0 },
  ]);
  assert.deepEqual(o.idleShops.map((x) => x.id), ["s2"]);
  assert.deepEqual(o.unrecorded.map((x) => x.id), []);
});

test("home: Conflict เฉพาะคู่ที่เกี่ยวกับวันนี้ · ยังไม่บันทึกผลนับเฉพาะหลังเริ่มใช้แอป", () => {
  const list = [
    s("p", "2026-12-02", "10:00", "12:00"), s("q", "2026-12-02", "11:00", "13:00"),
    s("m", "2026-12-05", "10:00", "12:00"), s("n", "2026-12-05", "11:00", "13:00"),
    s("u", "2026-12-02", "06:00", "07:00"), s("v", "2026-12-02", "07:00", "08:00", { beforeStart: true }),
  ];
  const o = homeOverview(list, [], [["q", "p"], ["m", "n"]], "2026-12-02", at("2026-12-02", "09:00"));
  assert.deepEqual(o.conflicts.map(([a, b]) => [a.id, b.id]), [["p", "q"]]);
  assert.deepEqual(o.unrecorded.map((x) => x.id), ["u"]);
  assert.equal(elapsedText(s("z", "2026-12-02", "07:28", "10:00"), at("2026-12-02", "09:00")), "ไลฟ์แล้ว 1 ชม. 32 นาที");
  assert.equal(elapsedText(s("z", "2026-12-02", "08:28", "10:00"), at("2026-12-02", "09:00")), "ไลฟ์แล้ว 32 นาที");
  assert.equal(elapsedText(s("z", "2026-12-02", "07:28", "10:00"), at("2026-12-02", "09:00"), "en"), "Live for 1 h 32 min");
});
