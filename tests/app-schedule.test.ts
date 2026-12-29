import { isAppScope } from "../lib/plan-source.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cellKey, cellsToRows, checkPublish, clearCells, copyDays, copyFromMonth, hoursOf, lockReason, planClashes, planDiff, rowsToCells, sameWeekdayIn,
  type PlanRow,
} from "../lib/app-schedule.ts";
import { buildMonthWorkbook, listRows, matrixRows, roundStatus, tabName, toCsv } from "../lib/schedule-export.ts";
import { buildXlsx, colName, crc32, sheetNames } from "../lib/xlsx.ts";
import { mergeSlots, parseMatrixTab } from "../lib/sheet-matrix.ts";
import { buildPublished, hostIdOf, shopIdOf, type PublishedData } from "../lib/published.ts";
import { scheduleId } from "../lib/import.ts";
import { dayIndex } from "../lib/time.ts";
import type { Schedule } from "../lib/types.ts";

const SHOP = shopIdOf("SHOPEE", "EloopTH");
const shops = new Map([[SHOP, "EloopTH"]]);
const hosts = new Map([["host_ann", "Ann"], ["host_fring", "Fring"]]);
const abs = (date: string, hhmm: string) => dayIndex(date) * 1440 + Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

test("ช่องในตาราง → รอบ: ชั่วโมงติดกันของ MC เดียวกันรวมเป็นรอบเดียว · รหัสรอบเหมือนตอนอ่านจากชีต", () => {
  const cells = {
    [cellKey(SHOP, "2027-01-04", 10)]: "host_ann", [cellKey(SHOP, "2027-01-04", 11)]: "host_ann",
    [cellKey(SHOP, "2027-01-04", 12)]: "host_fring",
    [cellKey(SHOP, "2027-01-04", 23)]: "host_fring",
  };
  const rows = cellsToRows("SHOPEE", "2027-01", cells, shops, hosts);
  assert.deepEqual(rows.map((r) => `${r.startTime}-${r.endTime} ${r.hostName}`), ["10:00-12:00 Ann", "12:00-13:00 Fring", "23:00-00:00 Fring"]);
  const base = { platform: "SHOPEE" as const, shopId: SHOP, hostId: "host_ann", date: "2027-01-04", startTime: "10:00", endTime: "12:00" };
  assert.equal(rows[0].id, scheduleId(base));
  // กลับเป็นช่องได้เหมือนเดิม
  assert.deepEqual(rowsToCells(rows), cells);
  assert.deepEqual(hoursOf({ startTime: "22:00", endTime: "00:00" }), [22, 23]);
  // ช่องนอกเดือน / ร้านที่ไม่รู้จัก ไม่นับ
  assert.equal(cellsToRows("SHOPEE", "2027-01", { [cellKey(SHOP, "2027-02-01", 9)]: "host_ann", [cellKey("shp_x", "2027-01-01", 9)]: "host_ann" }, shops, hosts).length, 0);
});

test("รอบที่ล็อกคงเดิม และไม่ถูกรวมกับช่องข้างเคียงของ MC เดียวกัน", () => {
  const fixed: PlanRow = { id: "sch_fixed1", date: "2027-01-04", startTime: "10:00", endTime: "12:00", platform: "SHOPEE", shopId: SHOP, shopName: "EloopTH", hostId: "host_ann", hostName: "Ann" };
  const cells = { ...rowsToCells([fixed]), [cellKey(SHOP, "2027-01-04", 12)]: "host_ann", [cellKey(SHOP, "2027-01-04", 10)]: "host_fring" };
  const rows = cellsToRows("SHOPEE", "2027-01", cells, shops, hosts, [fixed]);
  assert.deepEqual(rows.map((r) => `${r.id === "sch_fixed1" ? "fixed" : "new"} ${r.startTime}-${r.endTime} ${r.hostName}`), ["fixed 10:00-12:00 Ann", "new 12:00-13:00 Ann"]);
});

