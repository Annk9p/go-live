// ดาวน์โหลดตารางไลฟ์เป็นไฟล์: Excel (.xlsx หลายแท็บ) · CSV แบบตารางชีต · CSV แบบรายการ
// แบบตารางชีต = หน้าตาเดียวกับแท็บใน Google Sheets ของทีม (บล็อกละร้าน · แถวชั่วโมง × คอลัมน์วันที่)
//   → นำไปวางใน Google Sheets แล้วตั้งชื่อแท็บ "Shopee MM/YYYY" ระบบอ่านกลับได้ (lib/sheet-matrix)
import type { PlatformCode, Schedule } from "./types.ts";
import { platformByCode } from "./types.ts";
import { absInterval, addMonths } from "./time.ts";
import { HOURS, hostTotals, hourLabel, monthDates, rowsToCells, cellKey, type PlanRow, type PlanShop } from "./app-schedule.ts";
import { coverOf, CANCEL_LEAD_SHORT } from "./slot-actions.ts";
import { REPORT_LABEL } from "./live-report.ts";
import { buildXlsx, colName, type XlsxCell, type XlsxSheet, type XlsxStyle } from "./xlsx.ts";
import { campaignItems, DAYOFF_LABEL_COLOR, dayOffItems, noteLanes, textOn, type BandItem, type ScheduleNote } from "./schedule-notes.ts";
import type { Holiday } from "./holidays.ts";

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WD_TH = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** ชื่อแท็บแบบชีตของทีม เช่น "Shopee 01/2027" · Excel ห้ามใช้ / ในชื่อแท็บ จึงใช้ "-" (ระบบอ่านได้ทั้งสองแบบ) */
export const tabName = (platform: PlatformCode, month: string, excel = false) =>
  `${platform === "SHOPEE" ? "Shopee" : "Tiktok"} ${month.slice(5, 7)}${excel ? "-" : "/"}${month.slice(0, 4)}`;

/** แบบตารางชีต (ข้อความล้วน) */
export function matrixRows(month: string, shops: readonly PlanShop[], rows: readonly PlanRow[], names: ReadonlyMap<string, string>, notes: readonly ScheduleNote[] = [], platform?: PlatformCode, holidays: readonly Holiday[] = []): string[][] {
  const cells = rowsToCells(rows);
  const dates = monthDates(month);
  const out: string[][] = [];
  // แถว Campaign / Day Off: ข้อความอยู่ที่วันแรกของช่วง (CSV รวมช่องไม่ได้)
  if (platform) for (const band of bandsFor(notes, holidays, platform, dates, (id) => names.get(id) ?? id.replace(/^host_/, ""))) {
    noteLanes(band.items, dates).forEach((lane, li) => {
      const r = ["", li === 0 ? band.label : "", "", ...dates.map(() => "")];
      for (const { item, start, span } of lane) r[3 + start] = span > 1 ? `${item.text} (${item.from.slice(8)}–${item.to.slice(8)})` : item.text;
      out.push(r);
    });
  }
  for (const shop of shops) {
    out.push(["", shop.name.toUpperCase(), "", ...dates.map((d) => WD[weekday(d)])]);
    out.push(["", "", "", ...dates.map((d) => d.slice(8, 10))]);
    for (const h of HOURS) out.push(["", "", hourLabel(h), ...dates.map((d) => { const id = cells[cellKey(shop.id, d, h)]; return id ? (names.get(id) ?? id.replace(/^host_/, "")).toUpperCase() : ""; })]);
  }
  return out;
}

