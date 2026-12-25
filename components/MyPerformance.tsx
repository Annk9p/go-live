"use client";
// ผลงานของฉัน (Performance) — mobile-first ตาม reference 2026-12-08
// ลำดับ: หัว (เดือน + ดาวน์โหลด) → ตัวกรองแพลตฟอร์ม → ตัวกรองช่วงเวลางาน → การ์ดยอดขาย/ค่าคอม → สถิติด่วน 4 ช่อง
//        → สถิติการทำงาน → สรุปตามแพลตฟอร์ม → สรุปตามช่วงเวลางาน → รายละเอียดผลการไลฟ์
// ตัวเลขทั้งหมดมาจาก lib/performance.ts (ข้อมูลจริง ไม่มีสูตรค่าคอมใหม่) · ตัวกรองมีผลกับทุกส่วนและไฟล์ดาวน์โหลด
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useSearchParams } from "next/navigation";
import { useStore } from "@/lib/store";
import { backend } from "@/lib/backend";
import { DEFAULT_SCHEDULE, WORK_DAYS_SHORT, fmtClock, type McType, type WorkSchedule } from "@/lib/commission";
import { fmtBaht, slotMinutes } from "@/lib/live-report";
import { monthRange, performance, performanceCsv, rangeDays, type DateRange, type PlatformFilter, type PrevRange, type Session, type WorkTimeFilter } from "@/lib/performance";
import { addDays, addMonths, dayIndex, fmtD, fmtDY, fmtMonthName, nowBangkokMinutes, startOfWeek, todayBangkok } from "@/lib/time";
import type { PlatformCode, Schedule } from "@/lib/types";
import { EventModal } from "./ScheduleBoard";
import { DrillModal, drillProps, type Drill, type DrillItem } from "./Drill";
import { EmptyState, PlatformMark } from "./ui";
import { BarChart, Calendar, Check, ChevronDown, ChevronRight, Download, ErrorCircle, File, InfoCircle, Layers, List, Moon, Sun, Swap, Table, Time, Video, X } from "./icons";

const PF_LABEL: Record<PlatformFilter, string> = { ALL: "ทั้งหมด", SHOPEE: "Shopee", TIKTOK: "TikTok" };
const WT_LABEL: Record<WorkTimeFilter, string> = { ALL: "ทั้งหมด", IN: "ในเวลางาน", OUT: "นอกเวลางาน" };
const HISTORY_LIMIT = 10;
const baht0 = (n: number) => fmtBaht(Math.round(n));
const baht2 = (n: number) => fmtBaht(Math.round(n * 100) / 100);
const hours = (min: number) => { const h = min / 60; return `${Number.isInteger(h) ? h : h.toFixed(1)} ชม.`; };
const pctTxt = (p: number | null) => (p == null ? "—" : `${p.toFixed(1)}%`);

/* ---------- ช่วงวันที่ ---------- */
/** key: "m:YYYY-MM" = ทั้งเดือน · ชื่อช่วงด่วน (today, last7 …) · "custom" */
interface RangeSel extends DateRange { key: string }
const fmtMonthShort = new Intl.DateTimeFormat("th-TH-u-ca-gregory", { month: "short", year: "numeric", timeZone: "UTC" });
const monthShort = (m: string) => fmtMonthShort.format(new Date(`${m}-01T00:00:00Z`));
const monthSel = (m: string): RangeSel => ({ key: `m:${m}`, ...monthRange(m) });
/** ข้อความช่วงวันที่ เช่น "9 ธ.ค. 2026" · "3–9 ธ.ค. 2026" · "28 พ.ย. – 4 ธ.ค. 2026" */
const rangeText = (r: DateRange) =>
  r.from === r.to ? fmtDY(r.from)
    : r.from.slice(0, 7) === r.to.slice(0, 7) ? `${Number(r.from.slice(8))}–${fmtDY(r.to)}`
      : `${r.from.slice(0, 4) === r.to.slice(0, 4) ? fmtD(r.from) : fmtDY(r.from)} – ${fmtDY(r.to)}`;