test("ล็อกรอบ: บันทึกผลแล้ว · ยกเลิก/ส่งต่อ/จอง · เริ่มไปแล้ว", () => {
  const s = { date: "2027-01-04", startTime: "10:00", endTime: "12:00" };
  const before = abs("2027-01-04", "09:00");
  assert.equal(lockReason(s, before), null);
  assert.equal(lockReason(s, abs("2027-01-04", "10:00")), "STARTED");
  assert.equal(lockReason({ ...s, report: {} as Schedule["report"] }, before), "REPORT");
  const a = { confirmedAt: "x", cancelKind: null, bookedBy: null, handoverStatus: null } as unknown as Schedule["action"];
  assert.equal(lockReason({ ...s, action: a }, before), null); // ยืนยันอย่างเดียว แก้ได้
  assert.equal(lockReason({ ...s, action: { ...a!, cancelKind: "CANCEL" } }, before), "ACTION");
  assert.equal(lockReason({ ...s, action: { ...a!, handoverStatus: "DECLINED" } }, before), null);
  assert.equal(lockReason({ ...s, action: { ...a!, handoverStatus: "PENDING" } }, before), "ACTION");
});

test("คัดลอกจากเดือนก่อนตามวันในสัปดาห์ · คัดลอกสัปดาห์ · ล้าง — ไม่แตะช่องที่ล็อก", () => {
  // ม.ค. 2027: 1 = ศุกร์ · ธ.ค. 2026: ศุกร์แรก = 4
  assert.equal(sameWeekdayIn("2026-12", "2027-01-01"), "2026-12-04");
  assert.equal(sameWeekdayIn("2026-12", "2027-01-04"), "2026-12-07"); // จันทร์แรก
  assert.equal(sameWeekdayIn("2026-12", "2027-01-29"), "2026-12-25"); // ศุกร์ที่ 5 → ธ.ค. มีศุกร์ 4 ครั้ง → ใช้ศุกร์ที่ 4
  const src: PlanRow[] = ["2026-12-04", "2026-12-11"].map((date) => ({ id: date, date, startTime: "08:00", endTime: "10:00", platform: "SHOPEE", shopId: SHOP, shopName: "EloopTH", hostId: "host_fring", hostName: "Fring" }));
  const locked = new Set([cellKey(SHOP, "2027-01-08", 8)]);
  const cur = { [cellKey(SHOP, "2027-01-08", 8)]: "host_ann", [cellKey(SHOP, "2027-01-02", 5)]: "host_ann" };
  const out = copyFromMonth(src, "2026-12", "2027-01", cur, locked, new Set([SHOP]));
  assert.equal(out[cellKey(SHOP, "2027-01-01", 8)], "host_fring");
  assert.equal(out[cellKey(SHOP, "2027-01-01", 9)], "host_fring");
  assert.equal(out[cellKey(SHOP, "2027-01-08", 8)], "host_ann"); // ล็อกไว้
  assert.equal(out[cellKey(SHOP, "2027-01-08", 9)], "host_fring");
  assert.equal(out[cellKey(SHOP, "2027-01-02", 5)], undefined); // แทนที่ทั้งเดือน
  const wk = copyDays({ [cellKey(SHOP, "2027-01-04", 10)]: "host_ann", [cellKey(SHOP, "2027-01-11", 11)]: "host_fring" }, "2027-01", "2027-01-04", "2027-01-11", new Set(), new Set([SHOP]));
  assert.equal(wk[cellKey(SHOP, "2027-01-11", 10)], "host_ann");
  assert.equal(wk[cellKey(SHOP, "2027-01-11", 11)], undefined);
  const cleared = clearCells({ ...cur, [cellKey("shp_other", "2027-01-02", 5)]: "host_ann" }, locked, SHOP);
  assert.deepEqual(Object.keys(cleared).sort(), [cellKey(SHOP, "2027-01-08", 8), cellKey("shp_other", "2027-01-02", 5)].sort());
});

test("MC เวลาชนกัน: เทียบกับร้านอื่น / Platform อื่น · ชนขอบพอดีไม่นับ", () => {
  const r = (id: string, shopId: string, st: string, en: string, hostId = "host_ann"): PlanRow => ({ id, date: "2027-01-04", startTime: st, endTime: en, platform: "SHOPEE", shopId, shopName: shopId, hostId, hostName: hostId });
  const plan = [r("p1", SHOP, "10:00", "12:00"), r("p2", SHOP, "12:00", "13:00", "host_fring")];
  const others = [{ ...r("o1", "shp_tiktok_x", "11:00", "12:00"), platform: "TIKTOK" as const, status: "SCHEDULED" as const }, { ...r("o2", "shp_x", "12:00", "14:00"), status: "SCHEDULED" as const }];
  const c = planClashes(plan, others);
  assert.deepEqual([...c.keys()], ["p1"]);
  assert.deepEqual(c.get("p1"), ["o1"]);
});