/** สถานะของรอบสำหรับรายงาน (ใช้สถานะที่ระบบมีอยู่แล้วเท่านั้น) */
export function roundStatus(s: Schedule, nowAbs: number): { status: string; detail: string } {
  const a = s.action;
  const cover = coverOf(a);
  const lead = a?.cancelLead ? CANCEL_LEAD_SHORT[a.cancelLead] : "";
  if (s.report) {
    const by = s.report.liveHostId !== s.report.hostId ? `ไลฟ์โดย ${s.report.liveHostName}` : "";
    return { status: REPORT_LABEL[s.report.status], detail: [by, a?.cancelKind === "CANCEL" || a?.cancelKind === "HANDOVER" ? `ยกเลิกโดยเจ้าของรอบ${lead ? ` (${lead})` : ""}` : ""].filter(Boolean).join(" · ") };
  }
  if (a?.cancelKind === "NO_SHOW") return { status: "ไม่ขึ้นไลฟ์", detail: a.note };
  if (a?.cancelKind === "CANCEL") return { status: "ยกเลิก", detail: [lead, cover ? `${cover.name} จองแทน` : "ยังไม่มีคนจอง", a.note].filter(Boolean).join(" · ") };
  if (cover) return { status: "ยกเลิก", detail: [lead, `ส่งต่อให้ ${cover.name}`, a?.note].filter(Boolean).join(" · ") };
  if (s.status === "CANCELLED") return { status: "ยกเลิก", detail: "" };
  const [st, en] = absInterval(s);
  if (en <= nowAbs) return { status: "ยังไม่บันทึกผล", detail: "" };
  if (st <= nowAbs) return { status: "กำลังไลฟ์", detail: "" };
  if (a?.handoverStatus === "PENDING") return { status: "รอคนแทนตอบรับ", detail: a.handoverToName ?? "" };
  return { status: a?.confirmedAt ? "ยืนยันแล้ว" : "รอยืนยัน", detail: "" };
}

export const LIST_HEADER = ["วันที่", "วัน", "เวลาเริ่ม", "เวลาจบ", "ชั่วโมง", "Platform", "ร้าน", "MC ตามตาราง", "MC ที่ไลฟ์จริง", "สถานะ", "รายละเอียด"];

/** แบบรายการ: 1 แถว = 1 รอบ */
export function listRows(list: readonly Schedule[], nowAbs: number): (string | number)[][] {
  return [...list]
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || a.platform.localeCompare(b.platform) || a.shopName.localeCompare(b.shopName))
    .map((s) => {
      const [x, y] = absInterval(s);
      const { status, detail } = roundStatus(s, nowAbs);
      const owner = s.origHostName ?? s.hostName;
      const live = s.report?.liveHostName ?? coverOf(s.action)?.name ?? owner;
      return [s.date, WD_TH[weekday(s.date)], s.startTime, s.endTime, (y - x) / 60, platformByCode(s.platform).name, s.shopName, owner, live, status, detail];
    });
}

/** CSV (UTF-8 + BOM ให้ Excel อ่านภาษาไทยถูก) */
export function toCsv(rows: readonly (readonly (string | number)[])[]): string {
  const q = (v: string | number) => { const s = String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return "﻿" + rows.map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
}

/** สี MC แบบอ่อน (ผสมขาว) สำหรับพื้นช่องใน Excel */
export function tint(hex: string, amount = 0.72): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return "#F1F3F6";
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return "#" + c.map((v) => Math.round(v + (255 - v) * amount).toString(16).padStart(2, "0")).join("").toUpperCase();
}