function quickRanges(today: string): (RangeSel & { label: string })[] {
  const cur = today.slice(0, 7);
  return [
    { key: "today", label: "วันนี้", from: today, to: today },
    { key: "yesterday", label: "เมื่อวาน", from: addDays(today, -1), to: addDays(today, -1) },
    { key: "week", label: "สัปดาห์นี้", from: startOfWeek(today), to: today },
    { key: "last7", label: "7 วันล่าสุด", from: addDays(today, -6), to: today },
    { key: "last30", label: "30 วันล่าสุด", from: addDays(today, -29), to: today },
    { ...monthSel(cur), label: "เดือนนี้" },
    { ...monthSel(addMonths(cur, -1)), label: "เดือนก่อน" },
  ];
}
/** ชื่อบนปุ่ม: เดือน → "ธันวาคม 2026" · ช่วงด่วน → ชื่อช่วง · กำหนดเอง → วันที่ */
function rangeLabel(r: RangeSel, today: string): string {
  if (r.key.startsWith("m:")) return fmtMonthName(r.key.slice(2));
  const q = quickRanges(today).find((x) => x.key === r.key);
  return q ? q.label : rangeText(r);
}

/** ตัวเลขใหญ่ในการ์ด: ย่อขนาดตามความยาวให้อยู่บรรทัดเดียวพอดีกรอบ (ไม่ตัดบรรทัด) */
function FitNum({ text }: { text: string }) {
  return <strong className="ox-num ls-perf-fit" style={{ "--len": Math.max(text.length, 1) } as React.CSSProperties}>{text}</strong>;
}

