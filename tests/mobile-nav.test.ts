import { test } from "node:test";
import assert from "node:assert/strict";
import { activeMcTab, effectiveNavMode } from "../lib/mobile-nav.ts";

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
