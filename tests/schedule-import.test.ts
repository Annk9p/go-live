import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cellKey, cellsToRows } from "../lib/app-schedule.ts";
import { buildMonthWorkbook, matrixRows } from "../lib/schedule-export.ts";
import { hostIdOf, shopIdOf } from "../lib/published.ts";
import { readXlsx } from "../lib/xlsx-read.ts";
import { applyScope, loadSheets, nameIndex, splitScopes, suggest, type Resolver } from "../lib/schedule-import.ts";
import { monthInText, parseFlexDate, readSchedule, type ReadCtx, type SheetResult } from "../lib/schedule-read.ts";

const SHOP = shopIdOf("SHOPEE", "EloopTH"), OTHER = shopIdOf("SHOPEE", "MoovTH");
const ctx: ReadCtx = {
  month: "2027-01", fileName: "schedule.xlsx", hosts: ["Ann", "Fring", "Eve"],
  shops: [{ platform: "SHOPEE", name: "EloopTH" }, { platform: "SHOPEE", name: "MoovTH" }, { platform: "TIKTOK", name: "EloopTH" }, { platform: "TIKTOK", name: "MoovTH" }],
};
const res: Resolver = { platform: (e) => e.platform, shop: (p, e) => (e.shop ? shopIdOf(p, e.shop) : null), host: (n) => hostIdOf(n) };
const read = (rows: (string | number)[][], over: Partial<ReadCtx> & { tab?: string; merges?: [number, number, number, number][] } = {}): SheetResult =>
  readSchedule([{ name: over.tab ?? "Sheet1", rows: rows.map((r) => r.map(String)), merges: over.merges }], { ...ctx, ...over })[0];
const brief = (r: SheetResult) => r.entries.map((e) => `${e.date.slice(5)} ${e.startTime}-${e.endTime} ${e.platform ?? "?"} ${e.shop ?? "?"} ${e.host}`).sort();

const original = { [cellKey(SHOP, "2027-01-04", 10)]: "host_ann", [cellKey(SHOP, "2027-01-04", 11)]: "host_ann", [cellKey(SHOP, "2027-01-31", 23)]: "host_fring" };

test("นำเข้า: ไฟล์ Excel ที่ดาวน์โหลดจากแอป อ่านกลับได้ช่องตรงเดิม", async () => {
  const rows = cellsToRows("SHOPEE", "2027-01", original, new Map([[SHOP, "EloopTH"]]), new Map([["host_ann", "Ann"], ["host_fring", "Fring"]]));
  const bytes = buildMonthWorkbook("2027-01", [{ platform: "SHOPEE", shops: [{ id: SHOP, name: "EloopTH" }], rows }, { platform: "TIKTOK", shops: [], rows: [] }], [],
    new Map([["host_ann", { name: "Ann", color: "#3366cc" }], ["host_fring", { name: "Fring", color: "#cc3366" }]]), 0);
  const sheets = await loadSheets("x.xlsx", bytes);
  assert.deepEqual(sheets.map((s) => s.name).slice(0, 2), ["Shopee 01-2027", "Tiktok 01-2027"]);
  const r = readSchedule(sheets, { ...ctx, month: "2027-05" });
  assert.deepEqual(r.map((x) => x.kind).slice(0, 2), ["TEAM", "NONE"]);
  const { scopes } = splitScopes([r[0]], res);
  assert.equal(scopes.length, 1);
  assert.equal(scopes[0].key, "SHOPEE|2027-01");
  assert.deepEqual(applyScope({}, scopes[0], new Set(), "replace").cells, original);
});