export function MyPerformance() {
  const { db, me, shopsById, canSeeSales, myPlatforms } = useStore();
  const today = todayBangkok();
  const cur = today.slice(0, 7);
  const qMonth = useSearchParams().get("month");
  const [range, setRange] = useState<RangeSel>(() => monthSel(qMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(qMonth) && qMonth <= cur ? qMonth : cur));
  const [platform, setPlatform] = useState<PlatformFilter>("ALL");
  const [workTime, setWorkTime] = useState<WorkTimeFilter>("ALL");
  const [showAll, setShowAll] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  const [drill, setDrill] = useState<Drill | null>(null);
  const [sched, setSched] = useState<{ s: WorkSchedule; type: McType; state: "loading" | "ready" | "fallback" }>({ s: DEFAULT_SCHEDULE, type: "INTERNAL", state: "loading" });
  const reportRef = useRef<HTMLDivElement>(null);

  // ตารางเวลาทำงานของ MC คนนี้ (ตั้งโดยแอดมิน · supabase/016) — ไม่ hardcode ในหน้านี้
  useEffect(() => {
    let alive = true;
    void backend.commission().then((r) => {
      if (!alive) return;
      const p = r.ok ? r.profiles[me.id] : undefined;
      setSched(p ? { s: p.schedule, type: p.type, state: "ready" } : { s: DEFAULT_SCHEDULE, type: "INTERNAL", state: "fallback" });
    });
    return () => { alive = false; };
  }, [me.id]);

  const nowAbs = dayIndex(today) * 1440 + nowBangkokMinutes();
  const p = useMemo(() => performance(db.schedules, { meId: me.id, range, sched: sched.s, type: sched.type, nowAbs, platform, workTime }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [db.schedules, me.id, range, sched.s, sched.type, platform, workTime]);
  const shopName = (s: Schedule) => shopsById.get(s.shopId)?.name ?? s.shopName;
  const showSales = canSeeSales(me.id);
  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => addMonths(cur, -i)), [cur]);
  const label = rangeLabel(range, today);
  /** ข้อความเต็ม: เดือน → "ธันวาคม 2026" · อื่น ๆ → "7 วันล่าสุด (3 ธ.ค. – 9 ธ.ค. 2026)" */
  const rangeFull = range.key.startsWith("m:") ? label : label === rangeText(range) ? label : `${label} (${rangeText(range)})`;
  const fileBase = `ผลงาน-${me.nickname || me.name}-${range.key.startsWith("m:") ? range.key.slice(2) : range.from === range.to ? range.from : `${range.from}_${range.to}`}${platform !== "ALL" ? `-${PF_LABEL[platform]}` : ""}${workTime !== "ALL" ? `-${WT_LABEL[workTime]}` : ""}`;

  // กดการ์ด → รายการรอบที่การ์ดนับ (ชุดเดียวกับตัวเลข · ของตัวเองเท่านั้น)
  const sessItem = (x: Session): DrillItem => ({
    s: x.s,
    chip: !x.s.report ? { label: "ยังไม่บันทึก", color: "#7C3AED" } : x.s.report.status === "PARTIAL" ? { label: "ไม่ครบเวลา", color: "#F97316" }
      : x.source !== "OWN" ? { label: x.source === "BOOKED" ? "จองเพิ่ม" : "ไลฟ์แทน", color: x.source === "BOOKED" ? "#E1122D" : "#2563EB" } : { label: "ไลฟ์แล้ว", color: "#16A34A" },
    sub: [`${fullTime(x) ? "" : `${x.minutes} นาที · `}${x.inHours ? "ในเวลางาน" : "นอกเวลางาน"}`, showSales ? `ยอดขาย ${x.sales == null ? "—" : baht0(x.sales)} · ค่าคอม ${x.commission == null ? "—" : baht2(x.commission)}` : ""].filter(Boolean).join(" · "),
  });
  const openSessions = (title: string, list: Session[], empty = "ไม่มีรอบในหมวดนี้") => setDrill({ title, note: <>{rangeFull} · ตามตัวกรองที่เลือก</>, empty, items: list.map(sessItem) });
  const openCancelled = () => setDrill({
    title: "ยกเลิกไลฟ์", note: <>{rangeFull} · รวมส่งต่อให้คนแทน/มีคนจองต่อ/ไม่ขึ้นไลฟ์</>, empty: "ไม่มีการยกเลิก",
    items: p.cancelledSlots.map((s) => ({
      s, chip: { label: s.action?.cancelKind === "NO_SHOW" ? "ไม่ขึ้นไลฟ์" : s.action?.cancelKind === "HANDOVER" || s.report?.status === "HANDOVER" ? "ยกเลิก · ส่งต่อ" : "ยกเลิก", color: "#DC2626" },
      sub: s.action?.note ? `เหตุผล: ${s.action.note}` : undefined,
    })),
  });

  if (!me.isHost) return <EmptyState title="บัญชีนี้ไม่ได้เป็น MC">หน้าผลงานแสดงเฉพาะพนักงานที่เป็น MC</EmptyState>;

  const history = showAll ? p.sessions : p.sessions.slice(0, HISTORY_LIMIT);
  return <div className="ls-perf">
    <div ref={reportRef} className="ls-perf__report">
      {/* 1. หัว + ตัวกรอง */}
      <header className="ls-perf__head">
        <div className="ls-perf__title">
          <h1>ผลงานของฉัน</h1>
          <p className="ls-perf__who">{me.nickname || me.name} · {rangeFull}{platform !== "ALL" || workTime !== "ALL" ? ` · ${PF_LABEL[platform]} · ${WT_LABEL[workTime]}` : ""}</p>
        </div>
        <div className="ls-perf__tools" data-export-hide>
          <DatePicker value={range} label={label} today={today} months={months} onChange={(r) => { setRange(r); setShowAll(false); }} />
          <ExportMenu fileBase={fileBase} target={reportRef}
            expandAll={() => { const prev = showAll; flushSync(() => setShowAll(true)); return () => setShowAll(prev); }}
            csv={() => performanceCsv(p, { name: me.nickname || me.name, rangeLabel: rangeFull, platformLabel: PF_LABEL[platform], workTimeLabel: WT_LABEL[workTime], shopName })} />
        </div>
      </header>

      <div className="ls-perf__filters">
        {/* แพลตฟอร์ม: การ์ดแยก 3 ใบ (เด่นกว่า) */}
        {myPlatforms.length > 1 && <div className="ls-perf-plat" role="radiogroup" aria-label="แพลตฟอร์ม">
          {(["ALL", ...myPlatforms] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={platform === k} className={`ls-perf-plat__btn is-${k.toLowerCase()}${platform === k ? " is-on" : ""}`} onClick={() => { setPlatform(k); setShowAll(false); }}>
              {platform === k && <span className="ls-perf-plat__check" aria-hidden><Check size={14} /></span>}
              <span className="ls-perf-plat__ico" aria-hidden>{k === "ALL" ? <Layers size={28} /> : <PlatformMark platform={k} size={30} />}</span>
              <span className="ls-perf-plat__name">{PF_LABEL[k]}</span>
            </button>
          ))}
        </div>}
        {/* ช่วงเวลางาน: แถบ segmented ยาวเต็มความกว้าง ไม่มีกรอบ ไม่มีไอคอน */}
        <div className="ls-perf-seg is-work" role="radiogroup" aria-label="ช่วงเวลางาน">
          {(["ALL", "IN", "OUT"] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={workTime === k} className={workTime === k ? "is-on" : ""} onClick={() => { setWorkTime(k); setShowAll(false); }}>
              {WT_LABEL[k]}
            </button>
          ))}
        </div>
        <p className="ls-perf__sched">
          <InfoCircle size={15} />{sched.type === "FREELANCE" ? "MC นอก: ทุกรอบนับเป็นนอกเวลางาน" : <>เวลางานของคุณ: {WORK_DAYS_SHORT[sched.s.days]} {fmtClock(sched.s.start)}–{fmtClock(sched.s.end)} น. · วันหยุดนับนอกเวลาทั้งวัน</>}
          {sched.state === "fallback" && " (ค่าเริ่มต้น)"}{sched.state === "loading" && " · กำลังโหลด…"}
        </p>
      </div>

      {/* 2. การ์ดหลัก: ยอดขาย + ค่าคอม */}
      {showSales && <div className="ls-perf-main">
        <div className="ls-perf-main__card is-sales" {...drillProps(() => openSessions("ยอดขายรวม", p.sessions), "ยอดขายรวม")}>
          <span className="ls-perf-main__label"><BarChart size={22} />ยอดขายรวม</span>
          <FitNum text={baht0(p.totals.sales)} />
          <Delta v={p.salesDelta} prev={p.prevRange} />
          <small>บันทึกแล้ว {p.totals.salesN} รอบ{p.unrecorded ? ` · ยังไม่บันทึก ${p.unrecorded}` : ""}</small>
        </div>
        <div className="ls-perf-main__card is-comm" {...drillProps(() => openSessions("ค่าคอมมิชชัน", p.sessions), "ค่าคอมมิชชัน")}>
          <span className="ls-perf-main__label"><CoinsIcon />ค่าคอมมิชชัน</span>
          <FitNum text={p.totals.commissionN ? baht2(p.totals.commission) : "—"} />
          <Delta v={p.commissionDelta} prev={p.prevRange} />
          <small>{p.totals.commissionN ? `คำนวณแล้ว ${p.totals.commissionN} รอบ` : "ยังไม่มีค่าคอมในเดือนนี้"}</small>
        </div>
      </div>}

      {/* 3. สถิติด่วน */}
      <div className="ls-perf-quick">
        <div {...drillProps(() => openSessions("รอบไลฟ์", p.sessions), "รอบไลฟ์")}><Video size={24} className="is-red" /><strong className="ox-num">{p.totals.count}</strong><span>รอบไลฟ์</span>{p.upcoming > 0 && <em>+{p.upcoming} รอบที่ยังไม่ถึง</em>}</div>
        <div {...drillProps(() => openSessions("เวลาไลฟ์รวม", p.sessions), "เวลาไลฟ์รวม")}><Time size={24} className="is-red" /><strong className="ox-num">{hours(p.totals.minutes)}</strong><span>เวลาไลฟ์รวม</span></div>
        <div {...drillProps(openCancelled, "ยกเลิกไลฟ์")}><ErrorCircle size={24} className="is-red" /><strong className="ox-num">{p.cancelled.n} รอบ</strong><span>ยกเลิกไลฟ์</span><em className="is-pct">({pctTxt(p.cancelled.pct)})</em></div>
        <div {...drillProps(() => openSessions("ไลฟ์ไม่ครบเวลา", p.sessions.filter((x) => x.s.report?.status === "PARTIAL")), "ไลฟ์ไม่ครบเวลา")}><WarnIcon /><strong className="ox-num">{p.partial.n} รอบ</strong><span>ไลฟ์ไม่ครบเวลา</span><em className="is-pct">({pctTxt(p.partial.pct)})</em></div>
      </div>

      {/* 4. สถิติการทำงาน */}
      <section className="ls-perf-card">
        <h2><List size={20} />สถิติการทำงาน</h2>
        <p className="ls-perf-card__sub">คิด % จากรอบจองที่คอนเฟิร์มในตาราง{range.key.startsWith("m:") ? `ของ${fmtMonthName(range.key.slice(2))}` : `ช่วง ${rangeText(range)}`} <strong className="ox-num">{p.base}</strong> รอบ</p>
        <div className="ls-perf-work">
          <WorkStat tone="red" icon={<ErrorCircle size={18} />} label="ยกเลิกไลฟ์" n={p.cancelled.n} pct={p.cancelled.pct} note={p.cancelled.noShow ? `รวมไม่ขึ้นไลฟ์ ${p.cancelled.noShow}` : "รวมส่งต่อให้คนแทน"} onClick={openCancelled} />
          <WorkStat tone="amber" icon={<WarnIcon size={18} />} label="ไลฟ์ไม่ครบเวลา" n={p.partial.n} pct={p.partial.pct} onClick={() => openSessions("ไลฟ์ไม่ครบเวลา", p.sessions.filter((x) => x.s.report?.status === "PARTIAL"))} />
          <WorkStat tone="green" icon={<CalendarPlus />} label="จองไลฟ์เพิ่ม" n={p.booked.n} pct={p.booked.pct} note="จาก Slot ว่าง" onClick={() => openSessions("จองไลฟ์เพิ่ม", p.sessions.filter((x) => x.source === "BOOKED"))} />
          <WorkStat tone="blue" icon={<Swap size={18} />} label="ไลฟ์แทน" n={p.covered.n} pct={p.covered.pct} onClick={() => openSessions("ไลฟ์แทน", p.sessions.filter((x) => x.source === "COVER"))} />
        </div>
      </section>

      {/* 6. สรุปตามแพลตฟอร์ม */}
      <section className="ls-perf-card">
        <h2><BarChart size={20} />สรุปตามแพลตฟอร์ม</h2>
        <ul className="ls-perf-pf">
          {myPlatforms.filter((k) => platform === "ALL" || platform === k).map((k) => {
            const x = p.byPlatform[k];
            return <li key={k}>
              <button type="button" onClick={() => setPlatform(platform === k ? "ALL" : k)} aria-label={platform === k ? "ดูทุกแพลตฟอร์ม" : `ดูเฉพาะ ${PF_LABEL[k]}`}>
                <PlatformMark platform={k} size={34} />
                <span className="ls-perf-pf__name"><strong>{PF_LABEL[k]}</strong><small className="ox-num">{x.count} รอบ · {hours(x.minutes)}{showSales ? ` · ค่าคอม ${x.commissionN ? baht2(x.commission) : "—"}` : ""}</small></span>
                {showSales && <span className="ls-perf-pf__val"><strong className="ox-num">{baht0(x.sales)}</strong><small className="ox-num">({pctTxt(x.share)})</small></span>}
                <ChevronRight size={18} />
              </button>
            </li>;
          })}
        </ul>
      </section>

      {/* 5. สรุปตามช่วงเวลางาน */}
      <section className="ls-perf-card">
        <h2><Calendar size={20} />สรุปตามช่วงเวลา</h2>
        <div className="ls-perf-wh">
          {(["IN", "OUT"] as const).filter((k) => workTime === "ALL" || workTime === k).map((k) => {
            const x = k === "IN" ? p.inHours : p.outHours;
            return <div key={k} className={`ls-perf-wh__card is-${k.toLowerCase()}`}>
              <div className="ls-perf-wh__lead">
                <span>{k === "IN" ? <Sun size={20} /> : <Moon size={20} />}{WT_LABEL[k]}</span>
                <strong className="ox-num">{x.count} รอบ</strong>
              </div>
              <dl>
                {showSales && <><div><dt>ยอดขาย</dt><dd className="ox-num">{baht0(x.sales)}</dd></div>
                  <div><dt>ค่าคอม</dt><dd className="ox-num">{x.commissionN ? baht2(x.commission) : "—"}</dd></div></>}
                <div><dt>เวลาไลฟ์</dt><dd className="ox-num">{hours(x.minutes)}</dd></div>
              </dl>
            </div>;
          })}
        </div>
      </section>

      {/* 7. รายละเอียดผลการไลฟ์ */}
      <section className="ls-perf-card">
        <div className="ls-perf-card__head">
          <h2><List size={20} />รายละเอียดผลการไลฟ์ <span className="ox-muted ox-num">({p.totals.count} รอบ)</span></h2>
          {p.sessions.length > HISTORY_LIMIT && <button type="button" className="ls-perf__link" data-export-hide onClick={() => setShowAll((v) => !v)}>{showAll ? "ย่อ" : "ดูทั้งหมด"}<ChevronRight size={16} /></button>}
        </div>
        {p.sessions.length === 0 ? <p className="ls-perf__empty">ไม่มีรอบไลฟ์ใน{range.key.startsWith("m:") ? fmtMonthName(range.key.slice(2)) : `ช่วง ${rangeText(range)}`} ตามตัวกรองนี้</p> : <ul className="ls-perf-hist">
          {history.map((x) => <HistoryRow key={x.s.id} x={x} shop={shopName(x.s)} showSales={showSales} onOpen={() => setDetail(x.s.id)} />)}
        </ul>}
      </section>
    </div>
    {drill && <DrillModal key={drill.title} drill={drill} hidden={!!detail} onClose={() => setDrill(null)} onOpen={setDetail} />}
    {detail && <EventModal id={detail} onClose={() => setDetail(null)} onOpen={(id) => setDetail(id)} />}
  </div>;
}

