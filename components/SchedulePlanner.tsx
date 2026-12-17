"use client";
// หน้า "จัดตารางไลฟ์" ของแอดมิน (supabase/020) — หน้าตาเหมือนแท็บในชีต: บล็อกละร้าน · แถวชั่วโมง × คอลัมน์วันที่ · ช่องละ MC
// โหมดแปรง: เลือก MC แล้วคลิก/ลากบนช่อง · ยางลบ = ล้างช่อง (แทนที่/ล้างชื่อเดิม = ถามยืนยันก่อน)
// โหมดเลือกช่อง (ไม่ได้เลือกแปรง): คลิก/ลากเลือกช่วง · Ctrl/⌘+C คัดลอก · Ctrl/⌘+V วาง · Delete ล้าง — เหมือนชีต (วางข้ามเดือน/วางจาก Google Sheets ได้)
// ฉบับร่าง → เผยแพร่ (MC เห็นเมื่อเผยแพร่) · รอบที่มีการยกเลิก/ส่งต่อ/จอง/บันทึกผล หรือเริ่มไปแล้ว = ล็อก
// แถวบนสุด = แคมเปญ / หมายเหตุ (supabase/021) + วันหยุดพิเศษ (supabase/019 · อ่านอย่างเดียว)
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStore } from "@/lib/store";
import { backend, errorText, type ApiError, type PlanDraft } from "@/lib/backend";
import { PLATFORMS, platformByCode, type PlatformCode, type Schedule } from "@/lib/types";
import { addDays, addMonths, dayIndex, fmtMonthName, fmtTs, nowBangkokMinutes, todayBangkok } from "@/lib/time";
import {
  HOURS, cellKey, cellsToRows, checkPublish, clearCells, copyDays, copyFromMonth, fmtRow, hostTotals, hourLabel, isAppMonth, lockReason,
  LOCK_LABEL, minutesLabel, monthDates, parseKey, planClashes, planDiff, planRowOf, rowsToCells, type LockReason, type PlanCells, type PlanRow,
} from "@/lib/app-schedule";
import { assignHostColors, hostIdOf, shopIdOf, titleCase } from "@/lib/published";
import { buildMonthWorkbook, fileBase, isWorkHour, listRows, LIST_HEADER, matrixRows, mcColors, toCsv, WORK_HOUR_FROM, WORK_HOUR_TO } from "@/lib/schedule-export";
import { campaignItems, DAYOFF_COLORS, dayOffItems, HOLIDAY_ALL_COLOR, HOLIDAY_SOME_COLOR, NOTE_COLORS, noteLanes, textOn, validNote, type BandItem, type LaneItem, type NoteKind, type ScheduleNote } from "@/lib/schedule-notes";
import { HOLIDAY_NAME_MAX, MAX_HOLIDAY_DAYS, validHoliday, type Holiday } from "@/lib/holidays";
import { exportFontCss } from "./MyPerformance";
import { Button, Field, Modal, PageHead, PlatformMark, useToast } from "./ui";
import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight, Download, Edit, File, Plus, Sheet, Table, Trash, Undo, Upload, X } from "./icons";
import { readXlsx, type ReadSheet } from "@/lib/xlsx-read";
import { importCells, pickSheet } from "@/lib/schedule-import";
import { parseCSV } from "@/lib/import";
import { storage } from "@/lib/storage";

const ERASE = "__erase__";
/** ย่อ-ขยายตาราง (เก็บเฉพาะเครื่องนี้ — เป็นค่าการแสดงผล ไม่ใช่ข้อมูลตาราง) */
const ZOOMS = [0.6, 0.7, 0.8, 0.9, 1, 1.15, 1.3, 1.5];
const ZOOM_KEY = "live-schedule:plan-zoom";
const COL_W = 52, TIME_W = 104;
/** ความกว้างขั้นต่ำของตารางที่ระดับย่อ-ขยาย z (เกินหน้าต่าง = เลื่อนซ้ายขวา) */
const gridMinWidth = (z: number, days: number) => Math.round(TIME_W * z) + days * Math.round(COL_W * z);
const ZOOM_MIN = 0.6, ZOOM_MAX = 1.5;
/** ระดับที่ใหญ่ที่สุดที่ตารางทั้งเดือนพอดีความกว้าง w (ละเอียดทีละ 1%) */
function fitZoom(w: number, days: number): number {
  for (let p = ZOOM_MAX * 100; p > ZOOM_MIN * 100; p--) if (gridMinWidth(p / 100, days) <= w) return p / 100;
  return ZOOM_MIN;
}
type Host = { id: string; name: string; color: string };
type ShopItem = { id: string; name: string; extra?: boolean };
type Sel = { shopId: string; a: [number, number]; b: [number, number] }; // [คอลัมน์วันที่, ชั่วโมง]
type Rect = { c0: number; c1: number; r0: number; r1: number };
type Clip = { grid: (string | null)[][]; text: string };
type Band = { kind: NoteKind; lanes: LaneItem<BandItem>[][]; canAdd: boolean };
type DayOffInit = { holiday?: Holiday; note?: ScheduleNote; date: string };
type ClashPair = { a: PlanRow; b: { platform: PlatformCode; shopName: string; date: string; startTime: string; endTime: string; hostName: string } };
type Ask = { title: string; body: ReactNode; ok: string; danger?: boolean; resolve: (v: boolean) => void };

const WD_TH = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
const wdOf = (date: string) => (dayIndex(date) + 4) % 7;
const nowAbsOf = () => dayIndex(todayBangkok()) * 1440 + nowBangkokMinutes();
const otherPf = (p: PlatformCode): PlatformCode => (p === "SHOPEE" ? "TIKTOK" : "SHOPEE");
const rectOf = (s: Sel): Rect => ({ c0: Math.min(s.a[0], s.b[0]), c1: Math.max(s.a[0], s.b[0]), r0: Math.min(s.a[1], s.b[1]), r1: Math.max(s.a[1], s.b[1]) });
const inEditable = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("input, textarea, select, [contenteditable='true']");

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** ข้อความแบบชีต (แท็บคั่นคอลัมน์ · ขึ้นบรรทัดคั่นแถว) → ตาราง */
function parseClip(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.slice(0, 24).map((l) => l.split("\t").slice(0, 31).map((x) => x.trim().replace(/^"|"$/g, "")));
}