test("นำเข้า: Excel แบบบีบอัด + shared strings + ช่องผสาน", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "xlsxr-"));
  const file = join(dir, "g.xlsx");
  try {
    execFileSync("python3", ["-I", "-c", `
import sys, zipfile
ss = ["ELOOPTH", "Mon", "08:00 - 09:00", "ann", "09:00 - 10:00", "A &amp; B"]
si = "".join(f"<si><t>{s}</t></si>" for s in ss)
days = "".join(f'<c r="{chr(68 + i)}2"><v>{i + 1}</v></c>' for i in range(7))
sheet = ('<worksheet><sheetData>'
  '<row r="1"><c r="B1" t="s"><v>0</v></c><c r="D1" t="s"><v>1</v></c></row>'
  f'<row r="2">{days}</row>'
  '<row r="3"><c r="C3" t="s"><v>2</v></c><c r="E3" t="s"><v>3</v></c></row>'
  '<row r="4"><c r="C4" t="s"><v>4</v></c></row>'
  '</sheetData><mergeCells count="1"><mergeCell ref="E3:E4"/></mergeCells></worksheet>')
z = zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED)
z.writestr("xl/workbook.xml", '<workbook xmlns:r="r"><sheets><sheet name="Notes" sheetId="1" r:id="rId9"/><sheet name="Shopee 1/2027" sheetId="2" r:id="rId1"/></sheets></workbook>')
z.writestr("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId9" Target="/xl/worksheets/sheet9.xml"/></Relationships>')
z.writestr("xl/sharedStrings.xml", f"<sst>{si}</sst>")
z.writestr("xl/worksheets/sheet1.xml", sheet)
z.writestr("xl/worksheets/sheet9.xml", '<x:worksheet><x:sheetData><x:row r="1"><x:c r="A1" t="s"><x:v>5</x:v></x:c></x:row></x:sheetData></x:worksheet>')
z.close()
`, file]);
  } catch { t.skip("ไม่มี python3"); return; }
  const sheets = await readXlsx(new Uint8Array(readFileSync(file)));
  rmSync(dir, { recursive: true, force: true });
  assert.equal(sheets[0].rows[0][0], "A & B");
  assert.deepEqual(sheets[1].merges, [[2, 4, 3, 4]]);
  const r = readSchedule(sheets, ctx);
  assert.deepEqual(brief(r[1]), ["01-02 08:00-10:00 SHOPEE ELOOPTH ann".replace("ann", "ANN")]); // ผสาน 2 แถว = 2 ชั่วโมง
});

test("แบบรายการ: หัวไทย · พ.ศ. · ช่วงเวลาหลายแบบ · ข้ามเที่ยงคืน · ยกเลิก · เวลาไม่เต็มชั่วโมง", () => {
  const r = read([
    ["ตารางไลฟ์เอเจนซี่ มกราคม 2570"], [],
    ["ลำดับ", "วันที่", "เวลา", "ช่องทาง", "ร้านค้า", "ผู้ไลฟ์", "สถานะ"],
    [1, "5/1/2570", "10.00 - 12.00 น.", "Shopee", "EloopTH", "Ann", ""],
    [2, "", "14:00–18:00", "TikTok Shop", "moovth", "Fring", ""],          // วันที่ว่าง = วันเดียวกับแถวบน
    [3, "6 ม.ค. 70", "22:00 ถึง 02:00", "ติ๊กต็อก", "MoovTH", "Eve", ""],
    [4, "7/1/2570", "10:00-12:00", "Shopee", "EloopTH", "Ann", "ยกเลิก"],
    [5, "8/1/2570", "10:30-12:00", "Shopee", "EloopTH", "Ann", ""],
    [6, "9/1/2570", "10:00-12:00", "Lazada", "EloopTH", "Ann", ""],
  ]);
  assert.equal(r.kind, "LIST");
  assert.deepEqual(brief(r), [
    "01-05 10:00-12:00 SHOPEE EloopTH Ann", "01-05 14:00-18:00 TIKTOK MoovTH Fring",
    "01-06 22:00-00:00 TIKTOK MoovTH Eve", "01-07 00:00-02:00 TIKTOK MoovTH Eve",
  ]);
  assert.equal(r.cancelled, 1);
  assert.equal(r.issues.length, 2);
  assert.deepEqual(splitScopes([r], res).scopes.map((s) => s.key), ["SHOPEE|2027-01", "TIKTOK|2027-01"]);
});