function Delta({ v, prev }: { v: number | null; prev: PrevRange }) {
  const what = prev.kind === "month" ? "เดือนก่อน" : "ช่วงก่อน";
  const tip = `เทียบกับ ${rangeText(prev)}`;
  if (v == null) return <span className="ls-perf-delta is-none" title={tip}>ไม่มีข้อมูล{what}</span>;
  const up = v >= 0;
  return <span className={`ls-perf-delta ${up ? "is-up" : "is-down"}`} title={tip}>
    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden style={up ? undefined : { transform: "rotate(180deg)" }}><path d="m12 5-7 7 1.4 1.4L11 8.8V19h2V8.8l4.6 4.6L19 12z" /></svg>
    {up ? "+" : ""}{v.toFixed(1)}% จาก{what}
  </span>;
}

function WorkStat({ tone, icon, label, n, pct, note, onClick }: { tone: string; icon: React.ReactNode; label: string; n: number; pct: number | null; note?: string; onClick(): void }) {
  return <div className={`ls-perf-work__item is-${tone}`} {...drillProps(onClick, label)}>
    <span className="ls-perf-work__label">{icon}{label}</span>
    <strong className="ox-num">{n} <small>รอบ</small></strong>
    <span className="ls-perf-work__pct ox-num">{pctTxt(pct)}</span>
    {note && <em>{note}</em>}
  </div>;
}

