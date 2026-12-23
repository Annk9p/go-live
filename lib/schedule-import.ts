// นำเข้าไฟล์ตารางไลฟ์ลงฉบับร่างของหน้าจัดตาราง: ผลจาก lib/schedule-read → จับคู่ร้าน/MC → แยกตาม Platform + เดือน → ช่องในตาราง
// ลงเฉพาะฉบับร่าง ยังไม่กระทบ MC จนกว่าแอดมินจะกดเผยแพร่
import type { PlatformCode } from "./types.ts";
import { parseCSV } from "./import.ts";
import { readXlsx } from "./xlsx-read.ts";
import { normName, type ReadEntry, type SheetResult, type SourceSheet } from "./schedule-read.ts";
import { cellKey, hoursOf, parseKey, type PlanCells } from "./app-schedule.ts";

/** ไบต์ของไฟล์ → แท็บ (CSV: UTF-8 / UTF-16 / ภาษาไทยของ Excel รุ่นเก่า · คั่นด้วย , ; หรือแท็บ) */
export async function loadSheets(name: string, bytes: Uint8Array): Promise<SourceSheet[]> {
  if (/\.xlsx$/i.test(name) || (bytes[0] === 0x50 && bytes[1] === 0x4b)) return readXlsx(bytes);
  let text: string;
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) text = new TextDecoder(bytes[0] === 0xff ? "utf-16le" : "utf-16be").decode(bytes);
  else { try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { text = new TextDecoder("windows-874").decode(bytes); } }
  const head = text.slice(0, 4000), n = (c: string) => head.split(c).length;
  const sep = [",", ";", "\t"].sort((a, b) => n(b) - n(a))[0];
  return [{ name: name.replace(/\.[^.]+$/, ""), rows: parseCSV(text, sep, true) }];
}

/* ---------- จับคู่ชื่อ ---------- */
export interface Named { id: string; name: string }
/** ชื่อในไฟล์ → รหัสในระบบ (ตรงกันเมื่อไม่สนตัวพิมพ์/เว้นวรรค/เครื่องหมาย) */
export function nameIndex(list: readonly Named[], idPrefix: RegExp): (name: string) => string | null {
  const m = new Map<string, string>();
  for (const x of list) { const k = normName(x.id.replace(idPrefix, "")); if (k && !m.has(k)) m.set(k, x.id); }
  for (const x of list) m.set(normName(x.name), x.id);
  return (name) => m.get(normName(name)) ?? null;
}
/** ชื่อที่ใกล้เคียง (พิมพ์ต่างกัน 1 ตัว หรือมีคำนำ/ต่อท้าย) — ใช้แนะนำเท่านั้น ผู้ใช้เป็นคนยืนยัน */
export function suggest(name: string, list: readonly Named[]): string | null {
  const n = normName(name).replace(/^(?:mc|พี่|น้อง|คุณ)/, "");
  if (n.length < 2) return null;
  const hit = list.map((x) => ({ id: x.id, k: normName(x.name) })).filter(({ k }) => k === n || (k.length >= 3 && n.length >= 3 && (n.startsWith(k) || k.startsWith(n))) || (Math.min(k.length, n.length) >= 4 && oneEdit(k, n)));
  return hit.length === 1 ? hit[0].id : hit.find(({ k }) => k === n)?.id ?? null;
}
function oneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.length === b.length ? a.slice(i + 1) === b.slice(i + 1) : a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/* ---------- แยกตาม Platform + เดือน ---------- */
export interface ImportScope { key: string; platform: PlatformCode; month: string; cells: PlanCells; cover: Map<string, { from: string; to: string }>; entries: number }
export interface Resolver {
  platform: (e: ReadEntry) => PlatformCode | null;
  shop: (platform: PlatformCode, e: ReadEntry) => string | null; // null = ไม่นำเข้า
  host: (name: string) => string | null;
}
export interface SplitResult { scopes: ImportScope[]; skipped: number; conflicts: { key: string; platform: PlatformCode; hosts: [string, string] }[] }

export function splitScopes(sheets: readonly SheetResult[], res: Resolver): SplitResult {
  const scopes = new Map<string, ImportScope>();
  const conflicts: SplitResult["conflicts"] = [];
  let skipped = 0;
  for (const sheet of sheets) for (const e of sheet.entries) {
    const platform = res.platform(e), shopId = platform && res.shop(platform, e), hostId = res.host(e.host);
    if (!platform || !shopId || !hostId) { skipped++; continue; }
    const month = e.date.slice(0, 7), key = `${platform}|${month}`;
    const sc = scopes.get(key) ?? scopes.set(key, { key, platform, month, cells: {}, cover: new Map(), entries: 0 }).get(key)!;
    sc.entries++;
    // ช่วงวันที่ของแท็บ (เฉพาะส่วนที่อยู่ในเดือนนี้) + วันของรอบนี้เอง
    const inMonth = [sheet.cover?.from, sheet.cover?.to].map((d, i) => (!d ? e.date : d.slice(0, 7) === month ? d : d < month ? (i ? e.date : `${month}-01`) : i ? `${month}-31` : e.date));
    const old = sc.cover.get(shopId);
    const from = [inMonth[0], e.date, old?.from ?? e.date].sort()[0], to = [inMonth[1], e.date, old?.to ?? e.date].sort().at(-1)!;
    sc.cover.set(shopId, { from, to });
    for (const h of hoursOf(e)) {
      const k = cellKey(shopId, e.date, h);
      if (sc.cells[k] && sc.cells[k] !== hostId) { conflicts.push({ key: k, platform, hosts: [sc.cells[k], hostId] }); continue; } // ช่องเดียวมี 2 คน → ใช้คนแรก
      sc.cells[k] = hostId;
    }
  }
  return { scopes: [...scopes.values()].sort((a, b) => a.month.localeCompare(b.month) || a.platform.localeCompare(b.platform)), skipped, conflicts };
}

export type ImportMode = "replace" | "fill";
export interface ApplyResult { cells: PlanCells; added: number; changed: number; cleared: number; same: number; skippedLocked: number; kept: number }
/**
 * replace = ร้านที่อยู่ในไฟล์ เฉพาะช่วงวันที่ในไฟล์ → ให้ตรงกับไฟล์ · fill = เติมเฉพาะช่องที่ยังว่าง
 * ร้านอื่น วันอื่น และช่องที่ล็อก ไม่เปลี่ยนเสมอ
 */
export function applyScope(current: PlanCells, sc: Pick<ImportScope, "cells" | "cover">, locked: ReadonlySet<string>, mode: ImportMode): ApplyResult {
  const cells = { ...current };
  const r = { added: 0, changed: 0, cleared: 0, same: 0, skippedLocked: 0, kept: 0 };
  if (mode === "replace") for (const k of Object.keys(current)) {
    const { shopId, date } = parseKey(k), c = sc.cover.get(shopId);
    if (locked.has(k) || sc.cells[k] || !c || date < c.from || date > c.to) continue;
    delete cells[k]; r.cleared++;
  }
  for (const [k, host] of Object.entries(sc.cells)) {
    if (current[k] === host) r.same++;
    else if (locked.has(k)) r.skippedLocked++;
    else if (!current[k]) { cells[k] = host; r.added++; }
    else if (mode === "fill") r.kept++;
    else { cells[k] = host; r.changed++; }
  }
  return { cells, ...r };
}
