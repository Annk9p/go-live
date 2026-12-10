// นำเข้าไฟล์ตารางไลฟ์ (Excel / CSV แบบเดียวกับชีตของทีม หรือไฟล์ที่ดาวน์โหลดจากแอป) ลงฉบับร่างของหน้าจัดตาราง
// ใช้ตัวอ่านชีตเดิม (lib/sheet-matrix) — แท็บ "Shopee 01/2027" · บล็อกละร้าน · แถวชั่วโมง × คอลัมน์วันที่
// ผลลัพธ์ลงเฉพาะฉบับร่างในหน้าจอ ยังไม่กระทบ MC จนกว่าแอดมินจะกดเผยแพร่
import type { PlatformCode } from "./types.ts";
import { parseMatrixTab, parseTabName, type MatrixResult } from "./sheet-matrix.ts";
import { tabName } from "./schedule-export.ts";
import { cellKey, hoursOf, type PlanCells } from "./app-schedule.ts";

export interface ImportSheet { name: string; rows: string[][] }
export type PickResult = { ok: true; result: MatrixResult; sheet: string } | { ok: false; error: string };

/**
 * เลือกแท็บที่ตรงกับ Platform + เดือนที่กำลังจัด
 * - มีแท็บชื่อตรง (เช่น "Shopee 01/2027" หรือ "Shopee 01-2027") → ใช้แท็บนั้น
 * - ไฟล์มีแท็บเดียวที่ชื่อไม่บอกเดือน (เช่น CSV) → ถือว่าเป็นของ Platform/เดือนที่เปิดอยู่
 * - นอกนั้น = แจ้งว่าไม่พบ พร้อมรายชื่อแท็บที่อ่านได้
 */
export function pickSheet(sheets: readonly ImportSheet[], platform: PlatformCode, month: string): PickResult {
  const want = tabName(platform, month);
  for (const s of sheets) {
    const t = parseTabName(s.name);
    if (t && t.platform === platform && t.month === month) {
      const result = parseMatrixTab(s.rows, s.name)!;
      return result.shops.length ? { ok: true, result, sheet: s.name } : { ok: false, error: `แท็บ "${s.name}" ไม่มีบล็อกร้าน (แถววันที่ 1–31 + แถวเวลา)` };
    }
  }
  const named = sheets.filter((s) => parseTabName(s.name));
  if (sheets.length === 1 && !named.length) {
    const result = parseMatrixTab(sheets[0].rows, want)!;
    return result.shops.length ? { ok: true, result, sheet: sheets[0].name } : { ok: false, error: "ไม่พบตารางในไฟล์ — ต้องมีชื่อร้าน แถววันที่ 1–31 และแถวเวลา เช่น 08:00 - 09:00 แบบเดียวกับชีต" };
  }
  const found = named.map((s) => s.name).slice(0, 6).join(", ");
  return { ok: false, error: `ไม่พบแท็บ "${want}" ในไฟล์${found ? ` (มี: ${found})` : ""} — ตั้งชื่อแท็บเป็น Platform + เดือน/ปี` };
}

/**
 * รอบในไฟล์ → ช่องในตาราง (ร้าน|วันที่|ชั่วโมง → รหัส MC)
 * ร้านในไฟล์: ช่องเดิมของร้านนั้นทั้งเดือนถูกแทนที่ · ร้านที่ไม่อยู่ในไฟล์ไม่เปลี่ยน · ช่องที่ล็อกไม่เปลี่ยนเสมอ
 */
export function importCells(
  current: PlanCells, result: MatrixResult, month: string,
  shopId: (name: string) => string, hostId: (name: string) => string | null, locked: ReadonlySet<string>,
): { cells: PlanCells; filled: number; skippedLocked: number; unknownHosts: number } {
  const shops = new Set(result.shops.map(shopId));
  const cells: PlanCells = {};
  for (const [k, v] of Object.entries(current)) {
    const [shop, date] = k.split("|");
    if (locked.has(k) || !shops.has(shop) || !date.startsWith(month)) cells[k] = v;
  }
  let filled = 0, skippedLocked = 0, unknownHosts = 0;
  for (const s of result.slots) {
    if (!s.date.startsWith(month)) continue;
    const host = hostId(s.host);
    if (!host) { unknownHosts++; continue; }
    for (const h of hoursOf(s)) {
      const k = cellKey(shopId(s.shopName), s.date, h);
      if (locked.has(k)) { if (current[k] !== host) skippedLocked++; continue; }
      cells[k] = host;
      filled++;
    }
  }
  return { cells, filled, skippedLocked, unknownHosts };
}
