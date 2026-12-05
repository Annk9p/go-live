import { test } from "node:test";
import assert from "node:assert/strict";
import { activeMcTab, effectiveNavMode, showScheduleShortcuts, showPersonalSummary } from "../lib/mobile-nav.ts";

test("MC navigation follows deep routes and keeps schedule links grouped", () => {
  const paths: [string, string][] = [
    ["/schedule/me", "home"], ["/schedule/team", "schedule"],
    ["/platform/shopee", "schedule"], ["/shop", "schedule"],
    ["/team/members", "schedule"], ["/team/summary", "performance"],
    ["/announcements", "announcements"], ["/profile", "profile"],
  ];
  for (const [path, tab] of paths) assert.equal(activeMcTab(path), tab);
});

test("only an admin who is also an MC may choose the MC menu", () => {
  assert.equal(effectiveNavMode(false, true, "admin"), "mc");
  assert.equal(effectiveNavMode(false, false, null), "admin");
  assert.equal(effectiveNavMode(true, false, "mc"), "admin");
  assert.equal(effectiveNavMode(true, true, "mc"), "mc");
  assert.equal(effectiveNavMode(true, true, null), "admin");
});

test("personal summary query shows the signed-in host's view without changing ordinary admin summary", () => {
  assert.equal(showPersonalSummary(true, true, "me"), true);
  assert.equal(showPersonalSummary(true, true, null), false);
  assert.equal(showPersonalSummary(true, false, "me"), false);
  assert.equal(showPersonalSummary(false, true, null), true);
});

test("schedule shortcuts appear only on team and platform or shop schedules", () => {
  for (const path of ["/schedule/team", "/platform/shopee", "/platform/tiktok", "/shop"]) assert.equal(showScheduleShortcuts(path), true);
  for (const path of ["/schedule/me", "/team/members", "/team/summary", "/profile"]) assert.equal(showScheduleShortcuts(path), false);
});

test("MC personal full schedule keeps the schedule tab and shortcuts active after a deep link", () => {
  assert.equal(activeMcTab("/schedule/me", "all"), "schedule");
  assert.equal(activeMcTab("/schedule/me", null), "home");
  assert.equal(showScheduleShortcuts("/schedule/me", "all"), true);
  assert.equal(showScheduleShortcuts("/schedule/me", null), false);
});
