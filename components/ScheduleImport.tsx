"use client";
// อัปโหลดไฟล์ตารางไลฟ์จากแหล่งอื่น → ระบบแยกวันที่/เวลา/Platform/ร้าน/MC → ผู้ใช้ตรวจ → ลงฉบับร่างของแต่ละ Platform + เดือน
// อ่านไฟล์ในเครื่องของผู้ใช้เท่านั้น (ไม่ส่งไฟล์ออกไปไหน) · MC ยังไม่เห็นจนกว่าจะกดเผยแพร่
import { useEffect, useMemo, useRef, useState } from "react";
import { PLATFORMS, platformByCode, type PlatformCode } from "@/lib/types";
import { absInterval, dayIndex, fmtMonthName, nowBangkokMinutes, todayBangkok } from "@/lib/time";
import { assignHostColors, canonicalShopName, hostIdOf, shopIdOf, titleCase } from "@/lib/published";
import { isAppScope, type PlanSourceConfig } from "@/lib/plan-source";
import { parseKey, type PlanCells, type PlanRow } from "@/lib/app-schedule";
import { normName, readSchedule, type ReadEntry, type SheetKind, type SheetResult, type SourceSheet } from "@/lib/schedule-read";
import { applyScope, loadSheets, nameIndex, splitScopes, suggest, type ImportMode, type ImportScope } from "@/lib/schedule-import";
import { Button, Field, Modal, PlatformBadge } from "./ui";
import { Upload } from "./icons";

type Host = { id: string; name: string; color: string };
type Shop = { id: string; name: string };
export interface ScopeNow { cells: PlanCells; locked: ReadonlySet<string>; fixed: PlanRow[]; shops: Shop[]; hosts: Host[] }
export interface ImportSave { platform: PlatformCode; month: string; cells: PlanCells; now: ScopeNow; newShops: Shop[]; newHosts: Host[] }

