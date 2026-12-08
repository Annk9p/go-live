import { test } from "node:test";
import assert from "node:assert/strict";
import { devAck, devArchive, devList, devRead, devSave, emptyDevStore, pendingAcks, summaryText, type Announcement } from "../lib/announcements.ts";

const admin = { username: "admin", display_name: "Admin", role: "ADMIN" as const };
const fring = { username: "fring", display_name: "Fring", role: "EMPLOYEE" as const };
const aon = { username: "aon", display_name: "Aon", role: "EMPLOYEE" as const };
const names = { admin: "Admin" };
const T1 = "2026-12-08T03:00:00.000Z", T2 = "2026-12-08T04:00:00.000Z", T3 = "2026-12-08T05:00:00.000Z";

function seeded() {
  const a = devSave(emptyDevStore(), admin, { title: "ประชุมทีม", body: "พรุ่งนี้ 10 โมง", priority: "NORMAL", requires_ack: true }, T1);
  assert.ok(typeof a !== "string");
  const b = devSave(a.store, admin, { title: "  เปลี่ยนเวลาไลฟ์  ", body: "", priority: "URGENT", requires_ack: true }, T2);
  assert.ok(typeof b !== "string");
  return b.store;
}

test("only admins can create announcements; titles are required", () => {
  assert.equal(devSave(emptyDevStore(), fring, { title: "x", body: "", priority: "NORMAL", requires_ack: true }, T1), "FORBIDDEN");
  assert.equal(devSave(emptyDevStore(), admin, { title: "   ", body: "", priority: "NORMAL", requires_ack: true }, T1), "NO_NOTE");
  const store = seeded();
  assert.deepEqual(devList(store, fring, names, T3).items.map((a) => a.title), ["เปลี่ยนเวลาไลฟ์", "ประชุมทีม"]);
  assert.equal(devArchive(store, fring, 1), "FORBIDDEN");
});

test("opening an announcement does not acknowledge it", () => {
  const store = devRead(seeded(), fring, 1, T3);
  const view = devList(store, fring, names, T3);
  const one = view.items.find((a) => a.id === 1)!;
  assert.equal(one.read_at, T3);
  assert.equal(one.acked_at, null);
  assert.equal(view.unacked, 2);
});

test("acknowledgement is per person and keeps the first time", () => {
  const first = devAck(seeded(), fring, 2, T2)!;
  const again = devAck(first.store, fring, 2, T3)!;
  assert.equal(again.acked_at, T2);
  assert.equal(devList(again.store, fring, names, T3).unacked, 1);
  assert.equal(devList(again.store, aon, names, T3).unacked, 2); // อีกบัญชียังไม่รับทราบ
  assert.equal(devList(again.store, admin, names, T3).items.find((a) => a.id === 2)?.ack_count, 1);
  assert.equal(devList(again.store, fring, names, T3).items.find((a) => a.id === 2)?.ack_count, null);
});

test("archived announcements disappear for everyone and cannot be acknowledged", () => {
  const store = devArchive(seeded(), admin, 2);
  assert.ok(typeof store !== "string");
  assert.deepEqual(devList(store, fring, names, T3).items.map((a) => a.id), [1]);
  assert.equal(devAck(store, fring, 2, T3), null);
});

test("pending list shows urgent first, then newest; summary is shortened", () => {
  const mk = (id: number, priority: Announcement["priority"], publish_at: string, acked_at: string | null = null): Announcement =>
    ({ id, title: `#${id}`, body: "", priority, requires_ack: true, publish_at, author: "Admin", read_at: null, acked_at });
  assert.deepEqual(pendingAcks([mk(1, "NORMAL", T3), mk(2, "URGENT", T1), mk(3, "NORMAL", T2), mk(4, "URGENT", T3, T3)]).map((a) => a.id), [2, 1, 3]);
  assert.equal(summaryText("a  b\n c"), "a b c");
  assert.equal(summaryText("x".repeat(200), 10), `${"x".repeat(9)}…`);
});