export function SchedulePlanner() {
  const { db, hosts: storeHosts, refreshAll, customColors, can } = useStore();
  const canManage = can("schedule", "manage");   // supabase/034: ดูได้อย่างเดียว = เห็นตารางแต่แก้/เผยแพร่ไม่ได้
  const toast = useToast();
  const thisMonth = todayBangkok().slice(0, 7);
  const [appFrom, setAppFrom] = useState<string | null>(null);
  const [ready, setReady] = useState<"loading" | "ok" | "not_ready" | "error">("loading");
  const [month, setMonth] = useState<string | null>(null);
  const [platform, setPlatform] = useState<PlatformCode>("SHOPEE");
  const [draft, setDraft] = useState<PlanDraft | null>(null);
  const [otherDraft, setOtherDraft] = useState<PlanRow[] | null>(null);
  const [cells, setCells] = useState<PlanCells>({});
  const [base, setBase] = useState<PlanCells>({}); // ฉบับที่โหลดมา (ร่าง หรือที่เผยแพร่) ใช้บอกว่ามีการแก้ที่ยังไม่บันทึก
  const [extraHosts, setExtraHosts] = useState<Host[]>([]);
  const [extraShops, setExtraShops] = useState<ShopItem[]>([]);
  const [brush, setBrush] = useState<string | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [modal, setModal] = useState<null | "publish" | "week" | "host" | "shop" | "from">(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [hostQuery, setHostQuery] = useState("");
  const [loadKey, setLoadKey] = useState(0);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [clashPopup, setClashPopup] = useState<ClashPair[] | null>(null);
  const [strokeTick, setStrokeTick] = useState(0);
  const [notes, setNotes] = useState<ScheduleNote[]>([]);
  const [notesState, setNotesState] = useState<"loading" | "ok" | "not_ready" | "error">("loading");
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [holidaysState, setHolidaysState] = useState<"loading" | "ok" | "not_ready" | "error">("loading");
  const [noteEdit, setNoteEdit] = useState<{ note?: ScheduleNote; date: string } | null>(null);
  const [dayOffEdit, setDayOffEdit] = useState<DayOffInit | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [zoom, setZoomState] = useState(1);
  const blocksRef = useRef<HTMLDivElement>(null);
  useEffect(() => { const z = storage.get<number>(ZOOM_KEY); if (typeof z === "number" && z >= ZOOM_MIN && z <= ZOOM_MAX) setZoomState(z); }, []);
  const setZoom = (z: number) => { setZoomState(z); storage.set(ZOOM_KEY, z); };

  /** ถามยืนยันในแอป (แทน confirm ของเบราว์เซอร์) */
  const confirmAsk = useCallback((title: string, body: ReactNode, ok = "ยืนยัน", danger = false) =>
    new Promise<boolean>((resolve) => setAsk({ title, body, ok, danger, resolve })), []);

  // เดือนแรกที่ทำในแอป → เลือกเดือนเริ่มต้น
  useEffect(() => {
    let alive = true;
    void backend.planGet().then((r) => {
      if (!alive) return;
      if (r.ok) { setAppFrom(r.appFrom); setReady("ok"); setMonth((m) => m ?? (r.appFrom > thisMonth ? r.appFrom : addMonths(thisMonth, 1))); }
      else { setReady(r.error === "NOT_READY" ? "not_ready" : "error"); setMonth((m) => m ?? addMonths(thisMonth, 1)); }
    });
    void backend.holidays().then((r) => {
      if (!alive) return;
      if (r.ok) { setHolidays(r.list); setHolidaysState("ok"); } else setHolidaysState(r.error === "NOT_READY" ? "not_ready" : "error");
    });
    return () => { alive = false; };
  }, [thisMonth]);

  // แถวรายละเอียด (แคมเปญ / หมายเหตุ) ของเดือน
  useEffect(() => {
    if (!month) return;
    let alive = true;
    const ds = monthDates(month);
    void backend.scheduleNotes(ds[0], ds[ds.length - 1]).then((r) => {
      if (!alive) return;
      if (r.ok) { setNotes(r.list); setNotesState("ok"); } else setNotesState(r.error === "NOT_READY" ? "not_ready" : "error");
    });
    return () => { alive = false; };
  }, [month]);

  const editable = canManage && ready === "ok" && !!month && isAppMonth(month, appFrom);
  const nowAbs = useMemo(() => nowAbsOf(), [cells, month, platform]); // eslint-disable-line react-hooks/exhaustive-deps
  const dates = useMemo(() => (month ? monthDates(month) : []), [month]);

  // รอบที่เผยแพร่อยู่ของ Platform + เดือนนี้ (พร้อมสถานะยกเลิก/บันทึกผล)
  const scopeSchedules = useMemo(() => (month ? db.schedules.filter((s) => s.platform === platform && s.date.startsWith(month)) : []), [db.schedules, platform, month]);
  const published = useMemo(() => scopeSchedules.map(planRowOf), [scopeSchedules]);
  const locks = useMemo(() => {
    const m = new Map<string, { reason: LockReason; row: PlanRow }>();
    for (const s of scopeSchedules) { const r = lockReason(s, nowAbs); if (r) m.set(s.id, { reason: r, row: planRowOf(s) }); }
    return m;
  }, [scopeSchedules, nowAbs]);
  const fixedRows = useMemo(() => [...locks.values()].map((x) => x.row), [locks]);
  const lockedCells = useMemo(() => {
    const m = new Map<string, LockReason>();
    for (const { reason, row } of locks.values()) for (const k of Object.keys(rowsToCells([row]))) m.set(k, reason);
    return m;
  }, [locks]);
  const lockedSet = useMemo(() => new Set(lockedCells.keys()), [lockedCells]);
  const publishedCells = useMemo(() => rowsToCells(published), [published]);

  // โหลดฉบับร่างเมื่อเปลี่ยนเดือน / Platform (+ ร่างของอีก Platform ไว้ตรวจ MC ชนกัน)
  useEffect(() => {
    if (!month) return;
    let alive = true;
    setBrush(null); setSel(null); setOtherDraft(null);
    const apply = (d: PlanDraft | null) => {
      if (!alive) return;
      setDraft(d);
      const start = d ? rowsToCells(d.rows) : { ...publishedCells };
      // ช่องที่ล็อกใช้ตามที่เผยแพร่เสมอ (เช่น MC ยกเลิกหลังบันทึกร่าง)
      for (const k of lockedSet) { if (publishedCells[k]) start[k] = publishedCells[k]; else delete start[k]; }
      setCells(start); setBase(start);
      setExtraHosts((d?.members ?? []).map((m) => ({ id: m.id, name: m.name, color: m.color })));
      setExtraShops((d?.shops ?? []).map((s) => ({ id: s.id, name: s.name, extra: true })));
    };
    if (ready === "ok" && isAppMonth(month, appFrom)) {
      void backend.planGet(platform, month).then((r) => apply(r.ok ? r.draft : null));
      void backend.planGet(otherPf(platform), month).then((r) => { if (alive) setOtherDraft(r.ok && r.draft ? r.draft.rows : null); });
    } else apply(null);
    return () => { alive = false; };
    // publishedCells/lockedSet เปลี่ยนเมื่อข้อมูลในระบบเปลี่ยน → โหลดใหม่ผ่าน loadKey เท่านั้น เพื่อไม่ทับงานที่กำลังแก้
  }, [month, platform, ready, appFrom, loadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = useMemo(() => {
    const a = Object.keys(cells), b = Object.keys(base);
    return a.length !== b.length || a.some((k) => cells[k] !== base[k]);
  }, [cells, base]);
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  // MC / ร้าน
  const hostList = useMemo(() => {
    const m = new Map<string, Host>();
    for (const h of storeHosts) m.set(h.id, { id: h.id, name: h.name, color: h.color });
    // MC ใหม่ที่อยู่ในร่างเท่านั้น: ใช้สีที่แอดมินกำหนดเองถ้ามี
    for (const h of extraHosts) if (!m.has(h.id)) m.set(h.id, customColors[h.id] ? { ...h, color: customColors[h.id] } : h);
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [storeHosts, extraHosts, customColors]);
  const hostsById = useMemo(() => new Map(hostList.map((h) => [h.id, h])), [hostList]);
  const hostNames = useMemo(() => new Map(hostList.map((h) => [h.id, h.name])), [hostList]);
  const shopList = useMemo(() => {
    const m = new Map<string, ShopItem>();
    for (const s of [...db.shops].filter((x) => x.platform === platform && !x.isDemo).sort((a, b) => a.sortOrder - b.sortOrder)) m.set(s.id, { id: s.id, name: s.name });
    for (const r of published) if (!m.has(r.shopId)) m.set(r.shopId, { id: r.shopId, name: r.shopName });
    for (const s of extraShops) if (!m.has(s.id) && s.id.startsWith(shopIdOf(platform, "").replace(/_$/, ""))) m.set(s.id, s);
    return [...m.values()];
  }, [db.shops, platform, published, extraShops]);
  const shopNames = useMemo(() => new Map(shopList.map((s) => [s.id, s.name])), [shopList]);
  const shopIds = useMemo(() => new Set(shopList.map((s) => s.id)), [shopList]);

  // ตาราง → รอบ · MC ชน (รวมอีก Platform: ฉบับร่างถ้ามี ไม่งั้นที่เผยแพร่) · สรุป
  const rows = useMemo(() => (month ? cellsToRows(platform, month, cells, shopNames, hostNames, fixedRows) : []), [platform, month, cells, shopNames, hostNames, fixedRows]);
  const others = useMemo(() => {
    const op = otherPf(platform), m = month ?? "-";
    const keep = db.schedules.filter((s) => !(s.date.startsWith(m) && (s.platform === platform || (otherDraft && s.platform === op))));
    return otherDraft ? [...keep, ...otherDraft.map((r) => ({ ...r, status: "SCHEDULED" as const }))] : keep;
  }, [db.schedules, platform, month, otherDraft]);
  const clashes = useMemo(() => planClashes(rows, others), [rows, others]);
  const clashCells = useMemo(() => new Set(Object.keys(rowsToCells(rows.filter((r) => clashes.has(r.id))))), [rows, clashes]);
  const totals = useMemo(() => hostTotals(rows), [rows]);
  const minutesOf = useMemo(() => new Map(totals.map((t) => [t.hostId, t.minutes])), [totals]);
  const diff = useMemo(() => planDiff(published, rows), [published, rows]);
  const othersById = useMemo(() => new Map(others.map((s) => [s.id, s])), [others]);
  const clashPairs = useCallback((list: [string, string][]): ClashPair[] => list.flatMap(([id, o]) => {
    const a = rows.find((x) => x.id === id), b = othersById.get(o) ?? rows.find((x) => x.id === o);
    return a && b ? [{ a, b: { platform: b.platform, shopName: b.shopName, date: b.date, startTime: b.startTime, endTime: b.endTime, hostName: "hostName" in b ? b.hostName : a.hostName } }] : [];
  }), [rows, othersById]);

  // แจ้งเตือนแบบ Pop-up เมื่อมี MC เวลาชนกันใหม่ (หลังระบาย/วาง/คัดลอก · เดือนใหม่แจ้งครั้งแรกที่เปิด)
  const acked = useRef(new Set<string>());
  const painting = useRef(false);
  const [clashShown, setClashShown] = useState(0); // ป้ายเตือนอัปเดตหลังปล่อยเมาส์ — ไม่ให้ตารางเลื่อนระหว่างลาก
  useEffect(() => { acked.current = new Set(); }, [month, platform]);
  useEffect(() => {
    if (painting.current) return;
    setClashShown(clashes.size);
    if (!editable) return;
    const fresh: [string, string][] = [];
    for (const [id, list] of clashes) for (const o of list) {
      const sig = `${id}|${o}`;
      if (!acked.current.has(sig)) { acked.current.add(sig); fresh.push([id, o]); }
    }
    const pairs = clashPairs(fresh);
    if (pairs.length) setClashPopup(pairs);
  }, [clashes, strokeTick, editable]); // eslint-disable-line react-hooks/exhaustive-deps

  const colors = useMemo(() => new Map(hostList.map((h) => [h.id, { ...mcColors(h.color), c: h.color }])), [hostList]);

  // แถวรายละเอียด: แคมเปญ/หมายเหตุ + วันหยุดพิเศษ
  // แถว Campaign (แคมเปญ/หมายเหตุ) + แถว Day Off (วันหยุดพิเศษที่คิด % นอกเวลา + วันหยุดแจ้งเฉยๆ)
  const canNote = notesState === "ok";
  const canDayOff = holidaysState === "ok" || notesState === "ok";
  const bands = useMemo<Band[]>(() => [
    { kind: "CAMPAIGN", lanes: noteLanes(campaignItems(notes, platform, dates), dates), canAdd: canNote },
    { kind: "DAYOFF", lanes: noteLanes(dayOffItems(notes, holidays, platform, dates, (id) => hostNames.get(id) ?? id.replace(/^host_/, "")), dates), canAdd: canDayOff },
  ], [notes, holidays, platform, dates, hostNames, canNote, canDayOff]);

  // ---------- ระบาย (แปรง) ----------
  const cellsRef = useRef(cells);
  cellsRef.current = cells;
  const brushRef = useRef(brush);
  brushRef.current = brush;
  const last = useRef<string | null>(null);
  const strokeBase = useRef<PlanCells | null>(null);
  const selecting = useRef(false);

  /** สรุปการเปลี่ยนแปลงที่ทับ/ล้างชื่อเดิม เพื่อถามยืนยัน */
  const describeChanges = useCallback((before: PlanCells, after: PlanCells): { count: number; body: ReactNode } => {
    const touched = Object.keys(before).filter((k) => after[k] !== before[k]);
    const byOld = new Map<string, number>();
    for (const k of touched) byOld.set(before[k], (byOld.get(before[k]) ?? 0) + 1);
    const list = [...byOld].map(([id, n]) => `${hostNames.get(id) ?? id.replace(/^host_/, "")} ${n} ช่อง`).join(", ");
    return { count: touched.length, body: <p>ช่องที่มีชื่ออยู่แล้วจะถูกเปลี่ยน/ล้าง {touched.length} ช่อง: <b>{list}</b></p> };
  }, [hostNames]);

  const endStroke = useCallback(async () => {
    const before = strokeBase.current;
    strokeBase.current = null; painting.current = false; last.current = null;
    if (!before) return;
    const after = cellsRef.current;
    const ch = describeChanges(before, after);
    if (ch.count) {
      const erase = brushRef.current === ERASE;
      const ok = await confirmAsk(erase ? "ล้างช่องที่มีชื่อ?" : "แทนที่ชื่อเดิม?", <>{ch.body}{!erase && <p>เปลี่ยนเป็น <b>{hostNames.get(brushRef.current ?? "") ?? ""}</b></p>}</>, erase ? "ล้างช่อง" : "แทนที่", erase);
      if (!ok) { setCells(before); return; }
    }
    setStrokeTick((t) => t + 1);
  }, [confirmAsk, describeChanges, hostNames]);
  const endStrokeRef = useRef(endStroke);
  endStrokeRef.current = endStroke;
  useEffect(() => {
    const up = () => { selecting.current = false; if (strokeBase.current) void endStrokeRef.current(); };
    window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
    return () => { window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
  }, []);

  const paint = useCallback((keys: string[]) => {
    if (!editable || !brush) return;
    setCells((c) => {
      const want = brush === ERASE ? undefined : brush;
      let next: PlanCells | null = null;
      for (const k of keys) {
        if (lockedSet.has(k) || c[k] === want) continue;
        next ??= { ...c };
        if (want) next[k] = want; else delete next[k];
      }
      return next ?? c;
    });
  }, [editable, lockedSet, brush]);

  const posOf = useCallback((k: string) => { const p = parseKey(k); return { shopId: p.shopId, c: dates.indexOf(p.date), h: p.hour }; }, [dates]);

  const onCellDown = useCallback((k: string, _host: string | undefined, shift: boolean) => {
    if (brush) {
      if (!editable) return;
      setSel(null);
      strokeBase.current = cellsRef.current; painting.current = true; last.current = k; paint([k]);
      return;
    }
    // โหมดเลือกช่อง (ใช้ได้ทุกเดือน · คัดลอกจากเดือนที่มาจากชีตได้)
    const p = posOf(k);
    selecting.current = true;
    setSel((s) => (shift && s && s.shopId === p.shopId ? { ...s, b: [p.c, p.h] } : { shopId: p.shopId, a: [p.c, p.h], b: [p.c, p.h] }));
  }, [brush, editable, paint, posOf]);
  const onCellTap = useCallback((k: string, host: string | undefined) => {
    if (brush) { if (!editable) return; strokeBase.current = cellsRef.current; paint([k]); setTimeout(() => void endStrokeRef.current(), 0); return; }
    onCellDown(k, host, false); selecting.current = false;
  }, [brush, editable, paint, onCellDown]);
  // ลากเร็วจนข้ามช่อง → เติมช่องระหว่างทาง (แถวเดียวกัน หรือคอลัมน์เดียวกัน)
  const onCellEnter = useCallback((k: string) => {
    if (selecting.current) {
      const p = posOf(k);
      setSel((s) => (s && s.shopId === p.shopId && (s.b[0] !== p.c || s.b[1] !== p.h) ? { ...s, b: [p.c, p.h] } : s));
      return;
    }
    if (!painting.current) return;
    const keys = [k];
    const a = last.current ? parseKey(last.current) : null, b = parseKey(k);
    if (a && a.shopId === b.shopId) {
      if (a.hour === b.hour) { const [x, y] = [dayIndex(a.date), dayIndex(b.date)].sort((p, q) => p - q); for (let d = x + 1; d < y; d++) keys.push(cellKey(b.shopId, addDays(a.date, d - dayIndex(a.date)), b.hour)); }
      else if (a.date === b.date) { const [x, y] = [a.hour, b.hour].sort((p, q) => p - q); for (let h = x + 1; h < y; h++) keys.push(cellKey(b.shopId, b.date, h)); }
    }
    last.current = k;
    paint(keys);
  }, [paint, posOf]);
  const onCellDouble = useCallback((_k: string, host: string | undefined) => {
    if (!editable || !host) return;
    setSel(null); setBrush(host);
    toast("success", `เลือก ${hostNames.get(host) ?? ""} เป็นแปรงแล้ว — คลิก/ลากบนช่องเพื่อใส่`);
  }, [editable, hostNames, toast]);

  // ---------- คัดลอก / วาง / ล้าง แบบชีต ----------
  const clip = useRef<Clip | null>(null);
  const selRef = useRef(sel);
  selRef.current = sel;
  const selKeys = useCallback((s: Sel) => {
    const r = rectOf(s), out: string[] = [];
    for (let h = r.r0; h <= r.r1; h++) for (let c = r.c0; c <= r.c1; c++) if (dates[c]) out.push(cellKey(s.shopId, dates[c], h));
    return out;
  }, [dates]);
  const copySel = useCallback((): Clip | null => {
    const s = selRef.current;
    if (!s) return null;
    const r = rectOf(s), cur = cellsRef.current, grid: (string | null)[][] = [];
    for (let h = r.r0; h <= r.r1; h++) {
      const row: (string | null)[] = [];
      for (let c = r.c0; c <= r.c1; c++) row.push(dates[c] ? cur[cellKey(s.shopId, dates[c], h)] ?? null : null);
      grid.push(row);
    }
    const text = grid.map((row) => row.map((id) => (id ? (hostNames.get(id) ?? id.replace(/^host_/, "")).toUpperCase() : "")).join("\t")).join("\n");
    clip.current = { grid, text };
    return clip.current;
  }, [dates, hostNames]);

  const applyGrid = useCallback(async (grid: (string | null)[][], label: string) => {
    const s = selRef.current;
    if (!s) return;
    if (!editable) { toast("warning", "เดือนนี้แก้ไม่ได้ (มาจากชีต หรือยังไม่ได้ติดตั้ง)"); return; }
    const r = rectOf(s);
    const one = grid.length === 1 && grid[0].length === 1;
    const rowsN = one ? r.r1 - r.r0 + 1 : grid.length, colsN = one ? r.c1 - r.c0 + 1 : Math.max(...grid.map((x) => x.length));
    const before = cellsRef.current, next = { ...before };
    let skipped = 0;
    for (let i = 0; i < rowsN; i++) for (let j = 0; j < colsN; j++) {
      const h = r.r0 + i, c = r.c0 + j;
      if (h > 23 || !dates[c]) continue;
      const k = cellKey(s.shopId, dates[c], h);
      if (lockedSet.has(k)) { skipped++; continue; }
      const v = one ? grid[0][0] : grid[i]?.[j] ?? null;
      if (v) next[k] = v; else delete next[k];
    }
    const ch = describeChanges(before, next);
    if (ch.count) {
      const ok = await confirmAsk(`${label}ทับชื่อเดิม?`, ch.body, label);
      if (!ok) return;
    }
    setCells(next);
    setSel({ shopId: s.shopId, a: [r.c0, r.r0], b: [Math.min(r.c0 + colsN - 1, dates.length - 1), Math.min(r.r0 + rowsN - 1, 23)] });
    setStrokeTick((t) => t + 1);
    if (skipped) toast("warning", `ข้าม ${skipped} ช่องที่ล็อก`);
  }, [editable, dates, lockedSet, describeChanges, confirmAsk, toast]);

  /** ข้อความจากคลิปบอร์ด → รหัส MC (ชื่อไม่รู้จัก = ถามเพิ่มเป็น MC ใหม่) */
  const pasteText = useCallback(async (text: string) => {
    const c = clip.current;
    if (c && c.text === text) { await applyGrid(c.grid, "วาง"); return; }
    const raw = parseClip(text);
    if (!raw.length) return;
    const byName = new Map<string, string>();
    for (const h of hostList) { byName.set(h.name.trim().toLowerCase(), h.id); byName.set(h.id.replace(/^host_/, ""), h.id); }
    const unknown = new Set<string>();
    const look = (v: string) => (v ? byName.get(v.toLowerCase()) ?? byName.get(hostIdOf(v).replace(/^host_/, "")) ?? null : null);
    for (const row of raw) for (const v of row) if (v && !look(v)) unknown.add(v);
    let added: Host[] = [];
    if (unknown.size) {
      const names = [...new Set([...unknown].map((n) => titleCase(n)))].slice(0, 20);
      if (names.some((n) => n.length > 40)) { toast("warning", "ข้อความที่วางไม่ใช่ชื่อ MC"); return; }
      const ok = await confirmAsk("พบชื่อที่ยังไม่มีในระบบ", <p>เพิ่มเป็น MC ใหม่: <b>{names.join(", ")}</b>?</p>, "เพิ่มแล้ววาง");
      if (!ok) return;
      const colorsNew = assignHostColors([...hostList.map((h) => h.name), ...names]);
      added = names.map((n) => ({ id: hostIdOf(n), name: n, color: colorsNew.get(n) ?? "#E1122D" }));
      setExtraHosts((x) => [...x, ...added.filter((a) => !x.some((y) => y.id === a.id))]);
      for (const a of added) { byName.set(a.name.toLowerCase(), a.id); }
    }
    await applyGrid(raw.map((row) => row.map((v) => look(v))), "วาง");
  }, [hostList, applyGrid, confirmAsk, toast]);

  const clearSel = useCallback(async () => {
    const s = selRef.current;
    if (!s || !editable) return;
    const before = cellsRef.current, next = { ...before };
    for (const k of selKeys(s)) if (!lockedSet.has(k)) delete next[k];
    const ch = describeChanges(before, next);
    if (!ch.count) return;
    const ok = await confirmAsk("ล้างช่องที่เลือก?", ch.body, "ล้างช่อง", true);
    if (ok) { setCells(next); setStrokeTick((t) => t + 1); }
  }, [editable, selKeys, lockedSet, describeChanges, confirmAsk]);

  async function copyToClipboard() {
    const c = copySel();
    if (!c) return;
    try { await navigator.clipboard.writeText(c.text); } catch { /* ใช้คลิปบอร์ดในแอปแทน */ }
    toast("success", `คัดลอก ${c.grid.length * (c.grid[0]?.length ?? 0)} ช่องแล้ว — เลือกช่องปลายทาง แล้วกดวาง`);
  }
  async function pasteFromClipboard() {
    let text = "";
    try { text = await navigator.clipboard.readText(); } catch { /* ไม่ได้รับสิทธิ์ → ใช้ที่คัดลอกในแอป */ }
    if (!text && clip.current) text = clip.current.text;
    if (!text) { toast("warning", "ยังไม่ได้คัดลอกอะไร"); return; }
    await pasteText(text);
  }

  // คีย์ลัดแบบชีต (เมื่อไม่ได้พิมพ์ในช่องกรอก และไม่มีหน้าต่างเปิดอยู่)
  const blocked = !!(ask || modal || noteEdit || dayOffEdit || clashPopup);
  useEffect(() => {
    if (blocked) return;
    let pastePending = false, copyPending: "copy" | "cut" | null = null;
    const onCopy = (e: ClipboardEvent) => {
      if (inEditable(e.target) || !selRef.current) return;
      copyPending = null;
      const c = copySel();
      if (!c) return;
      e.clipboardData?.setData("text/plain", c.text); e.preventDefault();
      toast("success", `คัดลอก ${c.grid.length * (c.grid[0]?.length ?? 0)} ช่องแล้ว`);
    };
    const onCut = (e: ClipboardEvent) => { onCopy(e); if (selRef.current) void clearSel(); };
    const onPaste = (e: ClipboardEvent) => {
      if (inEditable(e.target) || !selRef.current) return;
      pastePending = false;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      e.preventDefault();
      if (text) void pasteText(text); else if (clip.current) void pasteText(clip.current.text);
    };
    const onKey = (e: KeyboardEvent) => {
      if (inEditable(e.target)) return;
      const s = selRef.current;
      if (e.key === "Escape") { setSel(null); setBrush(null); return; }
      if (!s) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && (e.key.toLowerCase() === "c" || e.key.toLowerCase() === "x")) {
        // ถ้าเบราว์เซอร์ไม่ส่งเหตุการณ์ copy → คัดลอกเอง
        const cut = e.key.toLowerCase() === "x";
        copyPending = cut ? "cut" : "copy";
        setTimeout(() => { if (copyPending) { copyPending = null; void copyToClipboard().then(() => { if (cut) void clearSel(); }); } }, 60);
        return;
      }
      if (mod && e.key.toLowerCase() === "v") {
        // บางเบราว์เซอร์ไม่ส่งเหตุการณ์ paste ถ้าไม่ได้อยู่ในช่องกรอก → อ่านคลิปบอร์ดเอง
        pastePending = true;
        setTimeout(() => { if (pastePending) { pastePending = false; void pasteFromClipboard(); } }, 60);
        return;
      }
      if (mod) return;
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); void clearSel(); return; }
      const mv: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const d = mv[e.key];
      if (!d) return;
      e.preventDefault();
      const clampC = (v: number) => Math.max(0, Math.min(dates.length - 1, v)), clampH = (v: number) => Math.max(0, Math.min(23, v));
      const nb: [number, number] = [clampC(s.b[0] + d[0]), clampH(s.b[1] + d[1])];
      setSel(e.shiftKey ? { ...s, b: nb } : { shopId: s.shopId, a: nb, b: nb });
    };
    document.addEventListener("copy", onCopy); document.addEventListener("cut", onCut); document.addEventListener("paste", onPaste);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("copy", onCopy); document.removeEventListener("cut", onCut); document.removeEventListener("paste", onPaste);
      window.removeEventListener("keydown", onKey);
    };
  }, [blocked, copySel, clearSel, pasteText, dates.length, toast]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!month) return <div className="ox-skeleton" style={{ height: 400 }} />;

  const draftPayload = (): Omit<PlanDraft, "updatedBy" | "updatedAt"> => {
    const used = new Set(rows.map((r) => r.hostId)), usedShops = new Set(rows.map((r) => r.shopId));
    return {
      rows,
      shops: shopList.filter((s) => usedShops.has(s.id) && !db.shops.some((x) => x.id === s.id)).map((s) => ({ id: s.id, platform, name: s.name })),
      members: hostList.filter((h) => used.has(h.id) && !db.members.some((x) => x.id === h.id)).map((h) => ({ id: h.id, name: h.name, color: h.color })),
    };
  };
  async function saveDraft() {
    setBusy("draft");
    const r = await backend.planSaveDraft(platform, month!, draftPayload());
    setBusy(null);
    if (!r.ok) { toast("danger", errorText(r)); return; }
    setBase(cells);
    setDraft({ ...draftPayload(), updatedBy: "", updatedAt: r.updatedAt });
    toast("success", "บันทึกฉบับร่างแล้ว — MC ยังไม่เห็นจนกว่าจะกดเผยแพร่");
  }
  async function discard() {
    const ok = await confirmAsk(draft ? "ทิ้งฉบับร่าง?" : "ยกเลิกการแก้ไข?", <p>{draft ? "ทิ้งฉบับร่างนี้ แล้วกลับไปใช้ตารางที่เผยแพร่อยู่" : "การแก้ไขที่ยังไม่บันทึกจะหายไป"}</p>, draft ? "ทิ้งฉบับร่าง" : "ยกเลิกการแก้ไข", true);
    if (!ok) return;
    if (draft) {
      const r = await backend.planDiscardDraft(platform, month!);
      if (!r.ok) { toast("danger", errorText(r)); return; }
    }
    setLoadKey((k) => k + 1);
    toast("success", draft ? "ทิ้งฉบับร่างแล้ว" : "ยกเลิกการแก้ไขแล้ว");
  }
  async function publish() {
    setBusy("publish");
    const payload = draftPayload();
    const pre = checkPublish(published, payload.rows, new Set([...locks.keys()].filter((id) => locks.get(id)!.reason !== "STARTED")), nowAbsOf(), others);
    if (!pre.ok && pre.error === "HOST_CLASH") { setBusy(null); setModal(null); setClashPopup(clashPairs([...clashes].flatMap(([id, l]) => l.map((o) => [id, o] as [string, string])))); return; }
    const r = await backend.planPublish(platform, month!, payload);
    if (!r.ok) {
      setBusy(null);
      const ids = (r.ids ?? []).slice(0, 3).map((id) => { const x = rows.find((y) => y.id === id) ?? published.find((y) => y.id === id) ?? othersById.get(id); return x ? fmtRow(x) : id; });
      toast("danger", `${errorText(r as { error: ApiError })}${ids.length ? `: ${ids.join(" · ")}` : ""}`);
      return;
    }
    await refreshAll();
    setBusy(null); setModal(null);
    setLoadKey((k) => k + 1);
    toast("success", `เผยแพร่ตาราง ${platformByCode(platform).name} ${fmtMonthName(month!)} แล้ว · เพิ่ม ${r.added} · ลบ ${r.removed} · รวม ${r.total} รอบ`);
  }

  const leaveOk = async (what: string) => !dirty || confirmAsk("มีการแก้ไขที่ยังไม่บันทึก", <p>{what}โดยไม่บันทึก? การแก้ไขจะหายไป (กด “บันทึกร่าง” ก่อนถ้าต้องการเก็บไว้)</p>, what, true);
  const goMonth = async (m: string) => { if (await leaveOk("เปลี่ยนเดือน")) setMonth(m); };
  const goPlatform = async (p: PlatformCode) => { if (p !== platform && await leaveOk("เปลี่ยน Platform")) setPlatform(p); };

  const prev = addMonths(month, -1);
  const copyPrev = async () => {
    const src = db.schedules.filter((s) => s.platform === platform && s.date.startsWith(prev)).map(planRowOf);
    if (!src.length) { toast("danger", `ไม่มีตาราง ${platformByCode(platform).name} ของ${fmtMonthName(prev)}ให้คัดลอก`); return; }
    const filled = Object.keys(cells).filter((k) => !lockedSet.has(k)).length;
    const ok = await confirmAsk(`คัดลอกจาก${fmtMonthName(prev)}?`, <p>วางตาราง {platformByCode(platform).name} ของ{fmtMonthName(prev)} ลงทั้งเดือน (จับคู่ตามวันในสัปดาห์){filled ? <> · <b>แทนที่ {filled} ช่องที่มีชื่ออยู่</b></> : null} · ช่องที่ล็อกไม่เปลี่ยน</p>, "คัดลอก", filled > 0);
    if (!ok) return;
    setCells(copyFromMonth(src, prev, month, cells, lockedSet, shopIds)); setStrokeTick((t) => t + 1);
    toast("success", `คัดลอกจาก${fmtMonthName(prev)}แล้ว — ตรวจแล้วกดบันทึกร่าง / เผยแพร่`);
  };
  const clearAll = async (shopId?: string) => {
    const n = Object.keys(cells).filter((k) => !lockedSet.has(k) && (!shopId || k.startsWith(`${shopId}|`))).length;
    if (!n) { toast("warning", "ไม่มีช่องให้ล้าง"); return; }
    const ok = await confirmAsk(shopId ? `ล้างร้าน ${shopNames.get(shopId)}?` : "ล้างทั้งเดือน?", <p>ล้าง <b>{n} ช่อง</b>{shopId ? ` ของร้าน ${shopNames.get(shopId)}` : ` ของ ${platformByCode(platform).name} ${fmtMonthName(month)}`} · ช่องที่ล็อกไม่เปลี่ยน · ยังไม่กระทบ MC จนกว่าจะเผยแพร่</p>, "ล้างช่อง", true);
    if (ok) setCells(clearCells(cells, lockedSet, shopId));
  };

  /** นำเข้าไฟล์ตาราง (.xlsx / .csv แบบชีตของทีม หรือไฟล์ที่ดาวน์โหลดจากหน้านี้) → ฉบับร่าง (ยังไม่เผยแพร่) */
  async function importFile(file: globalThis.File) {
    if (!editable || !month) return;
    const ext = file.name.toLowerCase().split(".").pop();
    if (ext !== "xlsx" && ext !== "csv") { toast("danger", "รองรับไฟล์ .xlsx หรือ .csv เท่านั้น (Excel รุ่นเก่า .xls ให้บันทึกเป็น .xlsx ก่อน)"); return; }
    if (file.size > 10 * 1024 * 1024) { toast("danger", "ไฟล์ใหญ่เกิน 10 MB"); return; }
    setBusy("import");
    let sheets: ReadSheet[];
    try {
      sheets = ext === "csv"
        ? [{ name: file.name.replace(/\.csv$/i, ""), rows: parseCSV((await file.text()).replace(/^\uFEFF/, "")) }]
        : await readXlsx(new Uint8Array(await file.arrayBuffer()));
    } catch { setBusy(null); toast("danger", "อ่านไฟล์ไม่ได้ — ไฟล์เสียหรือไม่ใช่ Excel/CSV"); return; }
    setBusy(null);
    const pick = pickSheet(sheets, platform, month);
    if (!pick.ok) { toast("danger", pick.error); return; }
    const res = pick.result;
    // ร้าน: จับคู่ตามชื่อ (ไม่สนตัวพิมพ์) · ร้านใหม่ถามก่อนเพิ่ม
    const shopByName = new Map(shopList.map((s) => [s.name.trim().toLowerCase(), s.id]));
    const shopOf = (n: string) => shopByName.get(n.trim().toLowerCase()) ?? shopIdOf(platform, n);
    const newShops = res.shops.filter((n) => !shopByName.has(n.trim().toLowerCase()) && !shopIds.has(shopIdOf(platform, n)));
    // MC: จับคู่แบบเดียวกับการวาง · ชื่อใหม่ถามก่อนเพิ่ม
    const byName = new Map<string, string>();
    for (const h of hostList) { byName.set(h.name.trim().toLowerCase(), h.id); byName.set(h.id.replace(/^host_/, ""), h.id); }
    const look = (v: string) => byName.get(v.trim().toLowerCase()) ?? byName.get(hostIdOf(v).replace(/^host_/, "")) ?? null;
    const newHosts = [...new Set(res.slots.map((s) => s.host).filter((v) => !look(v)).map((n) => titleCase(n)))];
    if (newHosts.some((n) => n.length > 40)) { toast("danger", "พบข้อความยาวในช่องตาราง — ไม่ใช่ชื่อ MC ตรวจไฟล์อีกครั้ง"); return; }
    if (newShops.length || newHosts.length) {
      const ok = await confirmAsk("พบชื่อที่ยังไม่มีในระบบ", <>
        {newShops.length > 0 && <p>เพิ่มร้านใหม่ ({pfName}): <b>{newShops.join(", ")}</b></p>}
        {newHosts.length > 0 && <p>เพิ่ม MC ใหม่: <b>{newHosts.slice(0, 20).join(", ")}{newHosts.length > 20 ? ` และอีก ${newHosts.length - 20} คน` : ""}</b></p>}
        <p className="ox-xs ox-muted">ถ้าชื่อสะกดต่างจากเดิม ให้ยกเลิกแล้วแก้ชื่อในไฟล์ก่อน</p>
      </>, "เพิ่มแล้วนำเข้า");
      if (!ok) return;
      if (newShops.length) setExtraShops((x) => [...x, ...newShops.map((n) => ({ id: shopIdOf(platform, n), name: n, extra: true })).filter((a) => !x.some((y) => y.id === a.id))]);
      if (newHosts.length) {
        const cs = assignHostColors([...hostList.map((h) => h.name), ...newHosts]);
        const added = newHosts.map((n) => ({ id: hostIdOf(n), name: n, color: cs.get(n) ?? "#E1122D" }));
        setExtraHosts((x) => [...x, ...added.filter((a) => !x.some((y) => y.id === a.id))]);
        for (const a of added) byName.set(a.name.toLowerCase(), a.id);
      }
    }
    const r = importCells(cells, res, month, shopOf, look, lockedSet);
    const ch = describeChanges(cells, r.cells);
    if (!ch.count) { toast("warning", `ไฟล์ "${pick.sheet}" ตรงกับตารางปัจจุบันแล้ว — ไม่มีอะไรเปลี่ยน`); return; }
    const ok = await confirmAsk(`นำเข้าตาราง ${pfName} ${fmtMonthName(month)}?`, <>
      <p>จากไฟล์ <b>{file.name}</b>{pick.sheet !== file.name.replace(/\.csv$/i, "") ? <> · แท็บ <b>{pick.sheet}</b></> : null} · {res.shops.length} ร้าน · {r.filled} ช่อง</p>
      <p className="ox-xs ox-muted">ช่องของร้านที่อยู่ในไฟล์ถูกแทนที่ทั้งเดือน · ร้านอื่นไม่เปลี่ยน · ช่องที่ล็อกไม่เปลี่ยน{r.skippedLocked ? ` (ข้าม ${r.skippedLocked} ช่อง)` : ""} · ยังไม่กระทบ MC จนกว่าจะเผยแพร่</p>
      {res.errors.length > 0 && <p className="ox-xs" style={{ color: "var(--omnix-danger-fg, #dc2626)" }}>ข้าม {res.errors.length} แถวที่อ่านไม่ได้ เช่น แถว {res.errors[0].row}: {res.errors[0].message}</p>}
      {ch.body}
    </>, "นำเข้าลงฉบับร่าง", true);
    if (!ok) return;
    setCells(r.cells); setStrokeTick((t) => t + 1);
    toast("success", `นำเข้าแล้ว ${r.filled} ช่อง — ตรวจแล้วกดบันทึกร่าง / เผยแพร่`);
  }

  const appMonthNote = ready === "not_ready"
    ? <div className="ox-alert ox-alert--warning" role="status">ฐานข้อมูลยังไม่ได้ติดตั้งการจัดตารางในแอป — รันไฟล์ <code>supabase/020-app-schedule.sql</code> ใน Supabase ก่อน · ระหว่างนี้ดูและดาวน์โหลดตารางได้</div>
    : ready === "error" ? <div className="ox-alert ox-alert--danger" role="alert">โหลดการตั้งค่าไม่สำเร็จ ลองรีเฟรชหน้า</div>
    : !editable ? <div className="ox-alert ox-alert--info" role="status">{fmtMonthName(month)} ใช้ตารางจาก Google Sheets (ดูอย่างเดียว) · ทำตารางในแอปได้ตั้งแต่{appFrom ? fmtMonthName(appFrom) : "—"} · เลือกช่องแล้วคัดลอกไปวางในเดือนที่ทำในแอปได้</div>
    : null;

  const status = !editable ? null
    : dirty ? <span className="ls-plan-status is-dirty">มีการแก้ไขที่ยังไม่บันทึก</span>
    : draft ? <span className="ls-plan-status is-draft">ฉบับร่าง · บันทึก {fmtTs(draft.updatedAt)} · MC ยังไม่เห็น</span>
    : published.length ? <span className="ls-plan-status is-live"><Check size={14} />เผยแพร่แล้ว · MC เห็นตารางนี้</span>
    : <span className="ls-plan-status">ยังไม่มีตาราง</span>;

  const filteredHosts = hostList.filter((h) => !hostQuery.trim() || h.name.toLowerCase().includes(hostQuery.trim().toLowerCase()));
  const pfName = platformByCode(platform).name;
  const selCount = sel ? (rectOf(sel).c1 - rectOf(sel).c0 + 1) * (rectOf(sel).r1 - rectOf(sel).r0 + 1) : 0;
  const selHost = sel ? cells[cellKey(sel.shopId, dates[sel.a[0]] ?? "", sel.a[1])] : undefined;
  const pfCount = (p: PlatformCode) => (p === platform ? rows.length : otherDraft ? otherDraft.length : db.schedules.filter((s) => s.platform === p && s.date.startsWith(month)).length);

  return (
    <div className={`ls-plan is-${platform.toLowerCase()}`}>
      <PageHead icon={<Calendar />} title="จัดตารางไลฟ์" desc="ทำตารางไลฟ์รายเดือนแบบเดียวกับชีต · บันทึกร่างไว้ก่อน แล้วกดเผยแพร่ให้ MC เห็น">
        <PlannerDownload month={month} platform={platform} rows={rows} shops={shopList} hosts={hostsById} notes={notes} holidays={holidays} />
      </PageHead>

      <div className="ls-plan-bar">
        <div className="ls-plan-month">
          <Button variant="ghost" icon aria-label="เดือนก่อนหน้า" onClick={() => void goMonth(addMonths(month, -1))}><ChevronLeft size={18} /></Button>
          <MonthPicker month={month} thisMonth={thisMonth} appFrom={editable || ready === "ok" ? appFrom : null} onPick={(m) => void goMonth(m)} />
          <Button variant="ghost" icon aria-label="เดือนถัดไป" onClick={() => void goMonth(addMonths(month, 1))}><ChevronRight size={18} /></Button>
        </div>
        <div className="ls-plan-pf" role="tablist" aria-label="Platform">
          {PLATFORMS.map((p) => <button key={p.code} type="button" role="tab" aria-selected={platform === p.code} className={`ls-plan-pf__btn is-${p.code.toLowerCase()}${platform === p.code ? " is-active" : ""}`} onClick={() => void goPlatform(p.code)}>
            <PlatformMark platform={p.code} size={34} /><span><strong>{p.name}</strong><small className="ox-num">{pfCount(p.code)} รอบ</small></span>
          </button>)}
        </div>
        {status}
        <span className="ls-plan-bar__spacer" />
        {ready === "ok" && <button type="button" className="ls-plan-from" disabled={!canManage} onClick={() => setModal("from")}>ทำในแอปตั้งแต่ <strong>{appFrom ? fmtMonthName(appFrom) : "—"}</strong><Edit size={14} /></button>}
      </div>

      {appMonthNote}
      {notesState === "not_ready" && <div className="ox-alert ox-alert--warning" role="status">แถวรายละเอียด (แคมเปญ / หมายเหตุ) ยังใช้ไม่ได้ — รันไฟล์ <code>supabase/021-schedule-notes.sql</code> ใน Supabase ก่อน</div>}

      {editable && <div className="ls-plan-tools">
        <div className="ls-plan-tools__pf"><PlatformMark platform={platform} size={20} />กำลังจัดตาราง <strong>{pfName}</strong> · {fmtMonthName(month)}</div>
        <div className="ls-plan-palette" role="toolbar" aria-label="เลือก MC สำหรับใส่ในช่อง">
          <button type="button" className={`ls-plan-chip is-select${!brush ? " is-active" : ""}`} aria-pressed={!brush} onClick={() => setBrush(null)}><Table size={14} />เลือกช่อง</button>
          <button type="button" className={`ls-plan-chip is-erase${brush === ERASE ? " is-active" : ""}`} aria-pressed={brush === ERASE} onClick={() => { setSel(null); setBrush(brush === ERASE ? null : ERASE); }}><X size={14} />ยางลบ</button>
          {hostList.length > 8 && <input className="ox-control ls-plan-search" placeholder="ค้นหา MC" value={hostQuery} onChange={(e) => setHostQuery(e.target.value)} aria-label="ค้นหา MC" />}
          {filteredHosts.map((h) => {
            const c = colors.get(h.id)!;
            return <button key={h.id} type="button" className={`ls-plan-chip${brush === h.id ? " is-active" : ""}`} style={{ ["--c" as string]: h.color, ["--bg" as string]: c.bg, ["--fg" as string]: c.fg }} aria-pressed={brush === h.id} onClick={() => { setSel(null); setBrush(brush === h.id ? null : h.id); }}>
              <span className="ls-plan-chip__dot" />{h.name}<small className="ox-num">{minutesOf.get(h.id) ? `${minutesLabel(minutesOf.get(h.id)!)} ชม.` : ""}</small>
            </button>;
          })}
          <button type="button" className="ls-plan-chip is-add" onClick={() => setModal("host")}><Plus size={14} />เพิ่ม MC</button>
        </div>
        <div className="ls-plan-actions">
          <Button size="sm" onClick={() => void copyPrev()}><Undo size={14} />คัดลอกจาก{fmtMonthName(prev)}</Button>
          <Button size="sm" onClick={() => setModal("week")}><Table size={14} />คัดลอกสัปดาห์</Button>
          <Button size="sm" onClick={() => setModal("shop")}><Plus size={14} />เพิ่มร้าน</Button>
          <Button size="sm" disabled={!!busy} onClick={() => fileRef.current?.click()}><Upload size={14} />{busy === "import" ? "กำลังอ่านไฟล์…" : "นำเข้าไฟล์ตาราง"}</Button>
          <input ref={fileRef} type="file" hidden accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importFile(f); }} />
          <Button size="sm" variant="ghost" onClick={() => void clearAll()}><Trash size={14} />ล้างทั้งเดือน</Button>
          <span className="ls-plan-bar__spacer" />
          {(dirty || draft) && <Button size="sm" variant="ghost" onClick={() => void discard()}>{draft ? "ทิ้งฉบับร่าง" : "ยกเลิกการแก้ไข"}</Button>}
          <Button size="sm" disabled={!dirty || !!busy} onClick={() => void saveDraft()}>{busy === "draft" ? "กำลังบันทึก…" : "บันทึกร่าง"}</Button>
          <Button size="sm" variant="primary" disabled={!!busy || (!dirty && !draft && !diff.added.length && !diff.removed.length)} onClick={() => setModal("publish")}>เผยแพร่ให้ MC</Button>
        </div>
        <p className="ox-xs ox-muted ls-plan-hint">{brush
          ? (brush === ERASE ? "ยางลบ: คลิกหรือลากบนช่องเพื่อล้าง (ถามยืนยันก่อนล้าง)" : `กำลังใส่ ${hostsById.get(brush)?.name ?? ""}: คลิกหรือลากบนช่อง · ทับชื่อเดิมจะถามยืนยันก่อน`)
          : "เลือกช่อง: คลิก/ลากเลือกช่วง · Ctrl/⌘+C คัดลอก · Ctrl/⌘+V วาง (วางจาก Google Sheets ได้) · Delete ล้าง · ดับเบิลคลิกชื่อ = ใช้ MC คนนั้นเป็นแปรง"}</p>
      </div>}

      {clashShown > 0 && <div className="ox-alert ox-alert--danger" role="alert">
        <div><strong>MC เวลาชนกัน {clashShown} รอบ</strong> — แก้ก่อนเผยแพร่ (ช่องกรอบแดง) · <button type="button" className="ls-linkbtn" onClick={() => setClashPopup(clashPairs([...clashes].flatMap(([id, l]) => l.map((o) => [id, o] as [string, string]))))}>ดูรายการ</button></div>
      </div>}

      <div className="ls-plan-summary">
        <span><strong className="ox-num">{rows.length}</strong> รอบ</span>
        <span><strong className="ox-num">{minutesLabel(totals.reduce((n, t) => n + t.minutes, 0))}</strong> ชม.</span>
        <span><strong className="ox-num">{totals.length}</strong> MC</span>
        {editable && (diff.added.length > 0 || diff.removed.length > 0) && <span className="ls-plan-diff">เทียบกับที่เผยแพร่: <b className="is-add">+{diff.added.length}</b> <b className="is-del">−{diff.removed.length}</b></span>}
        {locks.size > 0 && <span className="ox-muted">ล็อก {locks.size} รอบ</span>}
        <span className="ls-plan-legend"><i className="is-work" />เวลางาน {String(WORK_HOUR_FROM).padStart(2, "0")}:00–{WORK_HOUR_TO}:00</span>
        <span className="ls-plan-zoom" role="group" aria-label="ย่อ-ขยายตาราง">
          <button type="button" aria-label="ย่อตาราง" disabled={zoom <= ZOOM_MIN} onClick={() => setZoom([...ZOOMS].reverse().find((z) => z < zoom - 0.001) ?? ZOOM_MIN)}>−</button>
          <button type="button" className="ls-plan-zoom__val ox-num" title="กลับเป็น 100%" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <button type="button" aria-label="ขยายตาราง" disabled={zoom >= ZOOM_MAX} onClick={() => setZoom(ZOOMS.find((z) => z > zoom + 0.001) ?? ZOOM_MAX)}>+</button>
          <button type="button" className="ls-plan-zoom__fit" title="ย่อ-ขยายให้เห็นครบทั้งเดือนในหน้าต่างนี้" onClick={() => {
            const w = blocksRef.current?.querySelector<HTMLElement>(".ls-plan-scroll")?.clientWidth ?? (blocksRef.current?.clientWidth ?? 0) - 2;
            setZoom(fitZoom(w, dates.length));
          }}>พอดีจอ</button>
        </span>
      </div>

      <div className="ls-plan-blocks" ref={blocksRef}>
        {shopList.map((shop) => (
          <ShopBlock key={shop.id} zoom={zoom} platform={platform} shop={shop} dates={dates} cells={cells} colors={colors} hosts={hostsById} lockedCells={lockedCells} clashCells={clashCells}
            editable={editable} brushMode={!!brush} sel={sel && sel.shopId === shop.id ? rectOf(sel) : null} bands={bands}
            collapsed={collapsed.has(shop.id)} onToggle={() => setCollapsed((c) => { const n = new Set(c); if (n.has(shop.id)) n.delete(shop.id); else n.add(shop.id); return n; })}
            onDown={onCellDown} onTap={onCellTap} onEnter={onCellEnter} onDouble={onCellDouble} onClear={() => void clearAll(shop.id)}
            onBand={(kind, item, date) => {
              if (kind === "DAYOFF") { if (canDayOff) setDayOffEdit({ holiday: item?.holiday, note: item?.note, date }); return; }
              if (canNote) setNoteEdit({ note: item?.note, date });
            }} />
        ))}
        {!shopList.length && <div className="ox-empty"><div className="ox-empty__title">ยังไม่มีร้านของ {pfName}</div>{editable && <Button onClick={() => setModal("shop")}><Plus size={14} />เพิ่มร้าน</Button>}</div>}
      </div>

      {totals.length > 0 && <div className="ox-card"><div className="ox-card__body">
        <div className="ox-section-title"><h2 className="ls-plan-h2"><PlatformMark platform={platform} size={20} />ชั่วโมงไลฟ์ต่อ MC · {pfName} {fmtMonthName(month)}</h2></div>
        <div className="ls-plan-totals">{totals.map((t) => { const c = colors.get(t.hostId); return <span key={t.hostId} className="ls-plan-total" style={{ ["--c" as string]: c?.c ?? "#999", ["--bg" as string]: c?.bg, ["--fg" as string]: c?.fg }}><span className="ls-plan-chip__dot" />{t.hostName}<b className="ox-num">{minutesLabel(t.minutes)} ชม.</b><small className="ox-num">{t.rounds} รอบ</small></span>; })}</div>
      </div></div>}

      {sel && <div className="ls-plan-selbar" role="toolbar" aria-label="ช่องที่เลือก">
        <span className="ox-num">เลือก {selCount} ช่อง</span>
        <button type="button" onClick={() => void copyToClipboard()}>คัดลอก</button>
        {editable && <button type="button" onClick={() => void pasteFromClipboard()}>วาง</button>}
        {editable && <button type="button" onClick={() => void clearSel()}>ล้าง</button>}
        {editable && selHost && selCount === 1 && <button type="button" onClick={() => onCellDouble("", selHost)}>ใช้ {hostNames.get(selHost) ?? ""} ระบาย</button>}
        <button type="button" aria-label="ยกเลิกการเลือก" onClick={() => setSel(null)}><X size={16} /></button>
      </div>}

      {modal === "publish" && <PublishModal month={month} platform={platform} diff={diff} scope={scopeSchedules} busy={busy === "publish"} onClose={() => setModal(null)} onConfirm={() => void publish()} />}
      {modal === "week" && <WeekModal month={month} onClose={() => setModal(null)} onCopy={async (from, tos) => {
        let c = cells; for (const to of tos) c = copyDays(c, month, from, to, lockedSet, shopIds);
        const ch = describeChanges(cells, c);
        setModal(null);
        if (ch.count && !(await confirmAsk("คัดลอกสัปดาห์ทับชื่อเดิม?", ch.body, "คัดลอก"))) return;
        setCells(c); setStrokeTick((t) => t + 1); toast("success", "คัดลอกสัปดาห์แล้ว");
      }} />}
      {modal === "host" && <NameModal title="เพิ่ม MC" label="ชื่อ MC (ชื่อเล่นที่ใช้ในตาราง)" onClose={() => setModal(null)} onSave={(name) => {
        const id = hostIdOf(name);
        if (hostsById.has(id)) { setBrush(id); setModal(null); toast("warning", `มี ${hostsById.get(id)!.name} อยู่แล้ว — เลือกให้แล้ว`); return; }
        const cs = assignHostColors([...hostList.map((h) => h.name), name]);
        setExtraHosts((x) => [...x, { id, name, color: cs.get(name) ?? "#e1122d" }]); setBrush(id); setModal(null);
      }} />}
      {modal === "shop" && <NameModal title={`เพิ่มร้าน (${pfName})`} label="ชื่อร้าน" onClose={() => setModal(null)} onSave={(name) => {
        const id = shopIdOf(platform, name);
        if (shopIds.has(id)) { setModal(null); toast("warning", `มีร้าน ${name} อยู่แล้ว`); return; }
        setExtraShops((x) => [...x, { id, name, extra: true }]); setModal(null);
      }} />}
      {modal === "from" && appFrom && <FromModal current={appFrom} thisMonth={thisMonth} onClose={() => setModal(null)} onSave={async (m) => {
        const r = await backend.planSetFrom(m);
        if (!r.ok) { toast("danger", errorText(r)); return; }
        setAppFrom(r.appFrom); setModal(null);
        toast("success", `ทำตารางในแอปตั้งแต่${fmtMonthName(r.appFrom)} · เดือนก่อนหน้านั้นใช้ชีตตามเดิม`);
      }} />}
      {noteEdit && <NoteModal platform={platform} month={month} init={noteEdit} onClose={() => setNoteEdit(null)} confirmAsk={confirmAsk}
        onSaved={(n, removed) => { setNotes((list) => (removed ? list.filter((x) => x.id !== n.id) : [...list.filter((x) => x.id !== n.id), n])); setNoteEdit(null); toast("success", removed ? "ลบรายการแล้ว" : "บันทึกรายการแล้ว"); }} />}
      {dayOffEdit && <DayOffModal month={month} platform={platform} init={dayOffEdit} hosts={storeHosts.map((h) => ({ id: h.id, name: h.name, color: h.color }))}
        canCount={holidaysState === "ok"} canInfo={notesState === "ok"} confirmAsk={confirmAsk} onClose={() => setDayOffEdit(null)}
        onSaved={(r) => {
          if (r.removedHoliday) setHolidays((l) => l.filter((x) => x.id !== r.removedHoliday));
          if (r.removedNote) setNotes((l) => l.filter((x) => x.id !== r.removedNote));
          if (r.holiday) setHolidays((l) => [...l.filter((x) => x.id !== r.holiday!.id), r.holiday!]);
          if (r.note) setNotes((l) => [...l.filter((x) => x.id !== r.note!.id), r.note!]);
          setDayOffEdit(null);
          toast("success", r.holiday || r.note ? "บันทึกวันหยุดแล้ว" : "ลบวันหยุดแล้ว");
        }} />}
      {clashPopup && <ClashModal pairs={clashPopup} platform={platform} onClose={() => setClashPopup(null)} />}
      {ask && <Modal title={ask.title} onClose={() => { ask.resolve(false); setAsk(null); }}
        foot={<><Button onClick={() => { ask.resolve(false); setAsk(null); }}>ยกเลิก</Button><Button variant={ask.danger ? "danger" : "primary"} autoFocus onClick={() => { ask.resolve(true); setAsk(null); }}>{ask.ok}</Button></>}>
        <div className="ox-stack ls-plan-ask">{ask.body}</div>
      </Modal>}
    </div>
  );
}

