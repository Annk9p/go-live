"use client";
// หน้า "จัดตารางไลฟ์" ของแอดมิน (supabase/020) — หน้าตาเหมือนแท็บในชีต: บล็อกละร้าน · แถวชั่วโมง × คอลัมน์วันที่ · ช่องละ MC
// เลือก MC (แปรง) แล้วคลิก/ลากบนช่องเพื่อใส่ · ยางลบ = ล้างช่อง · ไม่เลือกแปรงแล้วคลิกช่องที่มีชื่อ = หยิบ MC คนนั้นมาเป็นแปรง
// ฉบับร่าง → เผยแพร่ (MC เห็นเมื่อเผยแพร่) · รอบที่มีการยกเลิก/ส่งต่อ/จอง/บันทึกผล หรือเริ่มไปแล้ว = ล็อก
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStore } from "@/lib/store";
import { backend, errorText, type ApiError, type PlanDraft } from "@/lib/backend";
import { PLATFORMS, platformByCode, type PlatformCode, type Schedule } from "@/lib/types";
import { addDays, addMonths, dayIndex, fmtMonthName, fmtTs, nowBangkokMinutes, todayBangkok } from "@/lib/time";
import {
  HOURS, cellKey, cellsToRows, checkPublish, clearCells, copyDays, copyFromMonth, fmtRow, hostTotals, hourLabel, isAppMonth, lockReason,
  LOCK_LABEL, minutesLabel, monthDates, parseKey, planClashes, planDiff, planRowOf, rowsToCells, type LockReason, type PlanCells, type PlanRow,
} from "@/lib/app-schedule";
import { assignHostColors, hostIdOf, shopIdOf } from "@/lib/published";
import { buildMonthWorkbook, fileBase, listRows, LIST_HEADER, matrixRows, tint, toCsv } from "@/lib/schedule-export";
import { exportFontCss } from "./MyPerformance";
import { Button, Field, Modal, PageHead, Segment, useToast } from "./ui";
import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight, Download, Edit, File, Plus, Sheet, Table, Trash, Undo, X } from "./icons";