test("ตรวจก่อนเผยแพร่: รอบที่ล็อก · รอบที่เริ่มแล้ว · MC ชน", () => {
  const r = (id: string, st: string, date = "2027-01-04"): PlanRow => ({ id, date, startTime: st, endTime: `${String(Number(st.slice(0, 2)) + 1).padStart(2, "0")}:00`, platform: "SHOPEE", shopId: SHOP, shopName: "EloopTH", hostId: "host_ann", hostName: "Ann" });
  const pub = [r("a", "10:00"), r("b", "14:00")];
  const now = abs("2027-01-04", "12:00");
  assert.deepEqual(checkPublish(pub, [r("a", "10:00")], new Set(["b"]), abs("2027-01-01", "00:00"), []), { ok: false, error: "LOCKED_ROUNDS", ids: ["b"] });
  assert.deepEqual(checkPublish(pub, [r("b", "14:00")], new Set(), now, []), { ok: false, error: "PAST_ROUNDS", ids: ["a"] });
  assert.deepEqual(checkPublish(pub, [...pub, r("c", "16:00")], new Set(), now, []), { ok: true });
  assert.equal(planDiff(pub, [r("a", "10:00"), r("c", "16:00")]).added[0].id, "c");
});

test("ดาวน์โหลดแบบตารางชีต → ระบบอ่านกลับได้รอบเดิม (รูปแบบเดียวกับชีตของทีม)", () => {
  const cells = { [cellKey(SHOP, "2027-01-04", 10)]: "host_ann", [cellKey(SHOP, "2027-01-04", 11)]: "host_ann", [cellKey(SHOP, "2027-01-31", 23)]: "host_fring" };
  const rows = cellsToRows("SHOPEE", "2027-01", cells, shops, hosts);
  const m = matrixRows("2027-01", [{ id: SHOP, name: "EloopTH" }], rows, hosts);
  assert.equal(m.length, 26);
  assert.deepEqual(m[0].slice(0, 5), ["", "ELOOPTH", "", "Fri", "Sat"]);
  assert.equal(m[2][2], "00:00 - 01:00");
  assert.equal(m[25][2], "23:00 - 00:00");
  for (const name of [tabName("SHOPEE", "2027-01"), tabName("SHOPEE", "2027-01", true)]) {
    const back = parseMatrixTab(m, name)!;
    assert.deepEqual(back.errors, []);
    const merged = mergeSlots(back.slots);
    assert.deepEqual(merged.map((s) => [s.date, s.startTime, s.endTime, s.host]), [["2027-01-04", "10:00", "12:00", "ANN"], ["2027-01-31", "23:00", "00:00", "FRING"]]);
    // รหัสรอบที่ได้จากการอ่านไฟล์ = รหัสรอบในระบบ
    const ids = merged.map((s) => scheduleId({ platform: "SHOPEE", shopId: SHOP, hostId: hostIdOf(s.host), date: s.date, startTime: s.startTime, endTime: s.endTime }));
    assert.deepEqual(ids, rows.map((r) => r.id));
  }
  const csv = toCsv([["a,b", 'x"y', 1]]);
  assert.equal(csv, '﻿"a,b","x""y",1\r\n');
});

test("สถานะในไฟล์รายการ: บันทึกผล · ยกเลิก+จอง · ส่งต่อ · รอยืนยัน", () => {
  const base: Schedule = { id: "s", date: "2027-01-04", startTime: "10:00", endTime: "12:00", platform: "SHOPEE", shopId: SHOP, shopName: "EloopTH", hostId: "host_ann", hostName: "Ann", status: "SCHEDULED", source: "app:admin", importRef: null, updatedAt: "" };
  const before = abs("2027-01-03", "00:00");
  assert.equal(roundStatus(base, before).status, "รอยืนยัน");
  assert.equal(roundStatus(base, abs("2027-01-05", "00:00")).status, "ยังไม่บันทึกผล");
  const act = { cancelKind: "CANCEL", cancelLead: "OVER_24H", bookedBy: "host_fring", bookedByName: "Fring", note: "" } as unknown as Schedule["action"];
  assert.deepEqual(roundStatus({ ...base, action: act }, before), { status: "ยกเลิก", detail: "> 24 ชม. · Fring จองแทน" });
  const ho = { cancelKind: "HANDOVER", cancelLead: "OVER_24H", handoverStatus: "ACCEPTED", handoverTo: "host_fring", handoverToName: "Fring", note: "" } as unknown as Schedule["action"];
  assert.deepEqual(roundStatus({ ...base, action: ho }, before), { status: "ยกเลิก", detail: "> 24 ชม. · ส่งต่อให้ Fring" });
  const rep = { status: "PARTIAL", hostId: "host_ann", liveHostId: "host_ann", liveHostName: "Ann" } as unknown as Schedule["report"];
  assert.equal(roundStatus({ ...base, report: rep }, before).status, "ไลฟ์ไม่ครบเวลา");
  const rows = listRows([{ ...base, report: rep }], before);
  assert.deepEqual(rows[0].slice(0, 10), ["2027-01-04", "จ.", "10:00", "12:00", 2, "Shopee", "EloopTH", "Ann", "Ann", "ไลฟ์ไม่ครบเวลา"]);
});