/** ไลฟ์ครบเวลาตามรอบ (หรือยังไม่บันทึก) = ไม่ต้องแสดงจำนวนนาที */
const fullTime = (x: Session) => x.s.report?.status !== "PARTIAL" && x.minutes >= slotMinutes(x.s);

function HistoryRow({ x, shop, showSales, onOpen }: { x: Session; shop: string; showSales: boolean; onOpen(): void }) {
  const s = x.s;
  return <li>
    <button type="button" onClick={onOpen} aria-label={`ดูรายละเอียด ${fmtD(s.date)} ${s.startTime} ${shop}`}>
      <span className={`ls-perf-hist__pf is-${s.platform.toLowerCase()}`}><PlatformMark platform={s.platform} size={26} /></span>
      <span className="ls-perf-hist__main">
        <strong className="ox-num">{s.startTime} – {s.endTime}{!fullTime(x) && <> <small>({x.minutes} นาที)</small></>}</strong>
        <small>{fmtD(s.date)} · {shop} · {s.platform === "SHOPEE" ? "Shopee" : "TikTok"}</small>
        <span className="ls-perf-hist__tags">
          <span className={`ls-perf-tag ${x.inHours ? "is-in" : "is-out"}`}>{x.inHours ? "ในเวลางาน" : "นอกเวลางาน"}</span>
          {x.source !== "OWN" && <span className="ls-perf-tag is-src">{x.source === "BOOKED" ? "จองเพิ่ม" : "ไลฟ์แทน"}</span>}
          {s.report?.status === "PARTIAL" && <span className="ls-perf-tag is-partial">ไม่ครบเวลา</span>}
          {!s.report && <span className="ls-perf-tag is-pending">ยังไม่บันทึก</span>}
        </span>
      </span>
      {showSales && <span className="ls-perf-hist__val">
        <small>ยอดขาย</small>
        <strong className="ox-num">{x.sales == null ? "—" : baht0(x.sales)}</strong>
        <small className="ox-num">ค่าคอม {x.commission == null ? "—" : baht2(x.commission)}</small>
      </span>}
      <ChevronRight size={18} />
    </button>
  </li>;
}