const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (hex: string) => {
  const [r, g, b] = rgbOf(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** อัตราส่วนคอนทราสต์ (WCAG) */
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const shade = (hex: string, amount: number) => "#" + rgbOf(hex).map((v) => Math.round(v * (1 - amount)).toString(16).padStart(2, "0")).join("").toUpperCase();

/** คู่สีของ MC ในตาราง: พื้นอ่อน + ตัวอักษรเข้มโทนเดียวกัน (คอนทราสต์ ≥ 5.5:1 อ่านชัด ไม่กลืนกัน) */
export function mcColors(hex: string): { bg: string; fg: string } {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return { bg: "#F1F3F6", fg: "#1F2937" };
  const bg = tint(hex, 0.6);
  let k = 0.3, fg = shade(hex, k);
  while (contrast(fg, bg) < 5.5 && k < 0.95) { k += 0.05; fg = shade(hex, k); }
  return { bg, fg };
}

/** เวลางานปกติ (ไฮไลต์สีฟ้าในตาราง) 08:00–16:00 */
export const WORK_HOUR_FROM = 8, WORK_HOUR_TO = 16;
export const isWorkHour = (h: number) => h >= WORK_HOUR_FROM && h < WORK_HOUR_TO;
export const WORK_TIME_FILL = "#DBEAFE", WORK_TIME_FG = "#1E40AF", WORK_CELL_FILL = "#EFF6FF";

export interface ExportScope {
  platform: PlatformCode;
  shops: readonly PlanShop[];
  rows: readonly PlanRow[];
}

const H: XlsxStyle = { bold: true, fill: "#F1F3F6", border: true, align: "center" };
const SHOP: XlsxStyle = { bold: true, size: 12, fill: "#E1122D", color: "#FFFFFF" };
const TIME: XlsxStyle = { border: true, align: "center", fill: "#F7F8FA" };
const EMPTY: XlsxStyle = { border: true };
const WORK_TIME: XlsxStyle = { border: true, align: "center", fill: WORK_TIME_FILL, color: WORK_TIME_FG, bold: true };
const WORK_EMPTY: XlsxStyle = { border: true, fill: WORK_CELL_FILL };
const CAMPAIGN: XlsxStyle = { bold: true, fill: "#FCD34D", align: "center", border: true };
const DAYOFF: XlsxStyle = { bold: true, fill: DAYOFF_LABEL_COLOR, color: "#FFFFFF", align: "center", border: true };

/** แถวเหนือตาราง: Campaign แล้วตามด้วย Day Off (วันหยุดพิเศษ + วันหยุดแจ้งเฉยๆ) */
export function bandsFor(notes: readonly ScheduleNote[], holidays: readonly Holiday[], platform: PlatformCode, dates: readonly string[], hostName: (id: string) => string): { label: string; style: XlsxStyle; items: BandItem[] }[] {
  return [
    { label: "Campaign", style: CAMPAIGN, items: campaignItems(notes, platform, dates) },
    { label: "Day Off", style: DAYOFF, items: dayOffItems(notes, holidays, platform, dates, hostName) },
  ].filter((b) => b.items.length);
}

function matrixSheet(month: string, sc: ExportScope, hosts: ReadonlyMap<string, { name: string; color: string }>, notes: readonly ScheduleNote[], holidays: readonly Holiday[]): XlsxSheet {
  const cells = rowsToCells(sc.rows);
  const dates = monthDates(month);
  const rows: XlsxCell[][] = [];
  const merges: string[] = [];
  // แถว Campaign / Day Off (บนสุดของแท็บ แบบชีตของทีม)
  const bands = bandsFor(notes, holidays, sc.platform, dates, (id) => hosts.get(id)?.name ?? id.replace(/^host_/, ""));
  for (const band of bands) noteLanes(band.items, dates).forEach((lane, li) => {
    const r: XlsxCell[] = ["", { v: li === 0 ? band.label : "", s: band.style }, { v: "", s: band.style }, ...dates.map(() => ({ v: "", s: EMPTY }) as XlsxCell)];
    const rowNo = rows.length + 1;
    for (const { item, start, span } of lane) {
      r[3 + start] = { v: item.text, s: { bold: true, align: "center", border: true, fill: item.color, color: textOn(item.color) } };
      for (let i = 1; i < span; i++) r[3 + start + i] = { v: "", s: { border: true, fill: item.color } };
      if (span > 1) merges.push(`${colName(3 + start)}${rowNo}:${colName(3 + start + span - 1)}${rowNo}`);
    }
    rows.push(r);
  });
  if (bands.length) rows.push([]);
  for (const shop of sc.shops) {
    rows.push(["", { v: shop.name.toUpperCase(), s: SHOP }, { v: "", s: SHOP }, ...dates.map((d) => ({ v: WD[weekday(d)], s: { ...H, color: weekday(d) % 6 === 0 ? "#E1122D" : undefined } }))]);
    rows.push(["", "", { v: "", s: H }, ...dates.map((d) => ({ v: d.slice(8, 10), s: H }))]);
    for (const h of HOURS) {
      const work = isWorkHour(h);
      rows.push(["", "", { v: hourLabel(h), s: work ? WORK_TIME : TIME }, ...dates.map((d) => {
        const id = cells[cellKey(shop.id, d, h)];
        if (!id) return { v: "", s: work ? WORK_EMPTY : EMPTY };
        const host = hosts.get(id);
        const c = mcColors(host?.color ?? "");
        return { v: (host?.name ?? id.replace(/^host_/, "")).toUpperCase(), s: { border: true, bold: true, align: "center" as const, fill: c.bg, color: c.fg } };
      })]);
    }
    rows.push([]);
  }
  return { name: tabName(sc.platform, month, true), rows, widths: [2, 14, 14, ...dates.map(() => 10)], freeze: { rows: 0, cols: 3 }, merges };
}

/** ไฟล์ Excel ของเดือน: แท็บละ Platform (แบบชีต) + แท็บรายการรอบ + แท็บสรุป MC */
export function buildMonthWorkbook(month: string, scopes: readonly ExportScope[], schedules: readonly Schedule[], hosts: ReadonlyMap<string, { name: string; color: string }>, nowAbs: number, notes: readonly ScheduleNote[] = [], holidays: readonly Holiday[] = []): Uint8Array {
  const sheets: XlsxSheet[] = scopes.map((sc) => matrixSheet(month, sc, hosts, notes, holidays));
  const list = listRows(schedules.filter((s) => s.date.startsWith(month) && scopes.some((sc) => sc.platform === s.platform)), nowAbs);
  sheets.push({
    name: `รายการรอบ ${month.slice(5, 7)}-${month.slice(0, 4)}`,
    rows: [LIST_HEADER.map((v) => ({ v, s: H })), ...list.map((r) => r.map((v) => ({ v, s: EMPTY })))],
    widths: [12, 6, 9, 9, 8, 10, 18, 16, 16, 18, 36],
    freeze: { rows: 1, cols: 0 },
  });
  // สรุปชั่วโมงต่อ MC แยก Platform
  const per = scopes.map((sc) => new Map(hostTotals(sc.rows).map((t) => [t.hostId, t])));
  const ids = [...new Set(scopes.flatMap((sc) => sc.rows.map((r) => r.hostId)))];
  const name = (id: string) => hosts.get(id)?.name ?? scopes.flatMap((sc) => sc.rows).find((r) => r.hostId === id)?.hostName ?? id;
  const sumRows = ids
    .map((id) => {
      const mins = per.map((m) => m.get(id)?.minutes ?? 0);
      const rounds = per.reduce((n, m) => n + (m.get(id)?.rounds ?? 0), 0);
      return { id, mins, total: mins.reduce((a, b) => a + b, 0), rounds };
    })
    .sort((a, b) => b.total - a.total || name(a.id).localeCompare(name(b.id)));
  sheets.push({
    name: `สรุป MC ${month.slice(5, 7)}-${month.slice(0, 4)}`,
    rows: [
      ["MC", ...scopes.map((sc) => `${platformByCode(sc.platform).name} (ชม.)`), "รวม (ชม.)", "จำนวนรอบ"].map((v) => ({ v, s: H })),
      ...sumRows.map((r) => [{ v: name(r.id), s: { border: true, fill: tint(hosts.get(r.id)?.color ?? "") } }, ...r.mins.map((m) => ({ v: m / 60, s: EMPTY })), { v: r.total / 60, s: { ...EMPTY, bold: true } }, { v: r.rounds, s: EMPTY }]),
    ],
    widths: [18, ...scopes.map(() => 14), 12, 12],
    freeze: { rows: 1, cols: 1 },
  });
  return buildXlsx(sheets);
}

export const fileBase = (month: string, platform?: PlatformCode) => `GO-LIVE_ตารางไลฟ์_${platform ? platformByCode(platform).name + "_" : ""}${month}`;
export const prevMonth = (month: string) => addMonths(month, -1);
