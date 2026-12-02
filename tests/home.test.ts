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

test("home: กรอง Platform — ทุกส่วนนับเฉพาะ Platform ที่เลือก · MC ไม่นับซ้ำ", () => {
  const list = [
    s("s1", "2026-12-02", "08:00", "10:00", { hostId: "h1" }),
    s("s2", "2026-12-02", "12:00", "14:00", { hostId: "h1" }),                               // MC เดิม → นับ 1 คน
    s("s3", "2026-12-01", "10:00", "12:00", { hostId: "h3" }),                               // เมื่อวาน Shopee
    s("t1", "2026-12-02", "08:30", "11:00", { platform: "TIKTOK", shopId: "t1", hostId: "h1" }), // ซ้อนกับ s1 (MC เดียวกัน)
    s("t2", "2026-12-02", "15:00", "16:00", { platform: "TIKTOK", shopId: "t1", hostId: "h2" }),
  ];
  const shops = [shop("s1", "SHOPEE"), shop("sx", "SHOPEE"), shop("t1", "TIKTOK"), shop("tx", "TIKTOK")];
  const now = at("2026-12-02", "09:00");
  const all = homeOverview(list, shops, [["s1", "t1"]], "2026-12-02", now);
  const sp = homeOverview(list, shops, [["s1", "t1"]], "2026-12-02", now, "SHOPEE");
  const tt = homeOverview(list, shops, [["s1", "t1"]], "2026-12-02", now, "TIKTOK");
  assert.equal(all.today.length, 4); assert.equal(all.hosts, 2);
  assert.deepEqual(sp.today.map((x) => x.id), ["s1", "s2"]);
  assert.equal(sp.hosts, 1);
  assert.equal(sp.yesterdayCount, 1); assert.equal(tt.yesterdayCount, 0);
  assert.deepEqual(sp.live.map((x) => x.id), ["s1"]);
  assert.deepEqual(tt.live.map((x) => x.id), ["t1"]);
  assert.deepEqual(tt.upcoming.map((x) => x.id), ["t2"]);
  assert.deepEqual(sp.byPlatform.map((x) => x.platform), ["SHOPEE"]);
  assert.deepEqual(tt.byPlatform, [{ platform: "TIKTOK", planned: 2, live: 1, done: 0 }]);
  assert.deepEqual(sp.idleShops.map((x) => x.id), ["sx"]);
  assert.deepEqual(tt.idleShops.map((x) => x.id), ["tx"]);
  // Conflict ข้าม Platform เห็นได้จากทั้งสองมุมมอง
  assert.equal(sp.conflicts.length, 1); assert.equal(tt.conflicts.length, 1);
});