const ERASE = "__erase__";
type Host = { id: string; name: string; color: string };
type ShopItem = { id: string; name: string; extra?: boolean };
const WD_TH = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
const wdOf = (date: string) => (dayIndex(date) + 4) % 7;
const nowAbsOf = () => dayIndex(todayBangkok()) * 1440 + nowBangkokMinutes();

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function SchedulePlanner() {
  const { db, hosts: storeHosts, refreshAll } = useStore();
  const toast = useToast();
  const thisMonth = todayBangkok().slice(0, 7);
  const [appFrom, setAppFrom] = useState<string | null>(null);
  const [ready, setReady] = useState<"loading" | "ok" | "not_ready" | "error">("loading");
  const [month, setMonth] = useState<string | null>(null);
  const [platform, setPlatform] = useState<PlatformCode>("SHOPEE");
  const [draft, setDraft] = useState<PlanDraft | null>(null);
  const [cells, setCells] = useState<PlanCells>({});
  const [base, setBase] = useState<PlanCells>({}); // ฉบับที่โหลดมา (ร่าง หรือที่เผยแพร่) ใช้บอกว่ามีการแก้ที่ยังไม่บันทึก
  const [extraHosts, setExtraHosts] = useState<Host[]>([]);
  const [extraShops, setExtraShops] = useState<ShopItem[]>([]);
  const [brush, setBrush] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [modal, setModal] = useState<null | "publish" | "week" | "host" | "shop" | "from">(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [hostQuery, setHostQuery] = useState("");
  const [loadKey, setLoadKey] = useState(0);

  // เดือนแรกที่ทำในแอป → เลือกเดือนเริ่มต้น
  useEffect(() => {
    let alive = true;
    void backend.planGet().then((r) => {
      if (!alive) return;
      if (r.ok) { setAppFrom(r.appFrom); setReady("ok"); setMonth((m) => m ?? (r.appFrom > thisMonth ? r.appFrom : addMonths(thisMonth, 1))); }
      else { setReady(r.error === "NOT_READY" ? "not_ready" : "error"); setMonth((m) => m ?? addMonths(thisMonth, 1)); }
    });
    return () => { alive = false; };
  }, [thisMonth]);

  const editable = ready === "ok" && !!month && isAppMonth(month, appFrom);
  const nowAbs = useMemo(() => nowAbsOf(), [cells, month, platform]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // โหลดฉบับร่างเมื่อเปลี่ยนเดือน / Platform
  useEffect(() => {
    if (!month) return;
    let alive = true;
    setBrush(null);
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
    if (ready === "ok" && isAppMonth(month, appFrom)) void backend.planGet(platform, month).then((r) => apply(r.ok ? r.draft : null));
    else apply(null);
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
    for (const h of extraHosts) if (!m.has(h.id)) m.set(h.id, h);
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [storeHosts, extraHosts]);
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

  // ตาราง → รอบ · MC ชน · สรุป
  const rows = useMemo(() => (month ? cellsToRows(platform, month, cells, shopNames, hostNames, fixedRows) : []), [platform, month, cells, shopNames, hostNames, fixedRows]);
  const others = useMemo(() => db.schedules.filter((s) => !(s.platform === platform && s.date.startsWith(month ?? "-"))), [db.schedules, platform, month]);
  const clashes = useMemo(() => planClashes(rows, others), [rows, others]);
  const clashCells = useMemo(() => new Set(Object.keys(rowsToCells(rows.filter((r) => clashes.has(r.id))))), [rows, clashes]);
  const totals = useMemo(() => hostTotals(rows), [rows]);
  const minutesOf = useMemo(() => new Map(totals.map((t) => [t.hostId, t.minutes])), [totals]);
  const diff = useMemo(() => planDiff(published, rows), [published, rows]);
  const othersById = useMemo(() => new Map(db.schedules.map((s) => [s.id, s])), [db.schedules]);

  // ระบาย
  const painting = useRef(false);
  const last = useRef<string | null>(null);
  useEffect(() => {
    const up = () => { painting.current = false; last.current = null; };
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
  const onCellDown = useCallback((k: string, host: string | undefined) => {
    if (!editable) return;
    if (!brush) { if (host) setBrush(host); else toast("warning", "เลือก MC ด้านบนก่อน แล้วคลิกหรือลากบนช่อง"); return; }
    painting.current = true; last.current = k; paint([k]);
  }, [editable, brush, paint, toast]);
  // ลากเร็วจนข้ามช่อง → เติมช่องระหว่างทาง (แถวเดียวกัน หรือคอลัมน์เดียวกัน)
  const onCellTap = useCallback((k: string, host: string | undefined) => { onCellDown(k, host); painting.current = false; last.current = null; }, [onCellDown]);
  const onCellEnter = useCallback((k: string) => {
    if (!painting.current) return;
    const keys = [k];
    const a = last.current ? parseKey(last.current) : null, b = parseKey(k);
    if (a && a.shopId === b.shopId) {
      if (a.hour === b.hour) { const [x, y] = [dayIndex(a.date), dayIndex(b.date)].sort((p, q) => p - q); for (let d = x + 1; d < y; d++) keys.push(cellKey(b.shopId, addDays(a.date, d - dayIndex(a.date)), b.hour)); }
      else if (a.date === b.date) { const [x, y] = [a.hour, b.hour].sort((p, q) => p - q); for (let h = x + 1; h < y; h++) keys.push(cellKey(b.shopId, b.date, h)); }
    }
    last.current = k;
    paint(keys);
  }, [paint]);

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
    if (!confirm(draft ? "ทิ้งฉบับร่างนี้ แล้วกลับไปใช้ตารางที่เผยแพร่อยู่?" : "ยกเลิกการแก้ไขที่ยังไม่บันทึก?")) return;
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
    if (!pre.ok && pre.error === "HOST_CLASH") { setBusy(null); toast("danger", `${errorText(pre)} — แก้ช่องที่ขึ้นกรอบแดงก่อน`); return; }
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

  const goMonth = (m: string) => {
    if (dirty && !confirm("มีการแก้ไขที่ยังไม่บันทึก — เปลี่ยนเดือนโดยไม่บันทึก?")) return;
    setMonth(m);
  };
  const goPlatform = (p: PlatformCode) => {
    if (dirty && !confirm("มีการแก้ไขที่ยังไม่บันทึก — เปลี่ยน Platform โดยไม่บันทึก?")) return;
    setPlatform(p);
  };

  const prev = addMonths(month, -1);
  const copyPrev = () => {
    const src = db.schedules.filter((s) => s.platform === platform && s.date.startsWith(prev)).map(planRowOf);
    if (!src.length) { toast("danger", `ไม่มีตาราง ${platformByCode(platform).name} ของ${fmtMonthName(prev)}ให้คัดลอก`); return; }
    if (Object.keys(cells).some((k) => !lockedSet.has(k)) && !confirm(`แทนที่ตารางทั้งเดือนด้วยตารางของ${fmtMonthName(prev)} (ตามวันในสัปดาห์)? ช่องที่ล็อกไม่เปลี่ยน`)) return;
    setCells(copyFromMonth(src, prev, month, cells, lockedSet, shopIds));
    toast("success", `คัดลอกจาก${fmtMonthName(prev)}แล้ว — ตรวจแล้วกดบันทึกร่าง / เผยแพร่`);
  };
  const clearAll = (shopId?: string) => {
    if (!confirm(shopId ? `ล้างช่องทั้งหมดของร้าน ${shopNames.get(shopId)} ในเดือนนี้?` : "ล้างช่องทั้งหมดของเดือนนี้? (ช่องที่ล็อกไม่เปลี่ยน)")) return;
    setCells(clearCells(cells, lockedSet, shopId));
  };

  const appMonthNote = ready === "not_ready"
    ? <div className="ox-alert ox-alert--warning" role="status">ฐานข้อมูลยังไม่ได้ติดตั้งการจัดตารางในแอป — รันไฟล์ <code>supabase/020-app-schedule.sql</code> ใน Supabase ก่อน · ระหว่างนี้ดูและดาวน์โหลดตารางได้</div>
    : ready === "error" ? <div className="ox-alert ox-alert--danger" role="alert">โหลดการตั้งค่าไม่สำเร็จ ลองรีเฟรชหน้า</div>
    : !editable ? <div className="ox-alert ox-alert--info" role="status">{fmtMonthName(month)} ใช้ตารางจาก Google Sheets (ดูอย่างเดียว) · ทำตารางในแอปได้ตั้งแต่{appFrom ? fmtMonthName(appFrom) : "—"} · ดาวน์โหลดเป็นไฟล์ได้ตามปกติ</div>
    : null;

  const status = !editable ? null
    : dirty ? <span className="ls-plan-status is-dirty">มีการแก้ไขที่ยังไม่บันทึก</span>
    : draft ? <span className="ls-plan-status is-draft">ฉบับร่าง · บันทึก {fmtTs(draft.updatedAt)} · MC ยังไม่เห็น</span>
    : published.length ? <span className="ls-plan-status is-live"><Check size={14} />เผยแพร่แล้ว · MC เห็นตารางนี้</span>
    : <span className="ls-plan-status">ยังไม่มีตาราง</span>;

  const filteredHosts = hostList.filter((h) => !hostQuery.trim() || h.name.toLowerCase().includes(hostQuery.trim().toLowerCase()));
  const dates = monthDates(month);

  return (
    <div className="ls-plan">
      <PageHead icon={<Calendar />} title="จัดตารางไลฟ์" desc="ทำตารางไลฟ์รายเดือนแบบเดียวกับชีต · บันทึกร่างไว้ก่อน แล้วกดเผยแพร่ให้ MC เห็น">
        <PlannerDownload month={month} platform={platform} rows={rows} shops={shopList} hosts={hostsById} />
      </PageHead>

      <div className="ls-plan-bar">
        <div className="ls-plan-month">
          <Button variant="ghost" icon aria-label="เดือนก่อนหน้า" onClick={() => goMonth(addMonths(month, -1))}><ChevronLeft size={18} /></Button>
          <strong>{fmtMonthName(month)}</strong>
          <Button variant="ghost" icon aria-label="เดือนถัดไป" onClick={() => goMonth(addMonths(month, 1))}><ChevronRight size={18} /></Button>
        </div>
        <Segment label="Platform" value={platform} onChange={goPlatform} options={PLATFORMS.map((p) => ({ value: p.code, label: p.name }))} />
        {status}
        <span className="ls-plan-bar__spacer" />
        {ready === "ok" && <button type="button" className="ls-plan-from" onClick={() => setModal("from")}>ทำในแอปตั้งแต่ <strong>{appFrom ? fmtMonthName(appFrom) : "—"}</strong><Edit size={14} /></button>}
      </div>

      {appMonthNote}

      {editable && <div className="ls-plan-tools">
        <div className="ls-plan-palette" role="toolbar" aria-label="เลือก MC สำหรับใส่ในช่อง">
          <button type="button" className={`ls-plan-chip is-erase${brush === ERASE ? " is-active" : ""}`} aria-pressed={brush === ERASE} onClick={() => setBrush(brush === ERASE ? null : ERASE)}><X size={14} />ยางลบ</button>
          {hostList.length > 8 && <input className="ox-control ls-plan-search" placeholder="ค้นหา MC" value={hostQuery} onChange={(e) => setHostQuery(e.target.value)} aria-label="ค้นหา MC" />}
          {filteredHosts.map((h) => (
            <button key={h.id} type="button" className={`ls-plan-chip${brush === h.id ? " is-active" : ""}`} style={{ ["--c" as string]: h.color, ["--t" as string]: tint(h.color) }} aria-pressed={brush === h.id} onClick={() => setBrush(brush === h.id ? null : h.id)}>
              <span className="ls-plan-chip__dot" />{h.name}<small className="ox-num">{minutesOf.get(h.id) ? `${minutesLabel(minutesOf.get(h.id)!)} ชม.` : ""}</small>
            </button>
          ))}
          <button type="button" className="ls-plan-chip is-add" onClick={() => setModal("host")}><Plus size={14} />เพิ่ม MC</button>
        </div>
        <div className="ls-plan-actions">
          <Button size="sm" onClick={copyPrev}><Undo size={14} />คัดลอกจาก{fmtMonthName(prev)}</Button>
          <Button size="sm" onClick={() => setModal("week")}><Table size={14} />คัดลอกสัปดาห์</Button>
          <Button size="sm" onClick={() => setModal("shop")}><Plus size={14} />เพิ่มร้าน</Button>
          <Button size="sm" variant="ghost" onClick={() => clearAll()}><Trash size={14} />ล้างทั้งเดือน</Button>
          <span className="ls-plan-bar__spacer" />
          {(dirty || draft) && <Button size="sm" variant="ghost" onClick={() => void discard()}>{draft ? "ทิ้งฉบับร่าง" : "ยกเลิกการแก้ไข"}</Button>}
          <Button size="sm" disabled={!dirty || !!busy} onClick={() => void saveDraft()}>{busy === "draft" ? "กำลังบันทึก…" : "บันทึกร่าง"}</Button>
          <Button size="sm" variant="primary" disabled={!!busy || (!dirty && !draft && !diff.added.length && !diff.removed.length)} onClick={() => setModal("publish")}>เผยแพร่ให้ MC</Button>
        </div>
        <p className="ox-xs ox-muted ls-plan-hint">{brush ? (brush === ERASE ? "ยางลบ: คลิกหรือลากบนช่องเพื่อล้าง" : `กำลังใส่ ${hostsById.get(brush)?.name ?? ""}: คลิกหรือลากบนช่อง · กดชื่อเดิมอีกครั้งเพื่อเลิกเลือก`) : "เลือก MC ด้านบน แล้วคลิกหรือลากบนช่อง · คลิกช่องที่มีชื่อ = เลือก MC คนนั้น"}</p>
      </div>}

      {clashes.size > 0 && <div className="ox-alert ox-alert--danger" role="alert">
        <div><strong>MC เวลาชนกัน {clashes.size} รอบ</strong> — แก้ก่อนเผยแพร่ (ช่องกรอบแดง)
          <ul className="ls-plan-clash">{[...clashes.entries()].slice(0, 5).map(([id, other]) => { const r = rows.find((x) => x.id === id)!; const o = othersById.get(other[0]) ?? rows.find((x) => x.id === other[0]); return <li key={id}>{fmtRow(r)} ↔ {o ? `${o.platform !== platform ? platformByCode(o.platform).name + " · " : ""}${fmtRow(o)}` : other[0]}</li>; })}</ul>
        </div>
      </div>}

      <div className="ls-plan-summary">
        <span><strong className="ox-num">{rows.length}</strong> รอบ</span>
        <span><strong className="ox-num">{minutesLabel(totals.reduce((n, t) => n + t.minutes, 0))}</strong> ชม.</span>
        <span><strong className="ox-num">{totals.length}</strong> MC</span>
        {editable && (diff.added.length > 0 || diff.removed.length > 0) && <span className="ls-plan-diff">เทียบกับที่เผยแพร่: <b className="is-add">+{diff.added.length}</b> <b className="is-del">−{diff.removed.length}</b></span>}
        {locks.size > 0 && <span className="ox-muted">ล็อก {locks.size} รอบ</span>}
      </div>

      <div className="ls-plan-blocks">
        {shopList.map((shop) => (
          <ShopBlock key={shop.id} shop={shop} dates={dates} cells={cells} hosts={hostsById} lockedCells={lockedCells} clashCells={clashCells}
            editable={editable} collapsed={collapsed.has(shop.id)} onToggle={() => setCollapsed((c) => { const n = new Set(c); if (n.has(shop.id)) n.delete(shop.id); else n.add(shop.id); return n; })}
            onDown={onCellDown} onTap={onCellTap} onEnter={onCellEnter} onClear={() => clearAll(shop.id)} />
        ))}
        {!shopList.length && <div className="ox-empty"><div className="ox-empty__title">ยังไม่มีร้านของ {platformByCode(platform).name}</div>{editable && <Button onClick={() => setModal("shop")}><Plus size={14} />เพิ่มร้าน</Button>}</div>}
      </div>

      {totals.length > 0 && <div className="ox-card"><div className="ox-card__body">
        <div className="ox-section-title"><h2>ชั่วโมงไลฟ์ต่อ MC · {platformByCode(platform).name} {fmtMonthName(month)}</h2></div>
        <div className="ls-plan-totals">{totals.map((t) => <span key={t.hostId} className="ls-plan-total" style={{ ["--c" as string]: hostsById.get(t.hostId)?.color ?? "#999" }}><span className="ls-plan-chip__dot" />{t.hostName}<b className="ox-num">{minutesLabel(t.minutes)} ชม.</b><small className="ox-num">{t.rounds} รอบ</small></span>)}</div>
      </div></div>}

      {modal === "publish" && <PublishModal month={month} platform={platform} diff={diff} scope={scopeSchedules} busy={busy === "publish"} onClose={() => setModal(null)} onConfirm={() => void publish()} />}
      {modal === "week" && <WeekModal month={month} onClose={() => setModal(null)} onCopy={(from, tos) => { let c = cells; for (const to of tos) c = copyDays(c, month, from, to, lockedSet, shopIds); setCells(c); setModal(null); toast("success", "คัดลอกสัปดาห์แล้ว"); }} />}
      {modal === "host" && <NameModal title="เพิ่ม MC" label="ชื่อ MC (ชื่อเล่นที่ใช้ในตาราง)" onClose={() => setModal(null)} onSave={(name) => {
        const id = hostIdOf(name);
        if (hostsById.has(id)) { setBrush(id); setModal(null); toast("warning", `มี ${hostsById.get(id)!.name} อยู่แล้ว — เลือกให้แล้ว`); return; }
        const colors = assignHostColors([...hostList.map((h) => h.name), name]);
        setExtraHosts((x) => [...x, { id, name, color: colors.get(name) ?? "#e1122d" }]); setBrush(id); setModal(null);
      }} />}
      {modal === "shop" && <NameModal title={`เพิ่มร้าน (${platformByCode(platform).name})`} label="ชื่อร้าน" onClose={() => setModal(null)} onSave={(name) => {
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
    </div>
  );
}

// จอสัมผัส: ลากนิ้ว = เลื่อนตาราง จึงใส่ชื่อเมื่อแตะ (click) ทีละช่องเท่านั้น
let lastPointer = "mouse";

/* ---------------- บล็อกร้าน (แถวชั่วโมง × คอลัมน์วันที่) ---------------- */
const ShopBlock = memo(function ShopBlock({ shop, dates, cells, hosts, lockedCells, clashCells, editable, collapsed, onToggle, onDown, onTap, onEnter, onClear }: {
  shop: ShopItem; dates: string[]; cells: PlanCells; hosts: ReadonlyMap<string, Host>; lockedCells: ReadonlyMap<string, LockReason>; clashCells: ReadonlySet<string>;
  editable: boolean; collapsed: boolean; onToggle: () => void; onDown: (k: string, host: string | undefined) => void; onTap: (k: string, host: string | undefined) => void; onEnter: (k: string) => void; onClear: () => void;
}) {
  let hours = 0;
  for (const d of dates) for (const h of HOURS) if (cells[cellKey(shop.id, d, h)]) hours++;
  return (
    <section className="ls-plan-block" data-shop={shop.id}>
      <header className="ls-plan-block__head">
        <button type="button" className="ls-plan-block__toggle" aria-expanded={!collapsed} onClick={onToggle}>
          <ChevronDown size={16} className={collapsed ? "is-collapsed" : ""} /><strong>{shop.name.toUpperCase()}</strong>
        </button>
        <span className="ox-xs ox-muted ox-num">{hours} ชม.{shop.extra ? " · ร้านใหม่" : ""}</span>
        <span className="ls-plan-bar__spacer" />
        {editable && hours > 0 && <Button size="sm" variant="ghost" onClick={onClear}>ล้างร้านนี้</Button>}
      </header>
      {!collapsed && <div className="ls-plan-scroll">
        <table className="ls-plan-grid" data-export-grid>
          <thead>
            <tr><th className="ls-plan-grid__corner" rowSpan={2}>{shop.name.toUpperCase()}</th>{dates.map((d) => <th key={d} className={wdOf(d) % 6 === 0 ? "is-weekend" : ""}>{WD_TH[wdOf(d)]}</th>)}</tr>
            <tr>{dates.map((d) => <th key={d} className={`ox-num${wdOf(d) % 6 === 0 ? " is-weekend" : ""}`}>{d.slice(8, 10)}</th>)}</tr>
          </thead>
          <tbody>
            {HOURS.map((h) => (
              <tr key={h}>
                <th className="ls-plan-grid__time ox-num">{hourLabel(h)}</th>
                {dates.map((d) => {
                  const k = cellKey(shop.id, d, h);
                  const id = cells[k];
                  const host = id ? hosts.get(id) : undefined;
                  const lock = lockedCells.get(k);
                  const name = host?.name ?? id?.replace(/^host_/, "") ?? "";
                  return (
                    <td key={d} className={`ls-plan-cell${id ? " is-filled" : ""}${lock ? " is-locked" : ""}${clashCells.has(k) ? " is-clash" : ""}${editable && !lock ? " is-editable" : ""}`}
                      style={id ? { ["--c" as string]: host?.color ?? "#999", ["--t" as string]: tint(host?.color ?? "#999") } : undefined}
                      title={`${d} ${hourLabel(h)}${name ? ` · ${name}` : ""}${lock ? ` · ล็อก: ${LOCK_LABEL[lock]}` : ""}`}
                      onPointerDown={(e) => { lastPointer = e.pointerType; if (e.button === 0 && editable && e.pointerType !== "touch") { e.preventDefault(); onDown(k, id); } }}
                      onPointerEnter={() => onEnter(k)}
                      onClick={() => { if (editable && lastPointer === "touch") onTap(k, id); }}>
                      {name ? name.toUpperCase().slice(0, 8) : ""}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
    </section>
  );
});

/* ---------------- ยืนยันการเผยแพร่ ---------------- */
function PublishModal({ month, platform, diff, scope, busy, onClose, onConfirm }: { month: string; platform: PlatformCode; diff: ReturnType<typeof planDiff>; scope: Schedule[]; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  const confirmedRemoved = diff.removed.filter((r) => scope.find((s) => s.id === r.id)?.action?.confirmedAt);
  const affected = new Set([...diff.added, ...diff.removed].map((r) => r.hostName));
  return (
    <Modal title={`เผยแพร่ตาราง ${platformByCode(platform).name} ${fmtMonthName(month)}`} onClose={onClose}
      foot={<><Button onClick={onClose}>ยกเลิก</Button><Button variant="primary" disabled={busy} onClick={onConfirm}>{busy ? "กำลังเผยแพร่…" : "เผยแพร่ให้ MC"}</Button></>}>
      <div className="ox-stack">
        <p>ตารางนี้จะแทนที่ตาราง {platformByCode(platform).name} ทั้งเดือน และ MC จะเห็นทันที</p>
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
function WeekModal({ month, onClose, onCopy }: { month: string; onClose: () => void; onCopy: (from: string, to: string[]) => void }) {
  const n = monthDates(month).length;
  const weeks = [1, 8, 15, 22, 29].filter((d) => d <= n).map((d) => ({ start: `${month}-${String(d).padStart(2, "0")}`, label: `${d}–${Math.min(d + 6, n)}` }));
  const [from, setFrom] = useState(weeks[0].start);
  const [to, setTo] = useState<Set<string>>(new Set(weeks.slice(1).map((w) => w.start)));
  return (
    <Modal title="คัดลอกสัปดาห์" onClose={onClose} foot={<><Button onClick={onClose}>ยกเลิก</Button><Button variant="primary" disabled={!to.size} onClick={() => onCopy(from, [...to].filter((x) => x !== from))}>คัดลอก</Button></>}>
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
function PlannerDownload({ month, platform, rows, shops, hosts }: { month: string; platform: PlatformCode; rows: PlanRow[]; shops: ShopItem[]; hosts: ReadonlyMap<string, Host> }) {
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
        const bytes = buildMonthWorkbook(month, scopes, monthSchedules, new Map([...hosts].map(([id, h]) => [id, { name: h.name, color: h.color }])), nowAbs);
        save(new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${fileBase(month)}.xlsx`);
      } else if (kind === "matrix") {
        save(new Blob([toCsv(matrixRows(month, usedShops(platform, rows), rows, names))], { type: "text/csv;charset=utf-8" }), `${fileBase(month, platform)}_แบบชีต.csv`);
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

