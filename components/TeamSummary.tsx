"use client";
// สรุปผลงานทีม (แอดมิน) — ประสิทธิภาพการทำงานของ MC จากข้อมูลที่บันทึกในแอป · ไม่มียอดขาย/ค่าคอมทุกส่วน (รวมไฟล์ส่งออก)
// ตรรกะการนับอยู่ที่ lib/team-performance (มีเทสต์) — หน้านี้แสดงผลอย่างเดียว ไม่เปลี่ยนสถานะรอบเอง
import { useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useStore } from "@/lib/store";
import { addMonths, dayIndex, fmtD, fmtMonthName, fmtWd, nowBangkokMinutes, sumRounds, todayBangkok } from "@/lib/time";
import type { PlatformCode } from "@/lib/types";
import {
  OUTCOME_LABEL, cancelReason, pendingOf, countsCells, countsHead, mcCounts, pctOf, pendingReview, ranking, rowsOf, successRate, teamCounts, teamSlots, toCsv, weeklyCounts,
  type CountKey, type Counts, type SlotOutcome, type SlotRow,
} from "@/lib/team-performance";
import { BarChart as BarIco, Calendar, Check, ChevronLeft, ChevronRight, Layers, Search, User } from "./icons";
import { Avatar, EmptyState, PlatformMark, Segment } from "./ui";
import { EventModal } from "./ScheduleBoard";
import { ExportMenu } from "./MyPerformance";
import { DrillModal, drillProps, type Drill } from "./Drill";

type View = "team" | "mc";
type PF = "ALL" | PlatformCode;
const PF_LABEL: Record<PF, string> = { ALL: "ทั้งหมด", SHOPEE: "Shopee", TIKTOK: "TikTok" };
const C = { success: "#16A34A", cancelled: "#DC2626", partial: "#F97316", unrecorded: "#7C3AED", booked: "#E1122D", covered: "#2563EB", upcoming: "#CBD5E1", before: "#94A3B8" };
const OUT_COLOR: Record<SlotOutcome, string> = { SUCCESS: C.success, PARTIAL: C.partial, CANCELLED: C.cancelled, UNRECORDED: C.unrecorded, UPCOMING: "#64748B", BEFORE_START: C.before };
const fmtN = new Intl.NumberFormat("th-TH");
const pctTxt = (x: number | null) => (x == null ? "—" : `${x.toFixed(1)}%`);
const PENDING_LIMIT = 8, HISTORY_LIMIT = 30;