const NEW = "__new__", SKIP = "__skip__";
const KIND: Record<SheetKind, string> = { TEAM: "แบบชีตของทีม", LIST: "แบบรายการ", GRID: "แบบตาราง", NONE: "ไม่พบตารางไลฟ์" };
const MAX_MB = 10;
const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}/${d.slice(0, 4)}`;
const hoursIn = (e: ReadEntry) => { const [a, b] = absInterval(e); return (b - a) / 60; };

export function ScheduleImport({ open, plan, shops, hosts, loadScope, onSave, onClose }: {
  open: { platform: PlatformCode; month: string }; plan: PlanSourceConfig;
  shops: readonly (Shop & { platform: PlatformCode })[]; hosts: readonly Host[];
  loadScope: (p: PlatformCode, m: string) => Promise<ScopeNow | null>; onSave: (list: ImportSave[]) => Promise<boolean>; onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; sheets: SourceSheet[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<"read" | "save" | null>(null);
  const [over, setOver] = useState(false);
  const [month, setMonth] = useState(open.month);
  const [tabs, setTabs] = useState<Set<number>>(new Set());
  const [defPf, setDefPf] = useState<PlatformCode>(open.platform);
  const [defShop, setDefShop] = useState<Partial<Record<PlatformCode, string>>>({});
  const [shopPick, setShopPick] = useState<Record<string, string>>({});
  const [hostPick, setHostPick] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<ImportMode>("replace");
  const [off, setOff] = useState<Set<string>>(new Set());
  const [now, setNow] = useState<Record<string, ScopeNow | "error">>({});

  const read = (sheets: SourceSheet[], name: string, m: string) => readSchedule(sheets, { month: m, fileName: name, shops, hosts: hosts.map((h) => h.name) });
  async function take(f: File) {
    setErr(null);
    const ext = f.name.toLowerCase().split(".").pop() ?? "";
    if (!["xlsx", "csv", "tsv", "txt"].includes(ext)) {
      setErr(ext === "xls" ? "ไฟล์ .xls (Excel รุ่นเก่า) ให้เปิดแล้วบันทึกเป็น .xlsx ก่อน" : ["png", "jpg", "jpeg", "heic", "webp", "pdf"].includes(ext) ? "ยังอ่านจากรูปภาพหรือ PDF ไม่ได้ — ใช้ไฟล์ Excel (.xlsx) หรือ CSV" : "รองรับเฉพาะไฟล์ .xlsx และ .csv");
      return;
    }
    if (f.size > MAX_MB * 1024 * 1024) { setErr(`ไฟล์ใหญ่เกิน ${MAX_MB} MB`); return; }
    setBusy("read");
    try {
      const sheets = await loadSheets(f.name, new Uint8Array(await f.arrayBuffer()));
      const r = read(sheets, f.name, open.month);
      if (!r.some((x) => x.entries.length)) {
        const why = r.flatMap((x) => x.issues)[0];
        setErr(`ไม่พบตารางไลฟ์ใน “${f.name}” — ต้องมีวันที่ เวลา และชื่อ MC${why ? ` · ${why.row ? `แถว ${why.row}: ` : ""}${why.message}` : ""}`);
        return;
      }
      // มีแท็บแบบชีตของทีม → ใช้เฉพาะแท็บนั้น (แท็บรายการ/สรุปในไฟล์เดียวกันเป็นข้อมูลซ้ำ)
      const team = r.some((x) => x.kind === "TEAM");
      setTabs(new Set(r.flatMap((x, i) => (x.entries.length && (!team || x.kind === "TEAM") ? [i] : []))));
      setMonth(open.month); setShopPick({}); setHostPick({}); setOff(new Set()); setNow({}); setDefShop({}); setDefPf(open.platform); setMode("replace");
      setFile({ name: f.name, sheets });
    } catch { setErr("อ่านไฟล์ไม่ได้ — ไฟล์เสีย ติดรหัสผ่าน หรือไม่ใช่ Excel/CSV"); }
    finally { setBusy(null); }
  }

  const results = useMemo<SheetResult[]>(() => (file ? read(file.sheets, file.name, month) : []), [file, month]); // eslint-disable-line react-hooks/exhaustive-deps
  const used = useMemo(() => results.filter((r, i) => tabs.has(i) && r.entries.length), [results, tabs]);
  const entries = useMemo(() => used.flatMap((r) => r.entries), [used]);

  /* จับคู่ Platform / ร้าน / MC */
  const byPf = useMemo(() => new Map(PLATFORMS.map((p) => { const list = shops.filter((s) => s.platform === p.code); return [p.code, { list, find: nameIndex(list, /^shp_[a-z]+_/) }]; })), [shops]);
  const findHost = useMemo(() => nameIndex(hosts, /^host_/), [hosts]);
  const guessPf = (e: ReadEntry): PlatformCode | null => {
    if (e.platform) return e.platform;
    const hit = e.shop ? PLATFORMS.filter((p) => byPf.get(p.code)!.find(e.shop!)) : [];
    return hit.length === 1 ? hit[0].code : null;
  };
  const pfOf = (e: ReadEntry) => guessPf(e) ?? defPf;
  const noPf = entries.filter((e) => !guessPf(e)).length;
  const { newShops, newHosts, noShop } = useMemo(() => {
    const s = new Map<string, { key: string; platform: PlatformCode; name: string; n: number }>(), h = new Map<string, { key: string; name: string; n: number }>(), ns = new Map<PlatformCode, number>();
    for (const e of entries) {
      const p = pfOf(e);
      if (!e.shop) ns.set(p, (ns.get(p) ?? 0) + 1);
      else if (!byPf.get(p)!.find(e.shop)) { const key = `${p}|${normName(e.shop)}`; const x = s.get(key); if (x) x.n++; else s.set(key, { key, platform: p, name: canonicalShopName(p, e.shop), n: 1 }); }
      if (!findHost(e.host)) { const key = normName(e.host); const x = h.get(key); if (x) x.n++; else h.set(key, { key, name: titleCase(e.host), n: 1 }); }
    }
    return { newShops: [...s.values()], newHosts: [...h.values()].sort((a, b) => b.n - a.n), noShop: ns };
  }, [entries, byPf, findHost, defPf]); // eslint-disable-line react-hooks/exhaustive-deps
  const shopDefault = (p: PlatformCode) => defShop[p] ?? (byPf.get(p)!.list.length === 1 ? byPf.get(p)!.list[0].id : "");
  const missing = newShops.filter((s) => !shopPick[s.key]).length + newHosts.filter((h) => !hostPick[h.key]).length + [...noShop.keys()].filter((p) => !shopDefault(p)).length;

  const split = useMemo(() => splitScopes(used, {
    platform: pfOf,
    shop: (p, e) => {
      if (!e.shop) { const v = shopDefault(p); return v && v !== SKIP ? v : null; }
      const id = byPf.get(p)!.find(e.shop);
      if (id) return id;
      const v = shopPick[`${p}|${normName(e.shop)}`];
      return !v || v === SKIP ? null : v === NEW ? shopIdOf(p, canonicalShopName(p, e.shop)) : v;
    },
    host: (n) => { const id = findHost(n); if (id) return id; const v = hostPick[normName(n)]; return !v || v === SKIP ? null : v === NEW ? hostIdOf(n) : v; },
  }), [used, byPf, findHost, defPf, defShop, shopPick, hostPick]); // eslint-disable-line react-hooks/exhaustive-deps

  /* เทียบกับตารางปัจจุบันของแต่ละ Platform + เดือน */
  const wanted = split.scopes.filter((s) => isAppScope(plan, s.platform, s.month)).map((s) => s.key).join(",");
  useEffect(() => {
    let alive = true;
    for (const key of wanted ? wanted.split(",") : []) {
      if (now[key]) continue;
      const [p, m] = key.split("|");
      void loadScope(p as PlatformCode, m).then((r) => { if (alive) setNow((x) => ({ ...x, [key]: r ?? "error" })); });
    }
    return () => { alive = false; };
  }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps
  const plans = useMemo(() => {
    const t = dayIndex(todayBangkok()) * 1440 + nowBangkokMinutes();
    return split.scopes.map((sc) => {
      const cur = now[sc.key], app = isAppScope(plan, sc.platform, sc.month);
      if (!app || !cur || cur === "error") return { sc, app, cur: cur === "error" ? "error" as const : null, res: null };
      // ชั่วโมงที่ผ่านไปแล้วเพิ่มไม่ได้ (กติกาเดิมตอนเผยแพร่) → ถือเป็นช่องล็อก
      const locked = new Set(cur.locked);
      for (const k of Object.keys(sc.cells)) { const { date, hour } = parseKey(k); if (dayIndex(date) * 1440 + hour * 60 <= t) locked.add(k); }
      return { sc, app, cur, res: applyScope(cur.cells, sc, locked, mode) };
    });
  }, [split, now, plan, mode]);
  const changes = (p: (typeof plans)[number]) => (p.res ? p.res.added + p.res.changed + p.res.cleared : 0);
  const ready = plans.filter((p) => p.res && changes(p) > 0 && !off.has(p.sc.key));
  const loading = plans.some((p) => p.app && !p.res && p.cur !== "error");

  async function submit() {
    const colors = assignHostColors([...hosts.map((h) => h.name), ...newHosts.map((h) => h.name)]);
    const addHosts = newHosts.filter((h) => hostPick[h.key] === NEW).map((h) => ({ id: hostIdOf(h.name), name: h.name, color: colors.get(h.name) ?? "#E1122D" }));
    const addShops = newShops.filter((s) => shopPick[s.key] === NEW);
    setBusy("save");
    const ok = await onSave(ready.map((p) => ({
      platform: p.sc.platform, month: p.sc.month, cells: p.res!.cells, now: p.cur as ScopeNow, newHosts: addHosts,
      newShops: addShops.filter((s) => s.platform === p.sc.platform).map((s) => ({ id: shopIdOf(s.platform, s.name), name: s.name })),
    })));
    setBusy(null);
    if (ok) onClose(); else setNow({});
  }
  const close = () => { if (busy !== "save") onClose(); };
  const picker = <input ref={input} type="file" hidden accept=".xlsx,.csv,.tsv,.txt" aria-label="เลือกไฟล์ตารางไลฟ์" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void take(f); }} />;

  if (!file) return (
    <Modal wide title="อัปโหลดไฟล์ตารางไลฟ์" onClose={close} foot={<Button onClick={close}>ยกเลิก</Button>}>
      <div className="ox-stack">
        {picker}
        <button type="button" className={`ls-imp-drop${over ? " is-over" : ""}`} disabled={!!busy} onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) void take(f); }}>
          <Upload size={28} />
          <strong>{busy === "read" ? "กำลังอ่านไฟล์…" : "เลือกไฟล์ หรือลากมาวางที่นี่"}</strong>
          <span className="ox-xs ox-muted">Excel (.xlsx) หรือ CSV · ไม่เกิน {MAX_MB} MB</span>
        </button>
        {err && <div className="ox-alert ox-alert--danger" role="alert">{err}</div>}
        <div className="ox-xs ox-muted ls-imp-help">
          <strong>ไฟล์ต้องมีวันที่ เวลา และชื่อ MC</strong> จัดหน้าแบบไหนก็ได้ เช่น
          <ul>
            <li>รายการ: 1 แถว = 1 ไลฟ์ (วันที่ · เวลา · Platform · ร้าน · MC)</li>
            <li>ตาราง: วันที่ เวลา หรือร้าน อยู่ด้านบนหรือด้านข้างก็ได้ · ปฏิทินรายเดือน · ตารางกะรายคน</li>
          </ul>
          ระบบแยกลงตาราง Shopee / TikTok และเดือนให้เอง คุณตรวจก่อนได้ และลงเป็นฉบับร่าง MC ยังไม่เห็น
        </div>
      </div>
    </Modal>
  );

  const issues = used.flatMap((r) => r.issues.map((i) => ({ ...i, tab: r.name })));
  const cancelled = used.reduce((n, r) => n + r.cancelled, 0);
  const assumed = used.some((r) => r.assumedMonth);
  const setAllNew = () => setHostPick((x) => ({ ...Object.fromEntries(newHosts.map((h) => [h.key, NEW])), ...Object.fromEntries(Object.entries(x).filter(([, v]) => v)) }));
  return (
    <Modal wide title="ตรวจก่อนลงตาราง" onClose={close}
      foot={<>
        <Button disabled={!!busy} onClick={() => { setFile(null); setErr(null); }}>เลือกไฟล์อื่น</Button>
        <Button variant="primary" disabled={!!busy || missing > 0 || loading || !ready.length} onClick={() => void submit()}>
          {busy === "save" ? "กำลังบันทึก…" : missing ? `เลือกให้ครบอีก ${missing} รายการ` : loading ? "กำลังเทียบตาราง…" : ready.length ? `ลงฉบับร่าง ${ready.length} ตาราง` : "ไม่มีอะไรต้องเปลี่ยน"}
        </Button>
      </>}>
      <div className="ox-stack ls-imp">
        <p><strong>{file.name}</strong> · อ่านได้ <b className="ox-num">{entries.length}</b> ช่วงไลฟ์ <b className="ox-num">{entries.reduce((n, e) => n + hoursIn(e), 0)}</b> ชม.</p>

        {results.length > 1 && <fieldset className="ls-imp-set"><legend>แท็บในไฟล์</legend>
          <div className="ls-imp-tabs">{results.map((r, i) => <label key={i} className="ox-check"><input type="checkbox" disabled={!r.entries.length} checked={tabs.has(i) && r.entries.length > 0}
            onChange={(e) => setTabs((t) => { const x = new Set(t); if (e.target.checked) x.add(i); else x.delete(i); return x; })} />{r.name} <span className="ox-xs ox-muted">{KIND[r.kind]}{r.entries.length ? ` · ${r.entries.length} ช่วง` : ""}</span></label>)}</div>
        </fieldset>}

        {used.some((r) => r.assumedEnd) && <div className="ox-alert ox-alert--warning">ไฟล์มีแต่เวลาเริ่ม — ระบบถือว่าแต่ละช่วงจบเมื่อเริ่มช่วงถัดไป ดูเวลาใน “ดูรายการที่อ่านได้” ก่อนลงตาราง</div>}

        {(assumed || noPf > 0 || noShop.size > 0) && <fieldset className="ls-imp-set"><legend>ไฟล์ไม่ได้บอก — เลือกให้ถูกก่อน</legend>
          <div className="ls-imp-fields">
            {assumed && <Field label="เดือนของตาราง" htmlFor="imp-month"><input id="imp-month" type="month" className="ox-control" value={month} onChange={(e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) setMonth(e.target.value); }} /></Field>}
            {noPf > 0 && <Field label={`Platform (${noPf} ช่วง)`} htmlFor="imp-pf"><select id="imp-pf" className="ox-control" value={defPf} onChange={(e) => setDefPf(e.target.value as PlatformCode)}>{PLATFORMS.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select></Field>}
            {[...noShop].map(([p, n]) => <Field key={p} label={`ร้านใน ${platformByCode(p).name} (${n} ช่วง)`} htmlFor={`imp-shop-${p}`}>
              <select id={`imp-shop-${p}`} className="ox-control" value={shopDefault(p)} onChange={(e) => setDefShop((x) => ({ ...x, [p]: e.target.value }))}>
                <option value="">— เลือกร้าน —</option>{byPf.get(p)!.list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}<option value={SKIP}>ไม่นำเข้า</option>
              </select></Field>)}
          </div>
        </fieldset>}

        {(newShops.length > 0 || newHosts.length > 0) && <fieldset className="ls-imp-set"><legend>ชื่อที่ยังไม่มีในระบบ</legend>
          <div className="ls-imp-names">
            {newShops.map((s) => <NameRow key={s.key} id={`s-${s.key}`} name={s.name} n={s.n} what={`ร้าน ${platformByCode(s.platform).name}`} list={byPf.get(s.platform)!.list} value={shopPick[s.key] ?? ""} canAdd={!shopIdOf(s.platform, s.name).endsWith("_")} addLabel="เพิ่มเป็นร้านใหม่" onPick={(v) => setShopPick((x) => ({ ...x, [s.key]: v }))} />)}
            {newHosts.map((h) => <NameRow key={h.key} id={`h-${h.key}`} name={h.name} n={h.n} what="MC" list={hosts} value={hostPick[h.key] ?? ""} canAdd={hostIdOf(h.name) !== "host_"} addLabel="เพิ่มเป็น MC ใหม่" onPick={(v) => setHostPick((x) => ({ ...x, [h.key]: v }))} />)}
          </div>
          {newHosts.filter((h) => !hostPick[h.key]).length > 1 && <div><Button size="sm" onClick={setAllNew}>เพิ่มชื่อ MC ที่เหลือเป็น MC ใหม่ทั้งหมด</Button></div>}
        </fieldset>}

        <fieldset className="ls-imp-set"><legend>จะลงตารางไหนบ้าง</legend>
          <div className="ls-imp-modes" role="radiogroup" aria-label="วิธีลงตาราง">
            <label className="ox-check"><input type="radio" name="imp-mode" checked={mode === "replace"} onChange={() => setMode("replace")} />ให้ตรงกับไฟล์ <span className="ox-xs ox-muted">แทนที่เฉพาะร้านและช่วงวันที่ในไฟล์</span></label>
            <label className="ox-check"><input type="radio" name="imp-mode" checked={mode === "fill"} onChange={() => setMode("fill")} />เติมเฉพาะช่องว่าง <span className="ox-xs ox-muted">ไม่แตะชื่อที่มีอยู่</span></label>
          </div>
          {!plans.length ? <p className="ox-xs ox-muted">ยังไม่มีรายการที่ลงได้ — เลือกชื่อด้านบนให้ครบก่อน</p> : <ul className="ls-imp-scopes">{plans.map((p) => <ScopeRow key={p.sc.key} sc={p.sc} app={p.app} state={p.cur === "error" ? "error" : p.res ? "ok" : "loading"} res={p.res} n={changes(p)}
            shopName={(id) => shops.find((s) => s.id === id)?.name ?? newShops.find((s) => shopIdOf(s.platform, s.name) === id)?.name ?? id}
            checked={!off.has(p.sc.key)} onCheck={(v) => setOff((x) => { const y = new Set(x); if (v) y.delete(p.sc.key); else y.add(p.sc.key); return y; })} />)}</ul>}
        </fieldset>

        {(issues.length > 0 || split.conflicts.length > 0 || cancelled > 0) && <details className="ls-imp-issues" open={issues.length + split.conflicts.length <= 5}>
          <summary>ที่ไม่ได้นำเข้า / ควรตรวจ ({issues.length + split.conflicts.length + (cancelled ? 1 : 0)})</summary>
          <ul>
            {issues.slice(0, 100).map((i, k) => <li key={k}>{results.length > 1 ? `${i.tab} · ` : ""}{i.row ? `แถว ${i.row}: ` : ""}{i.message}</li>)}
            {split.conflicts.slice(0, 50).map((c, k) => { const x = parseKey(c.key), nm = (id: string) => hosts.find((h) => h.id === id)?.name ?? titleCase(id.replace(/^host_/, "")); return <li key={`c${k}`}>{dm(x.date)} {String(x.hour).padStart(2, "0")}:00 {platformByCode(c.platform).name} มี 2 คนในช่องเดียว: ใช้ {nm(c.hosts[0])} ไม่ใช้ {nm(c.hosts[1])}</li>; })}
            {cancelled > 0 && <li>แถวที่ไฟล์ระบุว่ายกเลิก {cancelled} แถว</li>}
          </ul>
        </details>}

        <details><summary>ดูรายการที่อ่านได้</summary>
          <div className="ox-table-wrap ls-imp-list"><table className="ox-table ox-table--data ls-nowrap">
            <thead><tr><th>วันที่</th><th>เวลา</th><th>Platform</th><th>ร้าน</th><th>MC ในไฟล์</th></tr></thead>
            <tbody>{entries.slice(0, 200).map((e, i) => <tr key={i}><td className="ox-num">{dm(e.date)}</td><td className="ox-num">{e.startTime}–{e.endTime}</td><td>{platformByCode(pfOf(e)).name}</td><td>{e.shop ?? "—"}</td><td>{e.host}</td></tr>)}</tbody>
          </table></div>
          {entries.length > 200 && <p className="ox-xs ox-muted">แสดง 200 จาก {entries.length} ช่วง</p>}
        </details>
      </div>
    </Modal>
  );
}

function NameRow({ id, name, n, what, list, value, canAdd, addLabel, onPick }: { id: string; name: string; n: number; what: string; list: readonly Shop[]; value: string; canAdd: boolean; addLabel: string; onPick: (v: string) => void }) {
  const near = value ? null : list.find((x) => x.id === suggest(name, list));
  return (
    <div className={`ls-imp-name${value ? "" : " is-open"}`}>
      <label htmlFor={id}><b>{name}</b> <span className="ox-xs ox-muted">{what} · {n} ช่วง</span></label>
      <div className="ls-imp-name__pick">
        {near && <Button size="sm" onClick={() => onPick(near.id)}>คือ {near.name}</Button>}
        <select id={id} className="ox-control" value={value} onChange={(e) => onPick(e.target.value)}>
          <option value="">— เลือก —</option>
          {canAdd && <option value={NEW}>{addLabel}</option>}
          <option value={SKIP}>ไม่นำเข้า</option>
          <optgroup label="เป็นคนเดียวกับ / ร้านเดียวกับ">{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>
        </select>
      </div>
    </div>
  );
}

function ScopeRow({ sc, app, state, res, n, shopName, checked, onCheck }: { sc: ImportScope; app: boolean; state: "ok" | "loading" | "error"; res: ReturnType<typeof applyScope> | null; n: number; shopName: (id: string) => string; checked: boolean; onCheck: (v: boolean) => void }) {
  const on = app && state === "ok" && n > 0;
  return (
    <li className={`ls-imp-scope${on && checked ? "" : " is-off"}`}>
      <label className="ox-check"><input type="checkbox" disabled={!on} checked={on && checked} onChange={(e) => onCheck(e.target.checked)} /><PlatformBadge platform={sc.platform} /><strong>{fmtMonthName(sc.month)}</strong></label>
      <span className="ox-xs ox-muted">{[...sc.cover.keys()].map(shopName).join(", ")} · <span className="ox-num">{Object.keys(sc.cells).length}</span> ชม.</span>
      <span className="ls-imp-scope__res ox-xs">
        {!app ? <>ลงไม่ได้ — เดือนนี้ใช้ตารางจาก Google Sheets (เปลี่ยนเป็น “ทำในแอป” ได้ที่หน้านำเข้าข้อมูล)</>
          : state === "error" ? "โหลดตารางปัจจุบันไม่สำเร็จ — ปิดแล้วลองใหม่"
          : !res ? "กำลังเทียบกับตารางปัจจุบัน…"
          : n === 0 && !res.skippedLocked && !res.kept ? "ตรงกับตารางปัจจุบันแล้ว"
          : <>เพิ่ม <b className="ox-num">{res.added}</b> ช่อง{res.changed > 0 && <> · เปลี่ยนชื่อ <b className="ox-num">{res.changed}</b></>}{res.cleared > 0 && <> · <span className="is-del">ล้าง <b className="ox-num">{res.cleared}</b></span></>}{res.kept > 0 && <> · คงชื่อเดิม {res.kept}</>}{res.skippedLocked > 0 && <> · ข้ามช่องล็อก/ผ่านไปแล้ว {res.skippedLocked}</>}</>}
      </span>
    </li>
  );
}
