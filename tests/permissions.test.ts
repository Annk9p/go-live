import { test } from "node:test";
import assert from "node:assert/strict";
import { ADMIN_MODULES, canDo, cleanPerms, isMasterUser, levelOf, permSummary } from "../lib/permissions.ts";

const master = { role: "ADMIN" as const, active: true, admin_level: "MASTER" as const, admin_perms: { users: "none" as const } };
const sub = { role: "ADMIN" as const, active: true, admin_level: "SUB" as const, admin_perms: { users: "view" as const, commission: "none" as const } };
const oldAdmin = { role: "ADMIN" as const, active: true };   // ก่อนรัน 034: ไม่มี admin_level
const mc = { role: "EMPLOYEE" as const, active: true, admin_level: null, admin_perms: { users: "manage" as const } };

test("master can do everything regardless of stored perms", () => {
  for (const m of ADMIN_MODULES) assert.equal(canDo(master, m.id, "manage"), true);
  assert.equal(isMasterUser(master), true);
});

test("sub admin follows perms; missing module = manage", () => {
  assert.equal(canDo(sub, "users", "view"), true);
  assert.equal(canDo(sub, "users", "manage"), false);
  assert.equal(canDo(sub, "commission", "view"), false);
  assert.equal(canDo(sub, "schedule", "manage"), true);
  assert.equal(levelOf(sub, "users"), "view");
  assert.equal(levelOf(sub, "commission"), "none");
  assert.equal(isMasterUser(sub), false);
});

test("before migration 034 every admin keeps full access", () => {
  for (const m of ADMIN_MODULES) assert.equal(canDo(oldAdmin, m.id, "manage"), true);
  assert.equal(isMasterUser(oldAdmin), false);
});

test("employees and inactive admins get nothing", () => {
  assert.equal(canDo(mc, "users", "view"), false);
  assert.equal(canDo({ ...master, active: false }, "users", "view"), false);
  assert.equal(canDo(null, "users"), false);
});

test("summary and cleaning", () => {
  assert.equal(permSummary({}), "จัดการได้ทุกหมวด");
  assert.equal(permSummary({ users: "view", commission: "none" }), "จัดการได้ 7 · ดูได้ 1 · ไม่เห็น 1");
  assert.deepEqual(cleanPerms({ users: "view", foo: "manage", shops: "edit" } as never), { users: "view" });
});