export function TeamSummary() {
  const { db, membersById, shopsById, myPlatforms } = useStore();
  const today = todayBangkok();
  const cur = today.slice(0, 7);
  const [view, setView] = useState<View>("team");
  const [platform, setPlatform] = useState<PF>("ALL");
  const [month, setMonth] = useState(cur);
  const [shopId, setShopId] = useState<string>("ALL");
  const [query, setQuery] = useState("");
  const [mcId, setMcId] = useState<string>("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [drill, setDrill] = useState<Drill | null>(null);
  const reportRef = useRef<HTMLDivElement>(null);

  const nowAbs = dayIndex(today) * 1440 + nowBangkokMinutes();
  const nameOf = (id: string) => { const m = membersById.get(id); return m ? m.nickname || m.name : id; };
  const hosts = useMemo(() => db.members.filter((m) => m.isHost).sort((a, b) => (a.nickname || a.name).localeCompare(b.nickname || b.name, "th")), [db.members]);
  const shops = useMemo(() => db.shops.filter((s) => platform === "ALL" || s.platform === platform).sort((a, b) => a.name.localeCompare(b.name, "th")), [db.shops, platform]);
  const selMc = view === "mc" ? (mcId || hosts[0]?.id || "") : "";

  const rows = useMemo(() => teamSlots(db.schedules, { month, platform, shopId, query: view === "team" ? query : "", hostId: selMc || null }, nowAbs, nameOf),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [db.schedules, month, platform, shopId, query, view, selMc, membersById]);

  const choosePlatform = (p: PF) => { setPlatform(p); if (shopId !== "ALL" && shopsById.get(shopId)?.platform !== p && p !== "ALL") setShopId("ALL"); };
  const openMc = (id: string) => { setMcId(id); setView("mc"); setShowAll(false); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const monthLabel = fmtMonthName(month);
  const filterLabel = [monthLabel, PF_LABEL[platform], shopId !== "ALL" ? shopsById.get(shopId)?.name : null, view === "team" && query.trim() ? `ค้นหา “${query.trim()}”` : null].filter(Boolean).join(" · ");
  const fileBase = `สรุปผลงาน-${view === "mc" ? nameOf(selMc) : "ทีม"}-${month}${platform !== "ALL" ? `-${PF_LABEL[platform]}` : ""}${shopId !== "ALL" ? `-${shopsById.get(shopId)?.name ?? shopId}` : ""}`;
  const shopName = (r: SlotRow) => shopsById.get(r.s.shopId)?.name ?? r.s.shopName;

  function csv(): string {
    const meta = [["สรุปผลงานทีม", view === "mc" ? `รายบุคคล: ${nameOf(selMc)}` : "ภาพรวมทีม"], ["เงื่อนไข", filterLabel], ["ข้อมูล", "บันทึกผลของ MC ในแอป · ฐาน = รอบในตารางที่เผยแพร่ · ไม่มียอดขาย/ค่าคอม"], []];
    const slotLine = (r: SlotRow) => [r.s.date, `${r.s.startTime}-${r.s.endTime}`, PF_LABEL[r.s.platform], shopName(r), nameOf(r.owner), r.liveHost !== r.owner ? nameOf(r.liveHost) : "", OUTCOME_LABEL[r.outcome], cancelReason(r.s)];
    const slotHead = ["วันที่", "เวลา", "Platform", "ร้าน", "MC เจ้าของรอบ", "MC ที่ไลฟ์แทน/จองต่อ", "สถานะ", "เหตุผลที่ยกเลิก"];
    if (view === "mc") {
      const c = mcCounts(rows, selMc);
      return toCsv([...meta, countsHead, countsCells(c), [], slotHead, ...rows.map(slotLine)]);
    }
    const c = teamCounts(rows);
    return toCsv([
      ...meta, countsHead, countsCells(c), [],
      ["สัปดาห์", "รอบ", "สำเร็จ", "ยกเลิก", "ไม่ครบเวลา", "ยังไม่บันทึก"], ...weeklyCounts(rows, month).map((w) => [`${w.from} ถึง ${w.to}`, w.c.assigned, w.c.success, w.c.cancelled, w.c.partial, w.c.unrecorded]), [],
      ["Platform", ...countsHead], ...(["SHOPEE", "TIKTOK"] as const).map((p) => [PF_LABEL[p], ...countsCells(teamCounts(rows.filter((r) => r.s.platform === p)))]), [],
      ["อันดับ", "MC", ...countsHead], ...ranking(rows).map((x, i) => [i + 1, nameOf(x.hostId), ...countsCells(x.c)]), [],
      ["รายการยังไม่บันทึก (รอแอดมินตรวจสอบ)"], slotHead, ...pendingReview(rows).map(slotLine),
    ]);
  }

  return (
    <div className="ls-tp ls-perf">
      <div ref={reportRef} className="ls-tp__report">
        <header className="ls-tp__head">
          <span className="ls-tp__icon" aria-hidden><BarIco size={26} /></span>
          <div className="ls-tp__title">
            <h1>สรุปผลงานทีม <span>(Team Performance)</span></h1>
            <p>ภาพรวมประสิทธิภาพการทำงานของ MC จากข้อมูลที่บันทึกในแอป · {filterLabel}{view === "mc" && selMc ? ` · ${nameOf(selMc)}` : ""}</p>
          </div>
          <div className="ls-tp__tools" data-export-hide>
            <ExportMenu fileBase={fileBase} target={reportRef} csv={csv}
              expandAll={() => { const prev = showAll; flushSync(() => setShowAll(true)); return () => setShowAll(prev); }} />
          </div>
        </header>

        <div className="ls-tp__filters" data-export-hide>
          <div className="ls-tp__row">
            <Segment<View> label="มุมมอง" value={view} onChange={(v) => { setView(v); setShowAll(false); }} options={[{ value: "team", label: "ภาพรวมทีม" }, { value: "mc", label: "รายบุคคล" }]} />
            <MonthPicker value={month} max={cur} onChange={(m) => { setMonth(m); setShowAll(false); }} />
          </div>
          {myPlatforms.length > 1 && <div className="ls-perf-plat" role="radiogroup" aria-label="Platform">
            {(["ALL", ...myPlatforms] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={platform === k} className={`ls-perf-plat__btn is-${k.toLowerCase()}${platform === k ? " is-on" : ""}`} onClick={() => choosePlatform(k)}>
                {platform === k && <span className="ls-perf-plat__check" aria-hidden><Check size={14} /></span>}
                <span className="ls-perf-plat__ico" aria-hidden>{k === "ALL" ? <Layers size={26} /> : <PlatformMark platform={k} size={28} />}</span>
                <span className="ls-perf-plat__name">{PF_LABEL[k]}</span>
              </button>
            ))}
          </div>}
          <div className="ls-tp__row">
            <label className="ls-tp__field"><span>ร้าน</span>
              <select className="ox-control" value={shopId} onChange={(e) => setShopId(e.target.value)}>
                <option value="ALL">ทุกร้าน</option>
                {shops.map((s) => <option key={s.id} value={s.id}>{s.name}{platform === "ALL" ? ` (${PF_LABEL[s.platform]})` : ""}</option>)}
              </select>
            </label>
            {view === "team" ? (
              <label className="ls-tp__field is-search"><span>ค้นหา MC</span>
                <span className="ls-tp__search"><Search size={16} aria-hidden /><input className="ox-control" type="search" placeholder="ชื่อ MC" value={query} onChange={(e) => setQuery(e.target.value)} /></span>
              </label>
            ) : (
              <label className="ls-tp__field"><span>MC</span>
                <select className="ox-control" value={selMc} onChange={(e) => { setMcId(e.target.value); setShowAll(false); }}>
                  {hosts.map((m) => <option key={m.id} value={m.id}>{m.nickname || m.name}</option>)}
                </select>
              </label>
            )}
          </div>
        </div>

        {view === "team"
          ? <TeamView rows={rows} month={month} nameOf={nameOf} shopName={shopName} showAll={showAll} setShowAll={setShowAll} onOpen={setOpenId} onMc={openMc} filterLabel={filterLabel}
              onPick={(k) => setDrill(slotDrill(rows, k, null, nameOf, filterLabel))} />
          : selMc ? <McView rows={rows} hostId={selMc} nameOf={nameOf} shopName={shopName} showAll={showAll} setShowAll={setShowAll} onOpen={setOpenId} filterLabel={filterLabel}
              onPick={(k) => setDrill(slotDrill(rows, k, selMc, nameOf, `${nameOf(selMc)} · ${filterLabel}`))} />
          : <EmptyState title="ยังไม่มี MC ในระบบ" />}
        <p className="ls-tp__note">
          ฐาน “รอบที่ได้รับมอบหมาย” = รอบในตารางที่เผยแพร่ (ไม่รวมรอบที่ชีตยกเลิกเอง) · 1 Slot นับครั้งเดียว · % = จำนวน ÷ รอบที่ได้รับมอบหมาย ·
          ยังไม่บันทึก = จบเวลาแล้วแต่ MC ยังไม่บันทึกผล ค้างไว้จนกว่าจะบันทึก (ไม่เปลี่ยนสถานะเอง) · รอบที่จบก่อน MC เริ่มใช้แอปไม่นับเป็นยังไม่บันทึก · ไม่แสดงยอดขายและค่าคอมมิชชัน
        </p>
      </div>
      {drill && <DrillModal key={drill.title} drill={drill} hidden={!!openId} onClose={() => setDrill(null)} onOpen={setOpenId} />}
      {openId && <EventModal id={openId} onClose={() => setOpenId(null)} onOpen={setOpenId} />}
    </div>
  );
}

/* ---------- กดการ์ด → รายการรอบที่การ์ดนั้นนับ (lib/team-performance rowsOf · กติกาเดียวกับตัวเลข) ---------- */
const KPI_LABEL: Record<CountKey, string> = { assigned: "รอบที่ได้รับมอบหมาย", success: "ไลฟ์สำเร็จ", cancelled: "ยกเลิก", partial: "ไลฟ์ไม่ครบเวลา", unrecorded: "ยังไม่บันทึก", booked: "จองเพิ่ม", covered: "ไลฟ์แทน" };
function slotDrill(rows: SlotRow[], key: CountKey, hostId: string | null, nameOf: (id: string) => string, scope: string): Drill {
  const list = rowsOf(rows, key, hostId).slice().reverse();
  return {
    title: hostId && key === "covered" ? "รับไลฟ์แทน" : KPI_LABEL[key],
    note: <>{scope} · กดรายการเพื่อเปิดรายละเอียดรอบ</>,
    empty: "ไม่มีรอบในหมวดนี้",
    items: list.map((r) => {
      const movedAway = hostId != null && r.owner === hostId && r.liveHost !== hostId;
      const chip = movedAway ? { label: r.source === "BOOKED" ? "ยกเลิก · มีคนจองต่อ" : "ยกเลิก · ส่งต่อให้คนอื่น", color: C.cancelled } : { label: OUTCOME_LABEL[r.outcome], color: OUT_COLOR[r.outcome] };
      const reason = cancelReason(r.s);
      const from = r.owner !== r.liveHost ? `${r.source === "BOOKED" ? "จองต่อจาก" : "ไลฟ์แทน"} ${nameOf(r.owner)}` : "";
      const sub = [from, reason && (r.outcome === "CANCELLED" || movedAway) ? `เหตุผล: ${reason}` : ""].filter(Boolean).join(" · ");
      return { s: r.s, chip, sub: sub || undefined };
    }),
  };
}

/* ---------- เลือกเดือน: ‹ ธันวาคม 2026 › + เลือกเองได้ ---------- */
function MonthPicker({ value, max, onChange }: { value: string; max: string; onChange(m: string): void }) {
  return <div className="ls-tp-month">
    <button type="button" aria-label="เดือนก่อน" onClick={() => onChange(addMonths(value, -1))}><ChevronLeft size={18} /></button>
    <label className="ls-tp-month__label"><Calendar size={16} aria-hidden /><span>{fmtMonthName(value)}</span>
      <input type="month" aria-label="เลือกเดือน" value={value} max={max} onChange={(e) => e.target.value && onChange(e.target.value)} />
    </label>
    <button type="button" aria-label="เดือนถัดไป" disabled={value >= max} onClick={() => onChange(addMonths(value, 1))}><ChevronRight size={18} /></button>
  </div>;
}

/* ---------- การ์ดตัวเลข ---------- */
function Kpis({ c, mc, onPick }: { c: Counts; mc?: boolean; onPick(k: CountKey): void }) {
  const p = (n: number) => pctTxt(pctOf(n, c.assigned));
  const items: { k: CountKey; label: string; n: number; sub?: string; color: string }[] = [
    { k: "assigned", label: "รอบที่ได้รับมอบหมาย", n: c.assigned, sub: c.upcoming ? `ยังไม่ถึงเวลา ${fmtN.format(c.upcoming)}` : undefined, color: "#1D1D1F" },
    { k: "success", label: "ไลฟ์สำเร็จ", n: c.success, sub: p(c.success), color: C.success },
    { k: "cancelled", label: "ยกเลิก", n: c.cancelled, sub: p(c.cancelled), color: C.cancelled },
    { k: "partial", label: "ไลฟ์ไม่ครบเวลา", n: c.partial, sub: p(c.partial), color: C.partial },
    { k: "unrecorded", label: "ยังไม่บันทึก", n: pendingOf(c), sub: c.takenUnrecorded ? `ของตัวเอง ${fmtN.format(c.unrecorded)} · รอบที่รับมา ${fmtN.format(c.takenUnrecorded)}` : `${p(c.unrecorded)} · รอตรวจสอบ`, color: C.unrecorded },
    { k: "booked", label: "จองเพิ่ม", n: c.booked, sub: mc ? "Slot ว่างที่จองต่อ" : "Slot ว่างที่มีคนจองต่อ", color: C.booked },
    { k: "covered", label: mc ? "รับไลฟ์แทน" : "ไลฟ์แทน", n: c.covered, sub: "รับช่วงต่อจาก MC อื่น", color: C.covered },
  ];
  return <div className="ls-tp-kpis">
    {items.map((x) => (
      <div key={x.k} className={`ls-tp-kpi is-${x.k}`} style={{ "--c": x.color } as React.CSSProperties} {...drillProps(() => onPick(x.k), x.label)}>
        <span className="ls-tp-kpi__label">{x.label}</span>
        <strong className="ls-tp-kpi__value ox-num">{fmtN.format(x.n)}</strong>
        {x.sub && <span className="ls-tp-kpi__sub ox-num">{x.sub}</span>}
      </div>
    ))}
    <div className="ls-tp-kpi is-rate" style={{ "--c": C.success } as React.CSSProperties} {...drillProps(() => onPick("success"), "อัตราสำเร็จ")}>
      <span className="ls-tp-kpi__label">อัตราสำเร็จ</span>
      <strong className="ls-tp-kpi__value ox-num">{pctTxt(successRate(c))}</strong>
      <span className="ls-tp-kpi__bar" aria-hidden><i style={{ width: `${successRate(c) ?? 0}%` }} /></span>
    </div>
  </div>;
}

function Card({ title, sub, children, className = "", aside }: { title: string; sub?: ReactNode; children: ReactNode; className?: string; aside?: ReactNode }) {
  return <section className={`ls-tp-card ${className}`}>
    <div className="ls-tp-card__head"><div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>{aside}</div>
    {children}
  </section>;
}

/* ---------- ภาพรวมทีม ---------- */
function TeamView({ rows, month, nameOf, shopName, showAll, setShowAll, onOpen, onMc, filterLabel, onPick }: { rows: SlotRow[]; month: string; nameOf(id: string): string; shopName(r: SlotRow): string; showAll: boolean; setShowAll(v: boolean): void; onOpen(id: string): void; onMc(id: string): void; filterLabel: string; onPick(k: CountKey): void }) {
  const { membersById } = useStore();
  const c = useMemo(() => teamCounts(rows), [rows]);
  const weeks = useMemo(() => weeklyCounts(rows, month).map((w, i) => ({
    label: `สัปดาห์ ${i + 1}`, range: w.from === w.to ? fmtD(w.from) : `${fmtD(w.from)} – ${fmtD(w.to)}`,
    success: w.c.success, cancelled: w.c.cancelled, partial: w.c.partial, unrecorded: w.c.unrecorded, assigned: w.c.assigned,
  })), [rows, month]);
  const byPf = useMemo(() => (["SHOPEE", "TIKTOK"] as const).map((p) => ({ p, c: teamCounts(rows.filter((r) => r.s.platform === p)) })), [rows]);
  const pending = useMemo(() => pendingReview(rows), [rows]);
  const rank = useMemo(() => ranking(rows), [rows]);
  const shownPending = showAll ? pending : pending.slice(0, PENDING_LIMIT);

  if (!rows.length) return <EmptyState title={`ไม่มีรอบไลฟ์ใน ${filterLabel}`}>ลองเปลี่ยนเดือน Platform หรือร้าน</EmptyState>;
  return <>
    <Kpis c={c} onPick={onPick} />
    <div className="ls-tp-grid">
      <div className="ls-tp-main">
        <Card title="แนวโน้มผลงานรายสัปดาห์" sub={`${fmtMonthName(month)} · จำนวนรอบตามสถานะ`} className="is-trend"
          aside={<Legend items={[["ไลฟ์สำเร็จ", C.success], ["ยกเลิก", C.cancelled], ["ไม่ครบเวลา", C.partial], ["ยังไม่บันทึก", C.unrecorded]]} />}>
          <div className="ls-tp-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={weeks} margin={{ top: 8, right: 8, left: -16, bottom: 0 }} barCategoryGap="28%">
                <CartesianGrid vertical={false} stroke="#EEF0F3" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "#86868B", fontSize: 12 }} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: "#86868B", fontSize: 12 }} />
                <Tooltip cursor={{ fill: "rgba(225,18,45,.06)" }} content={<WeekTip />} />
                <Bar dataKey="success" name="ไลฟ์สำเร็จ" stackId="a" fill={C.success} isAnimationActive={false} />
                <Bar dataKey="cancelled" name="ยกเลิก" stackId="a" fill={C.cancelled} isAnimationActive={false} />
                <Bar dataKey="partial" name="ไม่ครบเวลา" stackId="a" fill={C.partial} isAnimationActive={false} />
                <Bar dataKey="unrecorded" name="ยังไม่บันทึก" stackId="a" fill={C.unrecorded} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card title="ผลงานตาม Platform" sub="จำนวนรอบ · ไม่ใช้ยอดขายหรือค่าคอม" className="is-pf">
          <div className="ls-tp-pf">
            <div className="ls-tp-donut">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={byPf.filter((x) => x.c.assigned).map((x) => ({ name: PF_LABEL[x.p], value: x.c.assigned, p: x.p }))} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="92%" paddingAngle={2} stroke="none" isAnimationActive={false}>
                    {byPf.filter((x) => x.c.assigned).map((x) => <Cell key={x.p} fill={x.p === "SHOPEE" ? "#EE4D2D" : "#111111"} />)}
                  </Pie>
                  <Tooltip formatter={(v, n) => [`${fmtN.format(Number(v))} รอบ (${pctTxt(pctOf(Number(v), c.assigned))})`, n]} />
                </PieChart>
              </ResponsiveContainer>
              <div className="ls-tp-donut__mid"><strong className="ox-num">{fmtN.format(c.assigned)}</strong><span>รอบ</span></div>
            </div>
            <table className="ls-tp-pftable">
              <thead><tr><th>Platform</th><th className="is-num">รอบ</th><th className="is-num">สำเร็จ</th><th className="is-num">ยกเลิก</th><th className="is-num">ไม่ครบ</th><th className="is-num">ยังไม่บันทึก</th></tr></thead>
              <tbody>{byPf.map(({ p, c: x }) => <tr key={p}>
                <th><span className="ls-tp-pfname"><PlatformMark platform={p} size={18} />{PF_LABEL[p]}</span></th>
                <td className="is-num"><strong>{fmtN.format(x.assigned)}</strong></td>
                <td className="is-num" style={{ color: C.success }}>{fmtN.format(x.success)}<small>{pctTxt(pctOf(x.success, x.assigned))}</small></td>
                <td className="is-num" style={{ color: C.cancelled }}>{fmtN.format(x.cancelled)}</td>
                <td className="is-num" style={{ color: C.partial }}>{fmtN.format(x.partial)}</td>
                <td className="is-num" style={{ color: C.unrecorded }}>{fmtN.format(x.unrecorded)}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </Card>
      </div>

      <Card title="รอตรวจสอบ — ยังไม่บันทึก" sub="จบเวลาแล้วแต่ MC ยังไม่บันทึกผล · กดเพื่อเปิดรายละเอียด" className="is-pending"
        aside={<span className="ls-tp-count" style={{ "--c": C.unrecorded } as React.CSSProperties}>{fmtN.format(sumRounds(pending.map((r) => r.s)))} รอบ</span>}>
        {pending.length === 0 ? <p className="ls-tp-empty">บันทึกผลครบทุกรอบแล้ว</p> : <>
          <ul className="ls-tp-pending">
            {shownPending.map((r) => { const m = membersById.get(r.liveHost); return (
              <li key={r.s.id}><button type="button" onClick={() => onOpen(r.s.id)}>
                <span className="ls-tp-pending__when"><strong>{fmtD(r.s.date)}</strong><span className="ox-num">{r.s.startTime}–{r.s.endTime}</span></span>
                <span className="ls-tp-pending__who">
                  <span className="ls-tp-pending__mc">{m && <Avatar member={m} />}<span className="ls-truncate">{nameOf(r.liveHost)}</span></span>
                  <span className="ls-tp-pending__shop"><PlatformMark platform={r.s.platform} size={14} /><span className="ls-truncate">{shopName(r)}</span></span>
                  {r.owner !== r.liveHost && <span className="ls-tp-pending__from">{r.source === "BOOKED" ? "จองต่อจาก" : "ไลฟ์แทน"} {nameOf(r.owner)}</span>}
                </span>
                <span className="ls-tp-chip" style={{ "--c": C.unrecorded } as React.CSSProperties}>ยังไม่บันทึก</span>
              </button></li>
            ); })}
          </ul>
          {pending.length > PENDING_LIMIT && <button type="button" className="ls-tp-more" data-export-hide onClick={() => setShowAll(!showAll)}>{showAll ? "แสดงน้อยลง" : `ดูทั้งหมด ${fmtN.format(pending.length)} รายการ`}</button>}
        </>}
      </Card>
    </div>

    <Card title="อันดับผลงาน MC" sub="เรียงตามอัตราสำเร็จ → จำนวนรอบ · กดชื่อเพื่อดูรายบุคคล" className="is-rank">
      <div className="ox-table-wrap ls-tp-rankwrap">
        <table className="ox-table ls-tp-rank">
          <thead><tr>
            <th className="is-num">#</th><th>MC</th><th className="is-num">ได้รับมอบหมาย</th><th className="is-num">สำเร็จ</th><th className="is-num">ยกเลิก</th>
            <th className="is-num">ไม่ครบเวลา</th><th className="is-num">ยังไม่บันทึก</th><th className="is-num">จองเพิ่ม</th><th className="is-num">ไลฟ์แทน</th><th>อัตราสำเร็จ</th>
          </tr></thead>
          <tbody>{rank.map((x, i) => { const m = membersById.get(x.hostId); return (
            <tr key={x.hostId}>
              <td className="is-num">{i < 3 && x.rate != null ? <span className={`ls-tp-medal is-${i + 1}`}>{i + 1}</span> : <span className="ox-muted">{i + 1}</span>}</td>
              <td><button type="button" className="ls-tp-mc" onClick={() => onMc(x.hostId)}>{m && <Avatar member={m} />}<span className="ls-truncate">{nameOf(x.hostId)}</span><ChevronRight size={14} aria-hidden /></button></td>
              <td data-label="มอบหมาย" className="is-num"><strong>{fmtN.format(x.c.assigned)}</strong></td>
              <td data-label="สำเร็จ" className="is-num" style={{ color: C.success }}>{fmtN.format(x.c.success)}</td>
              <td data-label="ยกเลิก" className="is-num" style={{ color: x.c.cancelled ? C.cancelled : undefined }}>{fmtN.format(x.c.cancelled)}</td>
              <td data-label="ไม่ครบเวลา" className="is-num" style={{ color: x.c.partial ? C.partial : undefined }}>{fmtN.format(x.c.partial)}</td>
              <td data-label="ยังไม่บันทึก" className="is-num" style={{ color: pendingOf(x.c) ? C.unrecorded : undefined, fontWeight: pendingOf(x.c) ? 700 : undefined }}>{fmtN.format(pendingOf(x.c))}</td>
              <td data-label="จองเพิ่ม" className="is-num">{fmtN.format(x.c.booked)}</td>
              <td data-label="ไลฟ์แทน" className="is-num">{fmtN.format(x.c.covered)}</td>
              <td className="ls-tp-rank__rate"><span className="ls-tp-rate"><span className="ls-tp-rate__bar"><i style={{ width: `${x.rate ?? 0}%` }} /></span><strong className="ox-num">{pctTxt(x.rate)}</strong></span></td>
            </tr>
          ); })}</tbody>
        </table>
      </div>
      <p className="ls-tp__note">การนับรอบ: ไลฟ์ต่อเนื่อง 1–3 ชม. = 1 รอบ · 4 ชม. = 2 รอบ · ฐานราย MC = รอบที่เป็นเจ้าของ · รอบที่ส่งต่อหรือมีคนจองต่อนับเป็น “ยกเลิก” ของเจ้าของรอบ (เหมือนหน้าผลงานของ MC) · จองเพิ่ม/ไลฟ์แทนนับให้คนที่รับไป แยกจากฐาน จึงไม่นับ Slot ซ้ำ · ยังไม่บันทึก = รอบที่ MC คนนั้นต้องบันทึก (รวมรอบที่รับมา)</p>
    </Card>
  </>;
}

function Legend({ items }: { items: [string, string][] }) {
  return <div className="ls-tp-legend">{items.map(([n, c]) => <span key={n}><i style={{ background: c }} />{n}</span>)}</div>;
}

function WeekTip({ active, payload }: { active?: boolean; payload?: { payload: { label: string; range: string; assigned: number; success: number; cancelled: number; partial: number; unrecorded: number } }[] }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const line = (label: string, n: number, color: string) => <div className="ls-tp-tip__row"><i style={{ background: color }} /><span>{label}</span><strong className="ox-num">{fmtN.format(n)}</strong><small>{pctTxt(pctOf(n, d.assigned))}</small></div>;
  return <div className="ls-tp-tip">
    <div className="ls-tp-tip__head"><strong>{d.label}</strong><span>{d.range}</span></div>
    <div className="ls-tp-tip__row is-total"><span>รอบที่ได้รับมอบหมาย</span><strong className="ox-num">{fmtN.format(d.assigned)}</strong></div>
    {line("ไลฟ์สำเร็จ", d.success, C.success)}{line("ยกเลิก", d.cancelled, C.cancelled)}{line("ไม่ครบเวลา", d.partial, C.partial)}{line("ยังไม่บันทึก", d.unrecorded, C.unrecorded)}
  </div>;
}

/* ---------- รายบุคคล ---------- */
function McView({ rows, hostId, nameOf, shopName, showAll, setShowAll, onOpen, filterLabel, onPick }: { rows: SlotRow[]; hostId: string; nameOf(id: string): string; shopName(r: SlotRow): string; showAll: boolean; setShowAll(v: boolean): void; onOpen(id: string): void; filterLabel: string; onPick(k: CountKey): void }) {
  const { membersById } = useStore();
  const m = membersById.get(hostId);
  const c = useMemo(() => mcCounts(rows, hostId), [rows, hostId]);
  // ประวัติ: รอบที่เป็นเจ้าของ + รอบที่รับมาจากคนอื่น (ไม่รวมรอบคนอื่นที่ยกเลิกไปแล้ว) · รอบที่ผ่านแล้ว (ล่าสุดก่อน) → รอบที่ยังไม่ถึงเวลา
  const history = useMemo(() => {
    const mine = rows.filter((r) => r.owner === hostId || (r.liveHost === hostId && r.outcome !== "CANCELLED"));
    return [...mine.filter((r) => r.outcome !== "UPCOMING").reverse(), ...mine.filter((r) => r.outcome === "UPCOMING")];
  }, [rows, hostId]);
  const shown = showAll ? history : history.slice(0, HISTORY_LIMIT);
  return <>
    <div className="ls-tp-who">
      {m && <Avatar member={m} large />}
      <div><strong>{nameOf(hostId)}</strong><span>{m?.name && m.nickname ? m.name : "MC"} · {filterLabel}</span></div>
    </div>
    <Kpis c={c} mc onPick={onPick} />
    <Card title="ประวัติ Slot" sub={`${fmtN.format(sumRounds(history.map((r) => r.s)))} รอบ · แยกรอบของตัวเอง กับรอบที่รับมาจากคนอื่น · กดเพื่อเปิดรายละเอียด`} className="is-history">
      {history.length === 0 ? <p className="ls-tp-empty">ไม่มีรอบในเงื่อนไขนี้</p> : <>
        <ul className="ls-tp-hist">
          {shown.map((r) => {
            const own = r.owner === hostId;
            const movedAway = own && r.liveHost !== hostId;
            const st: { label: string; color: string } = movedAway
              ? { label: r.source === "BOOKED" ? "ยกเลิก · มีคนจองต่อ" : "ยกเลิก · ส่งต่อให้คนอื่น", color: C.cancelled }
              : { label: OUTCOME_LABEL[r.outcome], color: OUT_COLOR[r.outcome] };
            const reason = cancelReason(r.s);
            return <li key={r.s.id}><button type="button" onClick={() => onOpen(r.s.id)}>
              <span className="ls-tp-hist__when"><strong>{fmtD(r.s.date)}</strong><span>{fmtWd(r.s.date)}</span><span className="ox-num">{r.s.startTime}–{r.s.endTime}</span></span>
              <span className="ls-tp-hist__body">
                <span className="ls-tp-hist__shop"><PlatformMark platform={r.s.platform} size={16} /><span className="ls-truncate">{shopName(r)}</span></span>
                <span className="ls-tp-hist__tags">
                  {own ? <span className="ls-tp-tag is-own"><User size={12} />รอบของตัวเอง</span>
                    : <span className="ls-tp-tag is-cover" style={{ "--c": r.source === "BOOKED" ? C.booked : C.covered } as React.CSSProperties}>{r.source === "BOOKED" ? "จองเพิ่ม" : "รับไลฟ์แทน"} · จาก {nameOf(r.owner)}</span>}
                  {movedAway && <span className="ls-tp-tag">คนไลฟ์: {nameOf(r.liveHost)} · {OUTCOME_LABEL[r.outcome]}</span>}
                </span>
                {reason && (r.outcome === "CANCELLED" || movedAway) && <span className="ls-tp-hist__reason">เหตุผล: {reason}</span>}
              </span>
              <span className="ls-tp-chip" style={{ "--c": st.color } as React.CSSProperties}>{st.label}</span>
            </button></li>;
          })}
        </ul>
        {history.length > HISTORY_LIMIT && <button type="button" className="ls-tp-more" data-export-hide onClick={() => setShowAll(!showAll)}>{showAll ? "แสดงน้อยลง" : `ดูทั้งหมด ${fmtN.format(history.length)} รายการ`}</button>}
      </>}
    </Card>
  </>;
}