test("แบบรายการ: วันที่/เวลาเป็นตัวเลขของ Excel · เวลาเริ่ม + จำนวนชั่วโมง · mm/dd", () => {
  const r = read([["Date", "Start", "End", "Hours", "Store", "Host"], [46392, 0.375, 0.5, "", "Shopee EloopTH", "Ann"], [46393.0, "0.58333333333333337", "", 2, "MoovTH (TikTok)", "Eve"]]);
  assert.deepEqual(brief(r), ["01-05 09:00-12:00 SHOPEE EloopTH Ann", "01-06 14:00-16:00 TIKTOK MoovTH Eve"]);
  // เที่ยงคืนของ Excel = 0 ทั้งในรายการและหัวแถวของตาราง
  assert.deepEqual(brief(read([["Date", "Start", "End", "MC"], [46392, 0, 0.0833333333333333, "Ann"], [46392, 0.916666666666667, 0, "Eve"]])), ["01-05 00:00-02:00 ? ? Ann", "01-05 22:00-00:00 ? ? Eve"]);
  const xl = read([["", "", 46392, 46393, 46394], [0, 0.0416666666666667, "Ann", "", ""], [0.0416666666666667, 0.0833333333333333, "Ann", "Eve", ""], [0.958333333333333, 0, "", "", "Eve"]]);
  assert.deepEqual(brief(xl), ["01-05 00:00-01:00 ? ? Ann", "01-05 01:00-02:00 ? ? Ann", "01-06 01:00-02:00 ? ? Eve", "01-07 23:00-00:00 ? ? Eve"]);
  const us = read([["Date", "Time", "MC"], ["1/5/2027", "9am-11am", "Ann"], ["1/25/2027", "2pm - 4pm", "Ann"]]);
  assert.deepEqual(brief(us), ["01-05 09:00-11:00 ? ? Ann", "01-25 14:00-16:00 ? ? Ann"]); // ไฟล์ไม่บอก Platform/ร้าน → ไม่เดา
});

test("ไม่มีหัวตาราง: ดูจากเนื้อหาในคอลัมน์", () => {
  const r = read([["2027-01-05", "10:00-12:00", "Shopee", "EloopTH", "Ann"], ["2027-01-06", "10:00-12:00", "TikTok", "MoovTH", "Fring"], ["2027-01-07", "10:00-12:00", "TikTok", "MoovTH", "คนใหม่"]]);
  assert.deepEqual(brief(r), ["01-05 10:00-12:00 SHOPEE EloopTH Ann", "01-06 10:00-12:00 TIKTOK MoovTH Fring", "01-07 10:00-12:00 TIKTOK MoovTH คนใหม่"]);
});

test("แบบตาราง: วันที่ด้านบน เวลาด้านข้าง · หลายร้านในแท็บเดียว · สัปดาห์คร่อมเดือน", () => {
  const r = read([
    ["Shopee EloopTH"],
    ["เวลา", "จ. 25/1", "อ. 26/1", "พ. 27/1"],
    ["10:00-12:00", "Ann", "off", "Eve"],
    ["12:00-14:00", "Ann", "Fring", "-"],
    ["TikTok MoovTH"],
    ["เวลา", "30/1/2027", "31/1/2027", "1/2/2027"],
    ["20:00", "Eve", "", "Ann"],
    ["22:00", "", "Fring", ""],
  ]);
  assert.equal(r.kind, "GRID");
  assert.equal(r.assumedEnd, true); // บล็อก TikTok มีแต่เวลาเริ่ม
  assert.deepEqual(brief(r), [
    "01-25 10:00-12:00 SHOPEE EloopTH Ann", "01-25 12:00-14:00 SHOPEE EloopTH Ann", "01-26 12:00-14:00 SHOPEE EloopTH Fring", "01-27 10:00-12:00 SHOPEE EloopTH Eve",
    "01-30 20:00-22:00 TIKTOK MoovTH Eve", "01-31 22:00-00:00 TIKTOK MoovTH Fring", "02-01 20:00-22:00 TIKTOK MoovTH Ann",
  ]);
  assert.deepEqual(splitScopes([r], res).scopes.map((s) => s.key), ["SHOPEE|2027-01", "TIKTOK|2027-01", "TIKTOK|2027-02"]);
});

test("แบบตาราง: เลขวันที่ล้วน + เดือนจากชื่อแท็บ/หัวเรื่อง · ไม่บอกเดือน = แจ้ง", () => {
  const body = [["MoovTH", "1", "2", "3", "4", "5", "6", "7"], ["08:00 - 10:00", "", "Ann", "", "", "", "", ""]];
  const named = read(body, { tab: "TikTok ก.พ. 2570" });
  assert.deepEqual(brief(named), ["02-02 08:00-10:00 TIKTOK MoovTH Ann"]);
  assert.equal(named.assumedMonth, false);
  assert.equal(named.assumedEnd, false);
  const none = read(body);
  assert.deepEqual(brief(none), ["01-02 08:00-10:00 ? MoovTH Ann"]);
  assert.equal(none.assumedMonth, true);
  const wrong = read([["", "Mon", "Tue", "Wed", "Thu", "Fri"], ["", "1", "2", "3", "4", "5"], ["08:00 - 10:00", "Ann", "", "", "", ""]]); // 1 ม.ค. 2027 = ศุกร์
  assert.ok(wrong.issues.some((i) => i.message.includes("ชื่อวัน")));
});