// จอสัมผัส: ลากนิ้ว = เลื่อนตาราง จึงใส่ชื่อ/เลือกช่องเมื่อแตะ (click) ทีละช่อง
let lastPointer = "mouse";

/* ---------------- บล็อกร้าน (แถวรายละเอียด + แถวชั่วโมง × คอลัมน์วันที่) ---------------- */
const ShopBlock = memo(function ShopBlock({ zoom, platform, shop, dates, cells, colors, hosts, lockedCells, clashCells, editable, brushMode, sel, bands, collapsed, onToggle, onDown, onTap, onEnter, onDouble, onClear, onBand }: {
  zoom: number; platform: PlatformCode; shop: ShopItem; dates: string[]; cells: PlanCells; colors: ReadonlyMap<string, { bg: string; fg: string; c: string }>; hosts: ReadonlyMap<string, Host>;
  lockedCells: ReadonlyMap<string, LockReason>; clashCells: ReadonlySet<string>; editable: boolean; brushMode: boolean; sel: Rect | null; bands: Band[];
  collapsed: boolean; onToggle: () => void; onDown: (k: string, host: string | undefined, shift: boolean) => void; onTap: (k: string, host: string | undefined) => void;
  onEnter: (k: string) => void; onDouble: (k: string, host: string | undefined) => void; onClear: () => void; onBand: (kind: NoteKind, item: BandItem | null, date: string) => void;
}) {
  let hours = 0;
  for (const d of dates) for (const h of HOURS) if (cells[cellKey(shop.id, d, h)]) hours++;
  return (
    <section className="ls-plan-block" data-shop={shop.id}>
      <header className="ls-plan-block__head">
        <button type="button" className="ls-plan-block__toggle" aria-expanded={!collapsed} onClick={onToggle}>
          <ChevronDown size={16} className={collapsed ? "is-collapsed" : ""} /><PlatformMark platform={platform} size={28} /><strong>{shop.name.toUpperCase()}</strong>
        </button>
        <span className="ox-xs ox-muted ox-num">{platformByCode(platform).name} · {hours} ชม.{shop.extra ? " · ร้านใหม่" : ""}</span>
        <span className="ls-plan-bar__spacer" />
        {editable && hours > 0 && <Button size="sm" variant="ghost" onClick={onClear}>ล้างร้านนี้</Button>}
      </header>
      {!collapsed && <div className="ls-plan-scroll">
        {/* กว้างเต็มหน้าต่าง · แคบกว่าขั้นต่ำตามระดับย่อ-ขยาย = เลื่อนซ้ายขวา */}
        <table className={`ls-plan-grid${brushMode ? " is-brush" : ""}`} data-export-grid
          style={{ width: `max(100%, ${gridMinWidth(zoom, dates.length)}px)`, ["--pz" as string]: zoom }}>
          <colgroup><col style={{ width: Math.round(TIME_W * zoom) }} />{dates.map((d) => <col key={d} />)}</colgroup>
          <thead>
            {bands.flatMap((band) => (band.lanes.length ? band.lanes : [[]]).map((lane, li) => {
              const dayoff = band.kind === "DAYOFF";
              const addTitle = band.canAdd ? (dayoff ? "เพิ่มวันหยุด" : "เพิ่มรายละเอียด / แคมเปญ") : undefined;
              const empty = (c: number) => { const d = dates[c]; return <td key={`e${c}`} className={`ls-plan-note is-empty${band.canAdd ? " is-add" : ""}`} onClick={() => onBand(band.kind, null, d)} title={addTitle} />; };
              const out: ReactNode[] = [];
              let c = 0;
              for (const it of [...lane].sort((a, b) => a.start - b.start)) {
                for (; c < it.start; c++) out.push(empty(c));
                out.push(<td key={it.item.key} colSpan={it.span} className="ls-plan-note" style={{ ["--n" as string]: it.item.color, ["--nt" as string]: textOn(it.item.color) }}>
                  <button type="button" onClick={() => onBand(band.kind, it.item, it.item.from)}
                    title={`${it.item.text} · ${it.item.from.slice(8)}–${it.item.to.slice(8)}${dayoff ? (it.item.holiday ? " · คิด % นอกเวลา" : " · แจ้งเฉยๆ") : ""}`}>{it.item.text}</button>
                </td>);
                c = it.start + it.span;
              }
              for (; c < dates.length; c++) out.push(empty(c));
              return <tr key={`${band.kind}${li}`} className={`ls-plan-notes${dayoff ? " is-dayoff" : ""}`}><th className={`ls-plan-grid__note-label${dayoff ? " is-dayoff" : ""}`}>{li === 0 ? (dayoff ? "Day Off" : "Campaign") : ""}</th>{out}</tr>;
            }))}
            <tr><th className="ls-plan-grid__corner" rowSpan={2}><span className="ls-plan-grid__corner-in"><PlatformMark platform={platform} size={20} />{shop.name.toUpperCase()}</span></th>{dates.map((d) => <th key={d} className={wdOf(d) % 6 === 0 ? "is-weekend" : ""}>{WD_TH[wdOf(d)]}</th>)}</tr>
            <tr className="ls-plan-daterow">{dates.map((d) => <th key={d} className={`ox-num${wdOf(d) % 6 === 0 ? " is-weekend" : ""}`}>{d.slice(8, 10)}</th>)}</tr>
          </thead>
          <tbody>
            {HOURS.map((h) => {
              const work = isWorkHour(h);
              return (
                <tr key={h} className={work ? "is-work" : undefined}>
                  <th className={`ls-plan-grid__time ox-num${work ? " is-work" : ""}`}>{hourLabel(h)}</th>
                  {dates.map((d, c) => {
                    const k = cellKey(shop.id, d, h);
                    const id = cells[k];
                    const host = id ? hosts.get(id) : undefined;
                    const col = id ? colors.get(id) : undefined;
                    const lock = lockedCells.get(k);
                    const name = host?.name ?? id?.replace(/^host_/, "") ?? "";
                    const inSel = !!sel && c >= sel.c0 && c <= sel.c1 && h >= sel.r0 && h <= sel.r1;
                    const edge = inSel ? `${c === sel!.c0 ? " sl" : ""}${c === sel!.c1 ? " sr" : ""}${h === sel!.r0 ? " st" : ""}${h === sel!.r1 ? " sb" : ""}` : "";
                    return (
                      <td key={d} className={`ls-plan-cell${id ? " is-filled" : ""}${work ? " is-work" : ""}${lock ? " is-locked" : ""}${clashCells.has(k) ? " is-clash" : ""}${editable && !lock ? " is-editable" : ""}${inSel ? ` is-sel${edge}` : ""}`}
                        style={id ? { ["--c" as string]: col?.c ?? "#999", ["--bg" as string]: col?.bg ?? "#F1F3F6", ["--fg" as string]: col?.fg ?? "#1F2937" } : undefined}
                        title={`${d} ${hourLabel(h)}${name ? ` · ${name}` : ""}${lock ? ` · ล็อก: ${LOCK_LABEL[lock]}` : ""}`}
                        onPointerDown={(e) => { lastPointer = e.pointerType; if (e.button !== 0 || e.pointerType === "touch") return; e.preventDefault(); onDown(k, id, e.shiftKey); }}
                        onPointerEnter={() => onEnter(k)}
                        onClick={() => { if (lastPointer === "touch") onTap(k, id); }}
                        onDoubleClick={() => onDouble(k, id)}>
                        {name ? name.toUpperCase().slice(0, 8) : ""}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>}
    </section>
  );
});

/* ---------------- Pop-up: MC เวลาชนกัน ---------------- */
function ClashModal({ pairs, platform, onClose }: { pairs: ClashPair[]; platform: PlatformCode; onClose: () => void }) {
  const cross = pairs.filter((p) => p.b.platform !== platform).length;
  const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
  return (
    <Modal title={cross ? "MC ลงเวลาซ้ำกันทั้ง Shopee และ TikTok" : "MC ลงเวลาซ้ำกัน"} onClose={onClose} foot={<Button variant="primary" autoFocus onClick={onClose}>รับทราบ ไปแก้ไข</Button>}>
      <div className="ox-stack">
        <div className="ox-alert ox-alert--danger" role="alert">MC คนเดียวกันไลฟ์ 2 ที่พร้อมกันไม่ได้ — แก้ช่องที่ขึ้นกรอบแดงก่อนเผยแพร่</div>
        <ul className="ls-plan-clashlist">
          {pairs.slice(0, 12).map((p, i) => <li key={i}>
            <strong>{p.a.hostName}</strong> · {dm(p.a.date)}
            <span className="ls-plan-clashlist__pair">
              <span><PlatformMark platform={p.a.platform} size={18} />{p.a.shopName} {p.a.startTime}–{p.a.endTime}</span>
              <span className="ls-plan-clashlist__vs">ชนกับ</span>
              <span><PlatformMark platform={p.b.platform} size={18} />{p.b.shopName} {p.b.startTime}–{p.b.endTime}{p.b.date !== p.a.date ? ` (${dm(p.b.date)})` : ""}</span>
            </span>
          </li>)}
        </ul>
        {pairs.length > 12 && <p className="ox-xs ox-muted">และอีก {pairs.length - 12} รายการ</p>}
      </div>
    </Modal>
  );
}

/* ---------------- แถวรายละเอียด: เพิ่ม / แก้ / ลบ ---------------- */
function NoteModal({ platform, month, init, onClose, onSaved, confirmAsk }: {
  platform: PlatformCode; month: string; init: { note?: ScheduleNote; date: string }; onClose: () => void;
  onSaved: (n: ScheduleNote, removed?: boolean) => void; confirmAsk: (title: string, body: ReactNode, ok?: string, danger?: boolean) => Promise<boolean>;
}) {
  const toast = useToast();
  const n = init.note;
  const [text, setText] = useState(n?.text ?? "");
  const [from, setFrom] = useState(n?.from ?? init.date);
  const [to, setTo] = useState(n?.to ?? init.date);
  const [color, setColor] = useState<string>(n?.color ?? NOTE_COLORS[0]);
  const [scope, setScope] = useState<"one" | "both">(n && n.platform === null ? "both" : "one");
  const [busy, setBusy] = useState(false);
  const value = { platform: scope === "both" ? null : (n?.platform ?? platform), from, to: to < from ? from : to, text, color };
  const ok = validNote(value);
  async function submit() {
    if (!(await confirmAsk(n ? "บันทึกการแก้ไข?" : "เพิ่มรายการ?", <p>“{text.trim()}” · {from.slice(8)}/{from.slice(5, 7)}{value.to !== from ? `–${value.to.slice(8)}/${value.to.slice(5, 7)}` : ""} · {value.platform ? platformByCode(value.platform).name : "Shopee และ TikTok"}</p>, "บันทึก"))) return;
    setBusy(true);
    const r = await backend.saveScheduleNote({ ...value, id: n?.id });
    setBusy(false);
    if (!r.ok) { toast("danger", errorText(r)); return; }
    onSaved(r.note);
  }
  async function remove() {
    if (!n || !(await confirmAsk("ลบรายการนี้?", <p>“{n.text}” จะหายจากตารางทุกคน</p>, "ลบ", true))) return;
    setBusy(true);
    const r = await backend.deleteScheduleNote(n.id);
    setBusy(false);
    if (!r.ok) { toast("danger", errorText(r)); return; }
    onSaved(n, true);
  }
  return (
    <Modal title={n ? "แก้รายละเอียด / แคมเปญ" : "เพิ่มรายละเอียด / แคมเปญ"} onClose={onClose}
      foot={<>{n && <Button variant="danger" disabled={busy} onClick={() => void remove()}><Trash size={14} />ลบ</Button>}<span className="ls-plan-bar__spacer" /><Button onClick={onClose}>ยกเลิก</Button><Button variant="primary" disabled={!ok || busy} onClick={() => void submit()}>บันทึก</Button></>}>
      <div className="ox-stack">
        <Field label="ข้อความ" htmlFor="note-text" help="เช่น 12.12 ลดใหญ่วันเกิด · Mid-Month Sale · ไลฟ์พิเศษ (ไม่เกิน 80 ตัวอักษร)">
          <input id="note-text" className="ox-control" autoFocus maxLength={80} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <div className="ls-plan-note-dates">
          <Field label="ตั้งแต่วันที่" htmlFor="note-from"><input id="note-from" type="date" className="ox-control" value={from} min={`${month}-01`} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="ถึงวันที่" htmlFor="note-to"><input id="note-to" type="date" className="ox-control" value={to < from ? from : to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        <fieldset className="ls-plan-swatches"><legend className="ox-label">สี</legend>
          {NOTE_COLORS.map((c) => <button key={c} type="button" className={color === c ? "is-active" : ""} style={{ background: c }} aria-label={`สี ${c}`} aria-pressed={color === c} onClick={() => setColor(c)}>{color === c && <Check size={14} />}</button>)}
        </fieldset>
        <fieldset className="ls-plan-scope"><legend className="ox-label">แสดงใน</legend>
          <label className="ox-check"><input type="radio" checked={scope === "one"} onChange={() => setScope("one")} /><PlatformMark platform={n?.platform ?? platform} size={16} />{platformByCode(n?.platform ?? platform).name} เท่านั้น</label>
          <label className="ox-check"><input type="radio" checked={scope === "both"} onChange={() => setScope("both")} />ทั้ง Shopee และ TikTok</label>
        </fieldset>
        <div className="ls-plan-note-preview"><span style={{ background: color }}>{text.trim() || "ตัวอย่าง"}</span></div>
      </div>
    </Modal>
  );
}

/* ---------------- แถว Day Off: เพิ่ม / แก้ / ลบ ---------------- */
// คิด % นอกเวลา = วันหยุดพิเศษเดิม (supabase/019 · ทั้งทีม หรือบาง MC · ตั้งที่ ตั้งค่า → วันหยุดพิเศษ ได้เหมือนเดิม)
// แจ้งเฉยๆ = รายการ DAYOFF ใน gl_schedule_notes (supabase/022 · ไม่กระทบ %)
type DayOffSaved = { holiday?: Holiday; note?: ScheduleNote; removedHoliday?: string; removedNote?: string };
function DayOffModal({ month, platform, init, hosts, canCount, canInfo, confirmAsk, onClose, onSaved }: {
  month: string; platform: PlatformCode; init: DayOffInit; hosts: Host[]; canCount: boolean; canInfo: boolean;
  confirmAsk: (title: string, body: ReactNode, ok?: string, danger?: boolean) => Promise<boolean>; onClose: () => void; onSaved: (r: DayOffSaved) => void;
}) {
  const toast = useToast();
  const { holiday, note } = init;
  const [type, setType] = useState<"count" | "info">(holiday ? "count" : note ? "info" : canCount ? "count" : "info");
  const [text, setText] = useState(holiday?.name ?? note?.text ?? "");
  const [from, setFrom] = useState(holiday?.from ?? note?.from ?? init.date);
  const [to, setTo] = useState(holiday?.to ?? note?.to ?? init.date);
  const [scope, setScope] = useState<"all" | "some">(holiday && holiday.hostIds.length ? "some" : "all");
  const [picked, setPicked] = useState<Set<string>>(new Set(holiday?.hostIds ?? []));
  const [color, setColor] = useState<string>(note?.color ?? DAYOFF_COLORS[0]);
  const [busy, setBusy] = useState(false);
  const end = to < from ? from : to;
  const hostIds = scope === "some" ? [...picked] : [];
  const holidayValue = { from, to: end, name: text.trim(), hostIds };
  const noteValue = { platform: note?.platform ?? null, from, to: end, text: text.trim(), color, kind: "DAYOFF" as const };
  const valid = type === "count" ? validHoliday(holidayValue) && (scope === "all" || hostIds.length > 0) : validNote(noteValue);
  const maxLen = type === "count" ? HOLIDAY_NAME_MAX : 80;
  const shown = type === "count" ? (scope === "some" ? HOLIDAY_SOME_COLOR : HOLIDAY_ALL_COLOR) : color;
  const hostName = (id: string) => hosts.find((h) => h.id === id)?.name ?? id.replace(/^host_/, "");
  const range = `${Number(from.slice(8))}/${Number(from.slice(5, 7))}${end !== from ? `–${Number(end.slice(8))}/${Number(end.slice(5, 7))}` : ""}`;

  async function submit() {
    const who = type === "count" ? (scope === "all" ? "MC ทุกคน" : hostIds.map(hostName).join(", ")) : "";
    const body = <>
      <p>“{text.trim()}” · {range}</p>
      {type === "count"
        ? <p>วันหยุดของ <b>{who}</b> — รอบไลฟ์ที่เริ่มในวันนี้ของคนเหล่านี้คิด <b>% นอกเวลา</b> (รวมรอบที่บันทึกผลไปแล้ว)</p>
        : <p>แจ้งเฉยๆ — ไม่กระทบ % ค่าคอม</p>}
    </>;
    if (!(await confirmAsk(holiday || note ? "บันทึกการแก้ไขวันหยุด?" : "เพิ่มวันหยุด?", body, "บันทึก"))) return;
    setBusy(true);
    const out: DayOffSaved = {};
    if (type === "count") {
      const r = await backend.saveHoliday({ ...holidayValue, id: holiday?.id });
      if (!r.ok) { setBusy(false); toast("danger", errorText(r)); return; }
      out.holiday = r.holiday;
      if (note) { const d = await backend.deleteScheduleNote(note.id); if (d.ok) out.removedNote = note.id; }
    } else {
      const r = await backend.saveScheduleNote({ ...noteValue, id: note?.id });
      if (!r.ok) { setBusy(false); toast("danger", r.error === "NOT_READY" ? "ยังเพิ่มแบบ “แจ้งเฉยๆ” ไม่ได้ — รันไฟล์ supabase/022-dayoff-row.sql ใน Supabase ก่อน" : errorText(r)); return; }
      out.note = r.note;
      if (holiday) { const d = await backend.deleteHoliday(holiday.id); if (d.ok) out.removedHoliday = holiday.id; }
    }
    setBusy(false);
    onSaved(out);
  }
  async function remove() {
    const name = holiday?.name ?? note?.text ?? "";
    const body = <p>“{name}” จะหายจากตาราง{holiday ? " และหน้า ตั้งค่า → วันหยุดพิเศษ · รอบในวันนั้นกลับไปคิด % ตามเวลาทำงานปกติ" : ""}</p>;
    if (!(await confirmAsk("ลบวันหยุดนี้?", body, "ลบ", true))) return;
    setBusy(true);
    const r = holiday ? await backend.deleteHoliday(holiday.id) : await backend.deleteScheduleNote(note!.id);
    setBusy(false);
    if (!r.ok) { toast("danger", errorText(r)); return; }
    onSaved(holiday ? { removedHoliday: holiday.id } : { removedNote: note!.id });
  }

  return (
    <Modal title={holiday || note ? "แก้วันหยุด (Day Off)" : "เพิ่มวันหยุด (Day Off)"} onClose={onClose}
      foot={<>{(holiday || note) && <Button variant="danger" disabled={busy} onClick={() => void remove()}><Trash size={14} />ลบ</Button>}<span className="ls-plan-bar__spacer" /><Button onClick={onClose}>ยกเลิก</Button><Button variant="primary" disabled={!valid || busy} onClick={() => void submit()}>บันทึก</Button></>}>
      <div className="ox-stack">
        <fieldset className="ls-plan-scope ls-plan-dtype"><legend className="ox-label">ประเภท</legend>
          <label className={`ls-plan-dtype__opt${type === "count" ? " is-active" : ""}${!canCount ? " is-disabled" : ""}`}>
            <input type="radio" checked={type === "count"} disabled={!canCount} onChange={() => setType("count")} />
            <span><strong>วันหยุด MC — คิด % นอกเวลา</strong><small>เช่น Day Off, พักร้อน · MC ที่หยุดวันนั้นไลฟ์แล้วได้ % นอกเวลา</small></span>
          </label>
          <label className={`ls-plan-dtype__opt${type === "info" ? " is-active" : ""}${!canInfo ? " is-disabled" : ""}`}>
            <input type="radio" checked={type === "info"} disabled={!canInfo} onChange={() => setType("info")} />
            <span><strong>แจ้งเฉยๆ — ไม่กระทบ %</strong><small>เช่น OFFICE หยุด, OP+CS หยุด, งานบริษัท</small></span>
          </label>
        </fieldset>
        <Field label="ข้อความ" htmlFor="dayoff-text" help={`ไม่เกิน ${maxLen} ตัวอักษร`}>
          <input id="dayoff-text" className="ox-control" autoFocus maxLength={maxLen} value={text} onChange={(e) => setText(e.target.value)} placeholder={type === "count" ? "Day Off" : "OFFICE หยุด"} />
        </Field>
        <div className="ls-plan-note-dates">
          <Field label="ตั้งแต่วันที่" htmlFor="dayoff-from"><input id="dayoff-from" type="date" className="ox-control" value={from} min={`${month}-01`} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="ถึงวันที่" htmlFor="dayoff-to" help={type === "count" ? `ไม่เกิน ${MAX_HOLIDAY_DAYS} วัน` : undefined}><input id="dayoff-to" type="date" className="ox-control" value={end} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        {type === "count" ? <>
          <fieldset className="ls-plan-scope"><legend className="ox-label">ใช้กับ</legend>
            <label className="ox-check"><input type="radio" checked={scope === "all"} onChange={() => setScope("all")} />MC ทุกคน</label>
            <label className="ox-check"><input type="radio" checked={scope === "some"} onChange={() => setScope("some")} />เฉพาะบางคน</label>
          </fieldset>
          {scope === "some" && <div className="ls-plan-dpick" role="group" aria-label="เลือก MC">
            {hosts.map((h) => <button key={h.id} type="button" aria-pressed={picked.has(h.id)} className={`ls-plan-chip${picked.has(h.id) ? " is-active" : ""}`}
              style={{ ["--c" as string]: h.color, ["--bg" as string]: mcColors(h.color).bg, ["--fg" as string]: mcColors(h.color).fg }}
              onClick={() => setPicked((p) => { const n = new Set(p); if (n.has(h.id)) n.delete(h.id); else n.add(h.id); return n; })}><span className="ls-plan-chip__dot" />{h.name}</button>)}
          </div>}
          <p className="ox-xs ox-muted">สีตั้งให้เอง: ทุกคน = ดำ · บางคน = ฟ้า · แก้ได้ที่ ตั้งค่า → วันหยุดพิเศษ ด้วย</p>
        </> : <>
          <fieldset className="ls-plan-swatches"><legend className="ox-label">สี</legend>
            {DAYOFF_COLORS.map((c) => <button key={c} type="button" className={color === c ? "is-active" : ""} style={{ background: c, color: textOn(c), borderColor: "var(--omnix-border)" }} aria-label={`สี ${c}`} aria-pressed={color === c} onClick={() => setColor(c)}>{color === c && <Check size={14} />}</button>)}
          </fieldset>
          <p className="ox-xs ox-muted">แสดงใน {note?.platform ? platformByCode(note.platform).name : "Shopee และ TikTok"}{note?.platform ? "" : ` (กำลังดู ${platformByCode(platform).name})`}</p>
        </>}
        <div className="ls-plan-note-preview"><span style={{ background: shown, color: textOn(shown), fontStyle: "normal" }}>{text.trim() || (type === "count" ? "Day Off" : "OFFICE หยุด")}</span></div>
      </div>
    </Modal>
  );
}

/* ---------------- ยืนยันการเผยแพร่ ---------------- */
function PublishModal({ month, platform, diff, scope, busy, onClose, onConfirm }: { month: string; platform: PlatformCode; diff: ReturnType<typeof planDiff>; scope: Schedule[]; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  const confirmedRemoved = diff.removed.filter((r) => scope.find((s) => s.id === r.id)?.action?.confirmedAt);
  const affected = new Set([...diff.added, ...diff.removed].map((r) => r.hostName));
  return (
    <Modal title={`เผยแพร่ตาราง ${platformByCode(platform).name} ${fmtMonthName(month)}`} onClose={onClose}
      foot={<><Button onClick={onClose}>ยกเลิก</Button><Button variant="primary" disabled={busy} onClick={onConfirm}>{busy ? "กำลังเผยแพร่…" : "เผยแพร่ให้ MC"}</Button></>}>
      <div className="ox-stack">
        <p className="ls-plan-h2"><PlatformMark platform={platform} size={20} />ตารางนี้จะแทนที่ตาราง {platformByCode(platform).name} ทั้งเดือน และ MC จะเห็นทันที</p>
        <div className="ls-plan-summary">
          <span><b className="is-add ox-num">+{diff.added.length}</b> รอบใหม่</span>
          <span><b className="is-del ox-num">−{diff.removed.length}</b> รอบที่ลบ/เปลี่ยน</span>
          <span><b className="ox-num">{diff.same}</b> รอบเดิม</span>
        </div>
        {affected.size > 0 && <p className="ox-xs ox-muted">MC ที่ตารางเปลี่ยน: {[...affected].sort().join(", ")}</p>}
        {confirmedRemoved.length > 0 && <div className="ox-alert ox-alert--warning">มี {confirmedRemoved.length} รอบที่ MC กดยืนยันแล้วจะถูกลบหรือเปลี่ยน — แจ้ง MC ให้ทราบด้วย</div>}
        {diff.removed.length > 0 && <details><summary className="ox-xs">ดูรอบที่ลบ/เปลี่ยน</summary><ul className="ls-plan-clash">{diff.removed.slice(0, 30).map((r) => <li key={r.id}>{fmtRow(r)}</li>)}</ul></details>}
      </div>
    </Modal>
  );
}

/* ---------------- คัดลอกสัปดาห์ ---------------- */
function WeekModal({ month, onClose, onCopy }: { month: string; onClose: () => void; onCopy: (from: string, to: string[]) => void | Promise<void> }) {
  const n = monthDates(month).length;
  const weeks = [1, 8, 15, 22, 29].filter((d) => d <= n).map((d) => ({ start: `${month}-${String(d).padStart(2, "0")}`, label: `${d}–${Math.min(d + 6, n)}` }));
  const [from, setFrom] = useState(weeks[0].start);
  const [to, setTo] = useState<Set<string>>(new Set(weeks.slice(1).map((w) => w.start)));
  return (
    <Modal title="คัดลอกสัปดาห์" onClose={onClose} foot={<><Button onClick={onClose}>ยกเลิก</Button><Button variant="primary" disabled={!to.size} onClick={() => void onCopy(from, [...to].filter((x) => x !== from))}>คัดลอก</Button></>}>
      <div className="ox-stack">
        <p className="ox-xs ox-muted">คัดลอกทุกร้านของ 7 วันที่เลือก ไปวางในสัปดาห์ปลายทาง (วันในสัปดาห์ตรงกัน) · ช่องปลายทางถูกแทนที่ · ช่องที่ล็อกไม่เปลี่ยน</p>
        <Field label="คัดลอกจากวันที่" htmlFor="wk-from">
          <select id="wk-from" className="ox-control" value={from} onChange={(e) => { setFrom(e.target.value); setTo((t) => { const x = new Set(t); x.delete(e.target.value); return x; }); }}>
            {weeks.map((w) => <option key={w.start} value={w.start}>{w.label} {fmtMonthName(month)}</option>)}
          </select>
        </Field>
        <fieldset className="ls-plan-weeks"><legend className="ox-label">วางในวันที่</legend>
          {weeks.filter((w) => w.start !== from).map((w) => <label key={w.start} className="ox-check"><input type="checkbox" checked={to.has(w.start)} onChange={(e) => setTo((t) => { const x = new Set(t); if (e.target.checked) x.add(w.start); else x.delete(w.start); return x; })} />{w.label}</label>)}
        </fieldset>
      </div>
    </Modal>
  );
}

function NameModal({ title, label, onClose, onSave }: { title: string; label: string; onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState("");
  const ok = name.trim().length >= 1 && name.trim().length <= 40;
  return (
    <Modal title={title} onClose={onClose} foot={<><Button onClick={onClose}>ยกเลิก</Button><Button variant="primary" disabled={!ok} onClick={() => onSave(name.trim())}>เพิ่ม</Button></>}>
      <Field label={label} htmlFor="plan-name" help="ระบบเพิ่มให้เมื่อกดเผยแพร่ตารางที่มีชื่อนี้">
        <input id="plan-name" className="ox-control" autoFocus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && ok) onSave(name.trim()); }} />
      </Field>
    </Modal>
  );
}

const TH_MONTH_SHORT = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat("th-TH", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2027, i, 1))));

/** ปุ่มชื่อเดือน → กดแล้วเลือกเดือน/ปีได้ทันที (แทนการกดลูกศรทีละเดือน) */
function MonthPicker({ month, thisMonth, appFrom, onPick }: { month: string; thisMonth: string; appFrom: string | null; onPick: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(Number(month.slice(0, 4)));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div className="ls-mpick" ref={ref}>
      <button type="button" className="ls-mpick__btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => { setYear(Number(month.slice(0, 4))); setOpen(!open); }}>
        <strong>{fmtMonthName(month)}</strong><ChevronDown size={16} />
      </button>
      {open && <div className="ls-mpick__pop" role="dialog" aria-label="เลือกเดือน">
        <div className="ls-mpick__year">
          <Button variant="ghost" icon size="sm" aria-label="ปีก่อนหน้า" onClick={() => setYear(year - 1)}><ChevronLeft size={16} /></Button>
          <strong className="ox-num">{year}</strong>
          <Button variant="ghost" icon size="sm" aria-label="ปีถัดไป" onClick={() => setYear(year + 1)}><ChevronRight size={16} /></Button>
        </div>
        <div className="ls-mpick__grid">
          {TH_MONTH_SHORT.map((label, i) => {
            const m = `${year}-${String(i + 1).padStart(2, "0")}`;
            const app = !!appFrom && m >= appFrom;
            return <button key={m} type="button" className={`ls-mpick__m${m === month ? " is-active" : ""}${m === thisMonth ? " is-now" : ""}${app ? " is-app" : ""}`}
              aria-current={m === month ? "true" : undefined} title={app ? "ทำตารางในแอป" : "ตารางจาก Google Sheets (ดูอย่างเดียว)"}
              onClick={() => { setOpen(false); if (m !== month) onPick(m); }}>{label}</button>;
          })}
        </div>
        <div className="ls-mpick__foot ox-xs ox-muted">
          {appFrom && <span><i className="ls-mpick__dot" />ทำในแอป</span>}
          {month !== thisMonth && <button type="button" className="ls-mpick__now" onClick={() => { setOpen(false); onPick(thisMonth); }}>ไปเดือนนี้</button>}
        </div>
      </div>}
    </div>
  );
}

function FromModal({ current, thisMonth, onClose, onSave }: { current: string; thisMonth: string; onClose: () => void; onSave: (m: string) => Promise<void> }) {
  const [m, setM] = useState(current);
  const [busy, setBusy] = useState(false);
  const options = Array.from({ length: 14 }, (_, i) => addMonths(thisMonth, i - 1));
  if (!options.includes(current)) options.unshift(current);
  return (
    <Modal title="ทำตารางในแอปตั้งแต่เดือน" onClose={onClose} foot={<><Button onClick={onClose}>ยกเลิก</Button><Button variant="primary" disabled={busy || m === current} onClick={async () => { setBusy(true); await onSave(m); setBusy(false); }}>บันทึก</Button></>}>
      <div className="ox-stack">
        <Field label="เดือนแรกที่แอดมินทำตารางในแอป" htmlFor="plan-from">
          <select id="plan-from" className="ox-control" value={m} onChange={(e) => setM(e.target.value)}>
            {options.map((x) => <option key={x} value={x}>{fmtMonthName(x)}</option>)}
          </select>
        </Field>
        <p className="ox-xs ox-muted">ตั้งแต่เดือนนี้เป็นต้นไป ระบบไม่อ่านตารางจาก Google Sheets (แท็บของเดือนนั้นในชีตถูกข้าม) · รอบที่มีอยู่ในระบบแล้วคงไว้ แก้ต่อในหน้านี้ได้ · เดือนก่อนหน้ายังซิงก์จากชีตตามเดิม</p>
      </div>
    </Modal>
  );
}

/* ---------------- ดาวน์โหลด ---------------- */
function PlannerDownload({ month, platform, rows, shops, hosts, notes, holidays }: { month: string; platform: PlatformCode; rows: PlanRow[]; shops: ShopItem[]; hosts: ReadonlyMap<string, Host>; notes: ScheduleNote[]; holidays: Holiday[] }) {
  const { db } = useStore();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close); window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); window.removeEventListener("keydown", esc); };
  }, [open]);

  const usedShops = (pf: PlatformCode, list: readonly PlanRow[]) => {
    const ids = new Set(list.map((r) => r.shopId));
    const known = (pf === platform ? shops : db.shops.filter((s) => s.platform === pf).sort((a, b) => a.sortOrder - b.sortOrder).map((s) => ({ id: s.id, name: s.name })));
    const out = known.filter((s) => ids.has(s.id));
    for (const r of list) if (!out.some((s) => s.id === r.shopId)) out.push({ id: r.shopId, name: r.shopName });
    return out;
  };
  // Platform ที่เปิดอยู่ = ตามที่เห็นบนหน้าจอ (รวมฉบับร่าง) · อีก Platform = ที่เผยแพร่อยู่
  const scopeRows = (pf: PlatformCode) => (pf === platform ? rows : db.schedules.filter((s) => s.platform === pf && s.date.startsWith(month)).map(planRowOf));
  const names = new Map([...hosts].map(([id, h]) => [id, h.name]));
  const monthSchedules = db.schedules.filter((s) => s.date.startsWith(month));

  async function run(kind: "xlsx" | "matrix" | "list" | "pdf" | "png") {
    setBusy(kind); setErr(null);
    try {
      const nowAbs = nowAbsOf();
      if (kind === "xlsx") {
        const scopes = PLATFORMS.map((p) => { const r = scopeRows(p.code); return { platform: p.code, shops: usedShops(p.code, r), rows: r }; });
        const bytes = buildMonthWorkbook(month, scopes, monthSchedules, new Map([...hosts].map(([id, h]) => [id, { name: h.name, color: h.color }])), nowAbs, notes, holidays);
        save(new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${fileBase(month)}.xlsx`);
      } else if (kind === "matrix") {
        save(new Blob([toCsv(matrixRows(month, usedShops(platform, rows), rows, names, notes, platform, holidays))], { type: "text/csv;charset=utf-8" }), `${fileBase(month, platform)}_แบบชีต.csv`);
      } else if (kind === "list") {
        save(new Blob([toCsv([LIST_HEADER, ...listRows(monthSchedules, nowAbs)])], { type: "text/csv;charset=utf-8" }), `${fileBase(month)}_รายการรอบ.csv`);
      } else {
        const { toPng } = await import("html-to-image");
        const font = await exportFontCss();
        const grids = [...document.querySelectorAll<HTMLElement>("[data-export-grid]")];
        if (!grids.length) throw new Error("no grid");
        const shots: { url: string; w: number; h: number }[] = [];
        for (const el of grids) {
          const w = el.scrollWidth, h = el.scrollHeight;
          shots.push({ url: await toPng(el, { pixelRatio: 2, backgroundColor: "#ffffff", width: w, height: h, cacheBust: true, fontEmbedCSS: font }), w, h });
        }
        if (kind === "png") {
          // รวมทุกร้านเป็นรูปเดียว (เรียงลงมา)
          const imgs = await Promise.all(shots.map((s) => new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = s.url; })));
          const W = Math.max(...imgs.map((i) => i.width)), GAP = 32;
          const canvas = document.createElement("canvas");
          canvas.width = W; canvas.height = imgs.reduce((n, i) => n + i.height + GAP, -GAP);
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
          let y = 0; for (const i of imgs) { ctx.drawImage(i, 0, y); y += i.height + GAP; }
          const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
          if (!blob) throw new Error("png");
          save(blob, `${fileBase(month, platform)}.png`);
        } else {
          const { jsPDF } = await import("jspdf");
          const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
          const pw = pdf.internal.pageSize.getWidth(), ph = pdf.internal.pageSize.getHeight(), m = 8;
          shots.forEach((s, i) => {
            if (i) pdf.addPage();
            const scale = Math.min((pw - m * 2) / s.w, (ph - m * 2) / s.h);
            pdf.addImage(s.url, "PNG", m, m, s.w * scale, s.h * scale, undefined, "FAST");
          });
          save(pdf.output("blob"), `${fileBase(month, platform)}.pdf`);
        }
      }
      setOpen(false);
    } catch {
      setErr("ดาวน์โหลดไม่สำเร็จ ลองอีกครั้ง");
    }
    setBusy(null);
  }
  const pf = platformByCode(platform).name;
  const items: { k: "xlsx" | "matrix" | "list" | "pdf" | "png"; icon: ReactNode; t: string; d: string }[] = [
    { k: "xlsx", icon: <Sheet size={20} />, t: "Excel (.xlsx)", d: `ทั้งเดือน: แท็บ Shopee · TikTok · รายการรอบ · สรุป MC` },
    { k: "matrix", icon: <Table size={20} />, t: "CSV แบบตารางชีต", d: `${pf} · หน้าตาเหมือนชีต วางใน Google Sheets ได้` },
    { k: "list", icon: <File size={20} />, t: "CSV แบบรายการ", d: "1 แถว = 1 รอบ พร้อมสถานะ ยกเลิก / ไม่ครบเวลา" },
    { k: "pdf", icon: <File size={20} />, t: "PDF", d: `${pf} · หน้าละร้าน พร้อมพิมพ์ (ร้านที่เปิดอยู่)` },
    { k: "png", icon: <Download size={20} />, t: "PNG", d: `${pf} · รูปภาพ ส่งต่อในแชทได้` },
  ];
  return <div className="ls-perf-export" ref={boxRef}>
    <button type="button" className="ls-perf-export__btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
      <Download size={18} />ดาวน์โหลด<ChevronDown size={16} />
    </button>
    {open && <>
      <div className="ls-perf-export__mask" onClick={() => setOpen(false)} aria-hidden />
      <div className="ls-perf-export__menu ls-plan-dl" role="menu" aria-label="เลือกรูปแบบไฟล์">
        <div className="ls-perf-export__sheet-head"><strong>ดาวน์โหลดตาราง {fmtMonthName(month)}</strong><button type="button" aria-label="ปิด" onClick={() => setOpen(false)}><X size={18} /></button></div>
        {items.map((it) => <button key={it.k} type="button" role="menuitem" disabled={!!busy} onClick={() => void run(it.k)}>
          <span className="ls-perf-export__ico">{it.icon}</span>
          <span><strong>{it.t}</strong><small>{busy === it.k ? "กำลังสร้างไฟล์…" : it.d}</small></span>
        </button>)}
        <p className="ox-xs ox-muted ls-plan-dl__note">ตาราง {pf} ใช้ตามที่เห็นบนหน้าจอ (รวมฉบับร่าง) · สถานะยกเลิก/บันทึกผลมาจากรอบที่เผยแพร่แล้ว</p>
        {err && <p className="ls-perf-export__err" role="alert">{err}</p>}
      </div>
    </>}
  </div>;
}

