import test from "node:test";
import assert from "node:assert/strict";
import { enabledPlatforms, showsSlot, togglePlatform } from "../lib/mc-platforms.ts";
import { linkParts, summaryParts } from "../lib/announcements.ts";

test("แพลตฟอร์มที่ MC ไลฟ์: ค่าว่าง = ทั้ง 2 · ปิดตัวสุดท้ายไม่ได้ · รอบของตัวเองเห็นเสมอ", () => {
  assert.deepEqual(enabledPlatforms(null), ["SHOPEE", "TIKTOK"]);
  assert.deepEqual(enabledPlatforms(undefined), ["SHOPEE", "TIKTOK"]);
  assert.deepEqual(enabledPlatforms(["TIKTOK"]), ["TIKTOK"]);
  assert.deepEqual(enabledPlatforms(["X"]), ["SHOPEE", "TIKTOK"]);
  assert.deepEqual(togglePlatform(["SHOPEE", "TIKTOK"], "TIKTOK"), ["SHOPEE"]);
  assert.equal(togglePlatform(["SHOPEE"], "SHOPEE"), null);
  assert.deepEqual(togglePlatform(["TIKTOK"], "SHOPEE"), ["SHOPEE", "TIKTOK"]);
  assert.equal(showsSlot(["SHOPEE"], "host_a", { hostId: "host_b", platform: "TIKTOK" }), false);
  assert.equal(showsSlot(["SHOPEE"], "host_a", { hostId: "host_a", platform: "TIKTOK" }), false); // ปิดแล้ว = ไม่แสดงแม้เป็นรอบของตัวเอง
  assert.equal(showsSlot(["SHOPEE"], "host_a", { hostId: "host_b", platform: "SHOPEE" }), true);
});

test("ลิงก์ในประกาศ: http/https/www กดได้ · ตัดวรรคตอนท้าย · ข้อความอื่นคงเดิม", () => {
  assert.deepEqual(linkParts("ดูที่ https://example.com/a?b=1. ขอบคุณ"), [
    { text: "ดูที่ " }, { text: "https://example.com/a?b=1", href: "https://example.com/a?b=1" }, { text: ". ขอบคุณ" },
  ]);
  assert.deepEqual(linkParts("www.go.live (ฟอร์ม)"), [{ text: "www.go.live", href: "https://www.go.live" }, { text: " (ฟอร์ม)" }]);
  assert.deepEqual(linkParts("(https://x.co/p)"), [{ text: "(" }, { text: "https://x.co/p", href: "https://x.co/p" }, { text: ")" }]);
  assert.deepEqual(linkParts("ไม่มีลิงก์"), [{ text: "ไม่มีลิงก์" }]);
  assert.equal(linkParts("javascript:alert(1)").some((x) => x.href), false);
});

test("สรุปประกาศ: ลิงก์ที่ถูกตัดยังพาไป URL เต็ม", () => {
  const body = `${"ก".repeat(100)} https://example.com/very/long/path/form?id=12345`;
  const parts = summaryParts(body, 120);
  const link = parts.find((x) => x.href);
  assert.equal(link?.href, "https://example.com/very/long/path/form?id=12345");
  assert.ok(parts.map((x) => x.text).join("").endsWith("…"));
});
