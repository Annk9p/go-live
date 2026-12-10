import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cellKey, cellsToRows } from "../lib/app-schedule.ts";
import { buildMonthWorkbook, matrixRows } from "../lib/schedule-export.ts";
import { shopIdOf } from "../lib/published.ts";
import { parseCSV } from "../lib/import.ts";
import { readXlsx } from "../lib/xlsx-read.ts";
import { importCells, pickSheet } from "../lib/schedule-import.ts";

const SHOP = shopIdOf("SHOPEE", "EloopTH");
const OTHER = shopIdOf("SHOPEE", "MoovTH");
const shopId = (n: string) => shopIdOf("SHOPEE", n);
const hostId = (n: string) => ({ ANN: "host_ann", FRING: "host_fring" } as Record<string, string>)[n.toUpperCase()] ?? null;
const original = {
  [cellKey(SHOP, "2027-01-04", 10)]: "host_ann",
  [cellKey(SHOP, "2027-01-04", 11)]: "host_ann",
  [cellKey(SHOP, "2027-01-31", 23)]: "host_fring",
};

test("นำเข้า: ไฟล์ Excel ที่ดาวน์โหลดจากแอป อ่านกลับได้ช่องตรงเดิม", async () => {
  const rows = cellsToRows("SHOPEE", "2027-01", original, new Map([[SHOP, "EloopTH"]]), new Map([["host_ann", "Ann"], ["host_fring", "Fring"]]));
  const bytes = buildMonthWorkbook("2027-01", [{ platform: "SHOPEE", shops: [{ id: SHOP, name: "EloopTH" }], rows }, { platform: "TIKTOK", shops: [], rows: [] }], [],
    new Map([["host_ann", { name: "Ann", color: "#3366cc" }], ["host_fring", { name: "Fring", color: "#cc3366" }]]), 0);
  const sheets = await readXlsx(bytes);
  assert.deepEqual(sheets.map((s) => s.name).slice(0, 2), ["Shopee 01-2027", "Tiktok 01-2027"]);
  const pick = pickSheet(sheets, "SHOPEE", "2027-01");
  assert.ok(pick.ok);
  const r = importCells({}, pick.result, "2027-01", shopId, hostId, new Set());
  assert.deepEqual(r.cells, original);
  assert.equal(r.filled, 3);
  // TikTok เดือนเดียวกันไม่มีร้าน → แจ้งชัด
  assert.equal(pickSheet(sheets, "TIKTOK", "2027-01").ok, false);
  // เดือนอื่น → ไม่พบแท็บ พร้อมบอกแท็บที่มี
  const miss = pickSheet(sheets, "SHOPEE", "2027-02");
  assert.ok(!miss.ok && miss.error.includes("Shopee 02/2027") && miss.error.includes("Shopee 01-2027"));
});

test("นำเข้า: Excel แบบบีบอัด + shared strings (แบบที่ Google Sheets ส่งออก)", async (t) => {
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
  '<row r="4"><c r="C4" t="s"><v>4</v></c><c r="E4" t="s"><v>3</v></c></row>'
  '</sheetData></worksheet>')
z = zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED)
z.writestr("xl/workbook.xml", '<workbook xmlns:r="r"><sheets><sheet name="Notes" sheetId="1" r:id="rId9"/><sheet name="Shopee 1/2027" sheetId="2" r:id="rId1"/></sheets></workbook>')
z.writestr("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId9" Target="/xl/worksheets/sheet9.xml"/></Relationships>')
z.writestr("xl/sharedStrings.xml", f"<sst>{si}</sst>")
z.writestr("xl/worksheets/sheet1.xml", sheet)
z.writestr("xl/worksheets/sheet9.xml", '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>5</v></c></row></sheetData></worksheet>')
z.close()
`, file]);
  } catch { t.skip("ไม่มี python3"); return; }
  const sheets = await readXlsx(new Uint8Array(readFileSync(file)));
  rmSync(dir, { recursive: true, force: true });
  assert.equal(sheets[0].rows[0][0], "A & B");
  const pick = pickSheet(sheets, "SHOPEE", "2027-01");
  assert.ok(pick.ok);
  const r = importCells({}, pick.result, "2027-01", shopId, hostId, new Set());
  assert.deepEqual(r.cells, { [cellKey(SHOP, "2027-01-02", 8)]: "host_ann", [cellKey(SHOP, "2027-01-02", 9)]: "host_ann" });
});

test("นำเข้า: CSV แท็บเดียว = เดือนที่เปิดอยู่ · แทนเฉพาะร้านในไฟล์ · ช่องล็อกไม่เปลี่ยน · ชื่อไม่รู้จักนับไว้", () => {
  const csv = matrixRows("2027-01", [{ id: SHOP, name: "EloopTH" }], cellsToRows("SHOPEE", "2027-01", { [cellKey(SHOP, "2027-01-05", 14)]: "host_fring", [cellKey(SHOP, "2027-01-06", 14)]: "host_zed" }, new Map([[SHOP, "EloopTH"]]), new Map([["host_fring", "Fring"], ["host_zed", "Zed"]])), new Map([["host_fring", "Fring"], ["host_zed", "Zed"]]))
    .map((r) => r.join(",")).join("\n");
  const pick = pickSheet([{ name: "ตารางของฉัน", rows: parseCSV(csv) }], "SHOPEE", "2027-01");
  assert.ok(pick.ok);
  const lockedKey = cellKey(SHOP, "2027-01-04", 10);
  const current = { [lockedKey]: "host_ann", [cellKey(SHOP, "2027-01-20", 9)]: "host_ann", [cellKey(OTHER, "2027-01-20", 9)]: "host_ann", [cellKey(SHOP, "2027-02-01", 9)]: "host_ann" };
  const r = importCells(current, pick.result, "2027-01", shopId, hostId, new Set([lockedKey]));
  assert.deepEqual(r.cells, {
    [lockedKey]: "host_ann",                          // ล็อก — คงไว้
    [cellKey(OTHER, "2027-01-20", 9)]: "host_ann",     // ร้านที่ไม่อยู่ในไฟล์ — คงไว้
    [cellKey(SHOP, "2027-02-01", 9)]: "host_ann",      // เดือนอื่น — คงไว้
    [cellKey(SHOP, "2027-01-05", 14)]: "host_fring",   // จากไฟล์
  });
  assert.equal(r.unknownHosts, 1);
  // หลายแท็บที่ไม่มีชื่อเดือน → ไม่เดา
  assert.equal(pickSheet([{ name: "A", rows: [] }, { name: "B", rows: [] }], "SHOPEE", "2027-01").ok, false);
});