test("แบบตาราง: วันที่ด้านข้าง เวลาด้านบน", () => {
  const r = read([["ร้าน EloopTH ช่องทาง Shopee"], ["วันที่", "10:00-12:00", "14:00-16:00"], ["5 ม.ค. 2570", "Ann", "Eve"], ["6 ม.ค. 2570", "", "Fring"]]);
  assert.deepEqual(brief(r), ["01-05 10:00-12:00 SHOPEE EloopTH Ann", "01-05 14:00-16:00 SHOPEE EloopTH Eve", "01-06 14:00-16:00 SHOPEE EloopTH Fring"]);
});

test("แบบตาราง: ร้านเป็นหัวคอลัมน์ (มีแถว Platform ด้านบน) · ร้านใหม่ที่ระบบยังไม่รู้จัก", () => {
  const r = read([
    ["", "", "Shopee", "", "TikTok"], ["วันที่", "เวลา", "EloopTH", "MoovTH", "EloopTH"],
    ["2027-01-05", "10:00-12:00", "Ann", "Eve", "Fring"], ["", "12:00-14:00", "", "", "Ann"],
  ], { merges: [[0, 2, 0, 3]] });
  assert.deepEqual(brief(r), ["01-05 10:00-12:00 SHOPEE EloopTH Ann", "01-05 10:00-12:00 SHOPEE MoovTH Eve", "01-05 10:00-12:00 TIKTOK EloopTH Fring", "01-05 12:00-14:00 TIKTOK EloopTH Ann"]);
  const fresh = read([["วันที่", "เวลา", "NewShopA", "NewShopB"], ["2027-01-05", "10:00-12:00", "Ann", "Eve"], ["2027-01-06", "10:00-12:00", "Eve", "Ann"]], { tab: "Shopee" });
  assert.deepEqual(brief(fresh)[0], "01-05 10:00-12:00 SHOPEE NewShopA Ann");
  assert.equal(fresh.entries.length, 4);
});

test("ตารางกะ: แถว = MC · ช่อง = เวลา  และ ปฏิทิน: ช่อง = เวลา + ชื่อ", () => {
  const roster = read([["ชื่อ", "2027-01-05", "2027-01-06", "2027-01-07"], ["Ann", "10:00-12:00", "off", "14:00-18:00"], ["มินนี่", "", "08:00-10:00\n20:00-22:00", ""]], { tab: "EloopTH Shopee" });
  assert.deepEqual(brief(roster), ["01-05 10:00-12:00 SHOPEE EloopTH Ann", "01-06 08:00-10:00 SHOPEE EloopTH มินนี่", "01-06 20:00-22:00 SHOPEE EloopTH มินนี่", "01-07 14:00-18:00 SHOPEE EloopTH Ann"]);
  const cal = read([
    ["มกราคม 2570"], ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"],
    ["27", "28", "29", "30", "31", "1", "2"], ["", "", "", "", "", "10:00-12:00 Ann (EloopTH)", ""],
    ["3", "4", "5", "6", "7", "8", "9"], ["", "14:00-16:00\nEve", "", "", "", "", "MoovTH - Fring 08:00-10:00"],
  ], { tab: "TikTok" });
  assert.deepEqual(brief(cal), ["01-01 10:00-12:00 TIKTOK EloopTH Ann", "01-04 14:00-16:00 TIKTOK ? Eve", "01-09 08:00-10:00 TIKTOK MoovTH Fring"]);
  assert.equal(cal.issues.length, 0);
});

test("ไฟล์ที่ไม่ใช่ตารางไลฟ์ → ไม่ได้รายการใด ๆ", () => {
  const r = read([["SKU", "ชื่อสินค้า", "ยอดขาย"], ["A-01", "ฟิล์มกันรอย", 1200], ["A-02", "เคส", 90]]);
  assert.equal(r.kind, "NONE");
  assert.equal(r.entries.length, 0);
});