/* ---------- ดาวน์โหลด: CSV / PDF / PNG · Desktop = dropdown · มือถือ = bottom sheet ---------- */
// html-to-image can't read the cross-origin Google Fonts stylesheet, so without this the PNG/PDF
// falls back to whatever fonts the device has. Fetch the stylesheet ourselves, keep only the
// Latin + Thai subsets, and inline those font files as data URLs. Cached for the page's lifetime.
let fontCssCache: Promise<string> | null = null;
export function exportFontCss(): Promise<string> {
  return (fontCssCache ??= (async () => {
    const href = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"][href*="fonts.googleapis.com"]')?.href;
    if (!href) return "";
    const css = await (await fetch(href)).text();
    const keep = css.split(/(?=\/\* )/).filter((b) => /^\/\* (latin|thai) \*\//.test(b)).join("");
    const urls = [...new Set(keep.match(/https:\/\/fonts\.gstatic\.com\/[^)\s'"]+/g) ?? [])];
    const data = await Promise.all(urls.map(async (u) => {
      const blob = await (await fetch(u)).blob();
      return new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = bad; r.readAsDataURL(blob); });
    }));
    return urls.reduce((out, u, i) => out.split(u).join(data[i]), keep);
  })().catch(() => { fontCssCache = null; return ""; }));
}

/** ปุ่มเลือกช่วงวันที่: ช่วงด่วน · รายเดือน (12 เดือน) · กำหนดเอง — มือถือเป็น bottom sheet */
function DatePicker({ value, label, today, months, onChange }: { value: RangeSel; label: string; today: string; months: string[]; onChange(r: RangeSel): void }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(value.from);
  const [to, setTo] = useState(value.to);
  const [showMonths, setShowMonths] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const minDate = `${months[months.length - 1]}-01`;
  useEffect(() => {
    if (!open) return;
    setFrom(value.from); setTo(value.to); setShowMonths(false);
    const close = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close); window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); window.removeEventListener("keydown", esc); };
  }, [open, value.from, value.to]);
  const pick = (r: RangeSel) => { onChange(r); setOpen(false); };
  const err = !from || !to ? "เลือกวันที่ให้ครบ" : from > to ? "วันเริ่มต้องไม่หลังวันสิ้นสุด" : from < minDate ? "ย้อนหลังได้ไม่เกิน 12 เดือน" : rangeDays({ from, to }) > 366 ? "เลือกได้ไม่เกิน 366 วัน" : null;
  return <div className="ls-perf-date" ref={boxRef}>
    <button type="button" className="ls-perf__month" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
      <Calendar size={18} /><span className="ls-perf__month-label">{label}</span><ChevronDown size={16} />
    </button>
    {open && <>
      <div className="ls-perf-date__mask" onClick={() => setOpen(false)} aria-hidden />
      <div className="ls-perf-date__panel" role="dialog" aria-label="เลือกช่วงวันที่">
        <div className="ls-perf-date__head"><strong>เลือกช่วงวันที่</strong><button type="button" aria-label="ปิด" onClick={() => setOpen(false)}><X size={18} /></button></div>
        <p className="ls-perf-date__h">ช่วงเวลาด่วน</p>
        <div className="ls-perf-date__chips">
          {quickRanges(today).map((q) => <button key={q.key + q.label} type="button" aria-pressed={value.key === q.key} className={value.key === q.key ? "is-on" : ""} onClick={() => pick(q)}>{q.label}</button>)}
        </div>
        <p className="ls-perf-date__h">รายเดือน</p>
        {/* ซ่อนรายการเดือนไว้ กดอีกครั้งจึงแสดง */}
        <button type="button" className={`ls-perf-date__monthbtn${value.key.startsWith("m:") ? " is-on" : ""}`} aria-expanded={showMonths} onClick={() => setShowMonths((v) => !v)}>
          <Calendar size={16} />
          <span>{value.key.startsWith("m:") ? fmtMonthName(value.key.slice(2)) : "เลือกเดือน"}</span>
          <ChevronDown size={16} className={showMonths ? "is-up" : ""} />
        </button>
        {showMonths && <div className="ls-perf-date__months">
          {months.map((m) => <button key={m} type="button" aria-pressed={value.key === `m:${m}`} className={value.key === `m:${m}` ? "is-on" : ""} onClick={() => pick(monthSel(m))}>{monthShort(m)}</button>)}
        </div>}
        <p className="ls-perf-date__h">กำหนดเอง</p>
        <div className="ls-perf-date__custom">
          <label>ตั้งแต่<input type="date" value={from} min={minDate} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>ถึง<input type="date" value={to} min={from || minDate} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        {err && <p className="ls-perf-date__err" role="alert">{err}</p>}
        <button type="button" className="ls-perf-date__apply" disabled={!!err} onClick={() => pick({ key: "custom", from, to })}>ใช้ช่วงวันที่นี้</button>
      </div>
    </>}
  </div>;
}