test("Excel: ชื่อคอลัมน์ · ชื่อแท็บที่ Excel ยอมรับ · CRC32", () => {
  assert.deepEqual([0, 25, 26, 33, 701, 702].map(colName), ["A", "Z", "AA", "AH", "ZZ", "AAA"]);
  assert.deepEqual(sheetNames(["Shopee 01/2027", "Shopee 01-2027", "x".repeat(40)]), ["Shopee 01-2027", "Shopee 01-2027 2", "x".repeat(31)]);
  assert.equal(crc32(new TextEncoder().encode("123456789")).toString(16), "cbf43926");
});

test("Excel: ไฟล์ .xlsx หลายแท็บเปิดได้และข้อมูลครบ (ตรวจด้วย Python zipfile)", (t) => {
  const rows = cellsToRows("SHOPEE", "2027-01", { [cellKey(SHOP, "2027-01-04", 10)]: "host_ann" }, shops, hosts);
  const bytes = buildMonthWorkbook("2027-01", [{ platform: "SHOPEE", shops: [{ id: SHOP, name: "EloopTH" }], rows }, { platform: "TIKTOK", shops: [], rows: [] }], [], new Map([["host_ann", { name: "Ann", color: "#3366cc" }]]), 0);
  const dir = mkdtempSync(join(tmpdir(), "xlsx-"));
  const file = join(dir, "t.xlsx");
  writeFileSync(file, bytes);
  let out: string;
  try {
    out = execFileSync("python3", ["-I", "-c", `
import sys, zipfile, re
z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None
wb = z.read("xl/workbook.xml").decode()
print("|".join(re.findall(r'<sheet name="([^"]+)"', wb)))
s1 = z.read("xl/worksheets/sheet1.xml").decode()
print("ANN" in s1, "ELOOPTH" in s1, 'state="frozen"' in s1)
import xml.dom.minidom
for n in z.namelist():
    if n.endswith(".xml") or n.endswith(".rels"): xml.dom.minidom.parseString(z.read(n))
print("xml-ok")
`, file], { encoding: "utf8" });
  } catch (e) {
    t.skip(`ไม่มี python3 (${(e as Error).message.slice(0, 40)})`);
    return;
  }
  assert.deepEqual(out.trim().split("\n"), ["Shopee 01-2027|Tiktok 01-2027|รายการรอบ 01-2027|สรุป MC 01-2027", "True True True", "xml-ok"]);
  assert.ok(buildXlsx([{ name: "a", rows: [["x", 1]] }]).length > 500);
});