test("CSV: ชีตของทีม (ชื่อไฟล์ไม่บอกเดือน) · คั่นด้วย ; · ภาษาไทย windows-874", async () => {
  const names = new Map([["host_fring", "Fring"]]);
  const csv = matrixRows("2027-01", [{ id: SHOP, name: "EloopTH" }], cellsToRows("SHOPEE", "2027-01", { [cellKey(SHOP, "2027-01-05", 14)]: "host_fring" }, new Map([[SHOP, "EloopTH"]]), names), names).map((r) => r.join(";")).join("\n");
  const [r] = readSchedule(await loadSheets("ตาราง.csv", new TextEncoder().encode(csv)), { ...ctx, fileName: "ตาราง.csv" });
  assert.deepEqual(brief(r), ["01-05 14:00-15:00 ? EloopTH FRING"]);
  assert.equal(r.assumedMonth, true);
  const thai = Uint8Array.from([..."วันที่,เวลา,MC\n5/1/2570,10:00-12:00,Ann"].map((ch) => { const c = ch.charCodeAt(0); return c >= 0x0e00 ? c - 0x0e00 + 0xa0 : c; }));
  assert.deepEqual(brief(readSchedule(await loadSheets("t.csv", thai), ctx)[0]), ["01-05 10:00-12:00 ? ? Ann"]);
});

test("ลงตาราง: แทนเฉพาะร้าน + ช่วงวันที่ในไฟล์ · โหมดเติมช่องว่าง · ช่องล็อกไม่เปลี่ยน · 2 คนในช่องเดียวแจ้ง", () => {
  const r = read([["Date", "Time", "Platform", "Shop", "MC"], ["2027-01-05", "10:00-12:00", "Shopee", "EloopTH", "Ann"], ["2027-01-08", "10:00-11:00", "Shopee", "EloopTH", "Eve"], ["2027-01-08", "10:00-11:00", "Shopee", "EloopTH", "Fring"]]);
  const { scopes: [sc], conflicts } = splitScopes([r], res);
  assert.equal(conflicts.length, 1);
  const k = (d: string, h: number, s = SHOP) => cellKey(s, `2027-01-${d}`, h);
  const current = { [k("05", 10)]: "host_fring", [k("05", 11)]: "host_fring", [k("06", 9)]: "host_fring", [k("20", 9)]: "host_fring", [k("06", 9, OTHER)]: "host_fring" };
  const rep = applyScope(current, sc, new Set([k("05", 10)]), "replace");
  assert.deepEqual(rep.cells, { [k("05", 10)]: "host_fring", [k("05", 11)]: "host_ann", [k("08", 10)]: "host_eve", [k("20", 9)]: "host_fring", [k("06", 9, OTHER)]: "host_fring" });
  assert.deepEqual([rep.added, rep.changed, rep.cleared, rep.skippedLocked], [1, 1, 1, 1]);
  const fill = applyScope(current, sc, new Set(), "fill");
  assert.deepEqual(fill.cells, { ...current, [k("08", 10)]: "host_eve" });
  assert.equal(fill.kept, 2);
});

test("จับคู่ชื่อ: ไม่สนตัวพิมพ์/เว้นวรรค · ชื่อใกล้เคียงแค่แนะนำ", () => {
  const hosts = [{ id: "host_ann", name: "Ann" }, { id: "host_tangmo", name: "Tangmo" }, { id: "host_fring", name: "Fring" }];
  const look = nameIndex(hosts, /^host_/);
  assert.equal(look(" ANN "), "host_ann");
  assert.equal(look("Tang mo"), "host_tangmo");
  assert.equal(look("Tangmoo"), null);
  assert.equal(suggest("Tangmoo", hosts), "host_tangmo");
  assert.equal(suggest("พี่ Fring", hosts), "host_fring");
  assert.equal(suggest("Bow", hosts), null);
});

test("วันที่/เดือน: รูปแบบต่าง ๆ", () => {
  for (const v of ["2027-01-05", "5/1/2027", "05-01-2570", "5/1/70", "5/1/27", "5/1", "5 ม.ค.", "5 มกราคม 2570", "วันอังคารที่ 5 ม.ค. 70", "Tue 5 Jan", "Jan 5, 2027", "5-Jan-27", "๕/๑/๒๕๗๐", "46392"]) assert.equal(parseFlexDate(v, "2027-01"), "2027-01-05", v);
  for (const v of ["", "Ann", "10:00", "31/2/2027", "5", "1200"]) assert.equal(parseFlexDate(v, "2027-01"), null, v);
  assert.equal(parseFlexDate("28 ธ.ค.", "2027-01"), "2026-12-28");
  for (const v of ["Shopee 01/2027", "ม.ค. 2570", "ตารางไลฟ์ มกราคม 70", "January 2027", "live_2027-01"]) assert.equal(monthInText(v, "2027-03"), "2027-01", v);
  assert.equal(monthInText("Marketing plan", "2027-03"), null);
  assert.equal(monthInText("export 2026-12-20", "2027-03"), null);
});