// expandAll: shows every history row before the PDF/PNG capture and returns a function that restores the view
export function ExportMenu({ fileBase, target, csv, expandAll }: { fileBase: string; target: React.RefObject<HTMLDivElement | null>; csv(): string; expandAll(): () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close); window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); window.removeEventListener("keydown", esc); };
  }, [open]);

  async function snapshot(): Promise<{ url: string; w: number; h: number }> {
    const el = target.current!;
    const { toPng } = await import("html-to-image");
    // The export adds 16px padding around the content, so the image is 32px larger than the element.
    const PAD = 16, cw = el.scrollWidth, ch = el.scrollHeight;
    const w = cw + PAD * 2, h = ch + PAD * 2;
    const url = await toPng(el, {
      pixelRatio: 2, backgroundColor: "#ffffff", width: w, height: h, cacheBust: true,
      fontEmbedCSS: await exportFontCss(),
      filter: (n) => !(n instanceof HTMLElement && n.dataset.exportHide !== undefined),
      style: { margin: "0", padding: `${PAD}px`, width: `${cw}px`, height: `${ch}px`, boxSizing: "content-box" },
    });
    return { url, w, h };
  }
  async function run(kind: "csv" | "pdf" | "png") {
    setBusy(kind); setErr(null);
    try {
      if (kind === "csv") {
        save(new Blob([csv()], { type: "text/csv;charset=utf-8" }), `${fileBase}.csv`);
      } else {
        const restore = expandAll();
        let shot: Awaited<ReturnType<typeof snapshot>>;
        try { shot = await snapshot(); } finally { restore(); }
        if (kind === "png") save(await (await fetch(shot.url)).blob(), `${fileBase}.png`);
        else {
          const { jsPDF } = await import("jspdf");
          const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
          const pw = pdf.internal.pageSize.getWidth(), ph = pdf.internal.pageSize.getHeight(), m = 8;
          const iw = pw - m * 2, ih = (shot.h / shot.w) * iw;
          // ภาพยาวกว่าหน้า → แบ่งหลายหน้า (เลื่อนภาพขึ้นทีละหน้า)
          for (let y = 0, page = 0; y < ih; y += ph - m * 2, page++) {
            if (page) pdf.addPage();
            pdf.addImage(shot.url, "PNG", m, m - y, iw, ih, undefined, "FAST");
            pdf.setFillColor(255, 255, 255); pdf.rect(0, 0, pw, m, "F"); pdf.rect(0, ph - m, pw, m, "F");
          }
          save(pdf.output("blob"), `${fileBase}.pdf`);
        }
      }
      setOpen(false);
    } catch {
      setErr("ดาวน์โหลดไม่สำเร็จ ลองอีกครั้ง");
    }
    setBusy(null);
  }
  const items = [
    { k: "csv" as const, icon: <Table size={20} />, t: "CSV", d: "ตาราง เปิดใน Excel / Google Sheets" },
    { k: "pdf" as const, icon: <File size={20} />, t: "PDF", d: "เอกสาร A4 พร้อมพิมพ์" },
    { k: "png" as const, icon: <Download size={20} />, t: "PNG", d: "รูปภาพ ส่งต่อในแชทได้" },
  ];
  return <div className="ls-perf-export" ref={boxRef}>
    <button type="button" className="ls-perf-export__btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
      <Download size={18} />ดาวน์โหลด<ChevronDown size={16} />
    </button>
    {open && <>
      <div className="ls-perf-export__mask" onClick={() => setOpen(false)} aria-hidden />
      <div className="ls-perf-export__menu" role="menu" aria-label="เลือกรูปแบบไฟล์">
        <div className="ls-perf-export__sheet-head"><strong>ดาวน์โหลดผลงาน</strong><button type="button" aria-label="ปิด" onClick={() => setOpen(false)}><X size={18} /></button></div>
        {items.map((it) => <button key={it.k} type="button" role="menuitem" disabled={!!busy} onClick={() => void run(it.k)}>
          <span className="ls-perf-export__ico">{it.icon}</span>
          <span><strong>{it.t}</strong><small>{busy === it.k ? "กำลังสร้างไฟล์…" : it.d}</small></span>
        </button>)}
        {err && <p className="ls-perf-export__err" role="alert">{err}</p>}
      </div>
    </>}
  </div>;
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function CoinsIcon() {
  return <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden><path d="M12 2C7.6 2 4 3.6 4 5.5v13C4 20.4 7.6 22 12 22s8-1.6 8-3.5v-13C20 3.6 16.4 2 12 2zm6 16.5c0 .5-2.1 1.5-6 1.5s-6-1-6-1.5v-1.7c1.5.8 3.7 1.2 6 1.2s4.5-.4 6-1.2v1.7zm0-4c0 .5-2.1 1.5-6 1.5s-6-1-6-1.5v-1.7c1.5.8 3.7 1.2 6 1.2s4.5-.4 6-1.2v1.7zm0-4c0 .5-2.1 1.5-6 1.5s-6-1-6-1.5V8.8C7.5 9.6 9.7 10 12 10s4.5-.4 6-1.2v1.7zM12 8c-3.9 0-6-1-6-1.5S8.1 5 12 5s6 1 6 1.5S15.9 8 12 8z" /></svg>;
}
function WarnIcon({ size = 24 }: { size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" className="is-red" aria-hidden><path d="M11 9h2v5h-2zm0 6h2v2h-2z" /><path d="M12.9 3.5a1 1 0 0 0-1.8 0l-8 15A1 1 0 0 0 4 20h16a1 1 0 0 0 .9-1.5zM5.7 18 12 6.1 18.3 18z" /></svg>;
}
function CalendarPlus() {
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden><path d="M8 15h3v3h2v-3h3v-2h-3v-3h-2v3H8z" /><path d="M19 4h-2V2h-2v2H9V2H7v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 16H5V8h14z" /></svg>;
}