test("Sync จากชีต: เดือนที่ทำในแอปไม่ใช้ข้อมูลจากแท็บ และคงรอบเดิมไว้", () => {
  const appRow: Schedule = { id: "sch_app1", date: "2027-01-04", startTime: "10:00", endTime: "12:00", platform: "SHOPEE", shopId: SHOP, shopName: "EloopTH", hostId: "host_ann", hostName: "Ann", status: "SCHEDULED", source: "app:admin", importRef: null, updatedAt: "" };
  const previous = { version: 1, generatedAt: "", hash: "", source: { title: "", url: "" }, tabs: [], shops: [], members: [], schedules: [appRow] } as PublishedData;
  const sheetRows = matrixRows("2027-01", [{ id: SHOP, name: "EloopTH" }], [{ ...appRow, hostId: "host_fring", hostName: "Fring", startTime: "14:00", endTime: "15:00" }], hosts);
  const decRows = matrixRows("2026-12", [{ id: SHOP, name: "EloopTH" }], [{ ...appRow, date: "2026-12-04" }], hosts);
  const tabs = [
    { name: "Shopee 01/2027", result: parseMatrixTab(sheetRows, "Shopee 01/2027") },
    { name: "Shopee 12/2026", result: parseMatrixTab(decRows, "Shopee 12/2026") },
  ];
  const d = buildPublished(tabs, { title: "t", url: "u", now: "2026-12-09T00:00:00Z", previous, plan: { appFrom: "2027-01" } });
  assert.deepEqual(d.tabs.map((x) => x.status), ["APP_MANAGED", "OK"]);
  assert.deepEqual(d.schedules.map((s) => [s.date, s.hostId]), [["2026-12-04", "host_ann"], ["2027-01-04", "host_ann"]]);
  assert.ok(d.members.some((m) => m.id === "host_ann"));
  // ยังไม่ได้รัน 020 (appFrom ว่าง) = เหมือนเดิมทุกอย่าง
  const old = buildPublished(tabs, { title: "t", url: "u", now: "2026-12-09T00:00:00Z", previous });
  assert.deepEqual(old.schedules.map((s) => s.hostId).sort(), ["host_ann", "host_fring"]);
});

test("เลือกแหล่งตารางรายเดือน + Platform: ที่เลือกไว้ใช้ก่อน \"ทำในแอปตั้งแต่เดือน\"", () => {
  const cfg = { appFrom: "2027-01", sources: { "SHOPEE|2027-01": "SHEET", "TIKTOK|2026-12": "APP" } } as const;
  assert.equal(isAppScope(cfg, "SHOPEE", "2027-01"), false);
  assert.equal(isAppScope(cfg, "TIKTOK", "2027-01"), true, "ไม่ได้เลือก = ตามเดือนเริ่ม");
  assert.equal(isAppScope(cfg, "SHOPEE", "2027-02"), true);
  assert.equal(isAppScope(cfg, "TIKTOK", "2026-12"), true);
  assert.equal(isAppScope(cfg, "SHOPEE", "2026-12"), false);
  assert.equal(isAppScope({ appFrom: "2027-01", sources: null }, "SHOPEE", "2027-01"), true, "ยังไม่ได้รัน 039");
  assert.equal(isAppScope({ appFrom: null, sources: null }, "SHOPEE", "2027-01"), false, "ยังไม่ได้รัน 020");
});

test("Sync จากชีต: เลือก Google Sheets ให้ Shopee 01/2027 = อ่านแท็บนั้น · TikTok เดือนเดียวกันยังทำในแอป", () => {
  const TK = "shp_tiktok_eloopth";
  const row = (platform: "SHOPEE" | "TIKTOK", id: string, host: string): Schedule => ({ id, date: "2027-01-04", startTime: "10:00", endTime: "12:00", platform, shopId: platform === "SHOPEE" ? SHOP : TK, shopName: "EloopTH", hostId: `host_${host.toLowerCase()}`, hostName: host, status: "SCHEDULED", source: "app:admin", importRef: null, updatedAt: "" });
  const previous = { version: 1, generatedAt: "", hash: "", source: { title: "", url: "" }, tabs: [], shops: [], members: [], schedules: [row("SHOPEE", "sch_app1", "Ann"), row("TIKTOK", "sch_app2", "Ann")] } as PublishedData;
  const sheet = (pf: "SHOPEE" | "TIKTOK") => matrixRows("2027-01", [{ id: pf === "SHOPEE" ? SHOP : TK, name: "EloopTH" }], [{ ...row(pf, "x", "Fring"), startTime: "14:00", endTime: "15:00" }], hosts);
  const tabs = ["Shopee 01/2027", "Tiktok 01/2027"].map((name) => ({ name, result: parseMatrixTab(sheet(name.startsWith("S") ? "SHOPEE" : "TIKTOK"), name) }));
  const d = buildPublished(tabs, { title: "t", url: "u", now: "2026-12-29T00:00:00Z", previous, plan: { appFrom: "2027-01", sources: { "SHOPEE|2027-01": "SHEET" } } });
  assert.deepEqual(d.tabs.map((x) => x.status), ["OK", "APP_MANAGED"]);
  assert.deepEqual(d.schedules.map((s) => [s.platform, s.hostId]).sort(), [["SHOPEE", "host_fring"], ["TIKTOK", "host_ann"]]);
});
