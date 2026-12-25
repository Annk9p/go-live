"use client";
// หน้า "ตารางไลฟ์" ของ MC (โหมดเมนูล่างแบบ MC) — ลำดับ: ตารางของฉัน / ตารางรวม → แพลตฟอร์ม → ดูเวลาว่าง → ปฏิทิน / รายการ
// - ข้อมูลจริงจากตารางที่เผยแพร่ + การกระทำกับรอบ (017/018) · ไม่สร้าง Slot ว่างจากช่องว่างในปฏิทิน
// - ตารางรวมไม่แสดงยอดขาย/ค่าคอมของคนอื่น · สิทธิ์การมองเห็นร้านตามตั้งค่าเดิม (useVisibility)
// - จอง Slot ว่างใช้ gl_slot_action BOOK เดิม (ล็อกแถว · คนแรกที่กดได้) · ถูกจองไปแล้ว → แจ้ง + โหลดข้อมูลใหม่
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useStore } from "@/lib/store";
import { useVisibility } from "@/lib/visibility";
import { holidayDates } from "@/lib/holidays";
import { clashWith, openSlotsFor } from "@/lib/slot-actions";
import { byPlatform, bySlotDate, chipsOf, countsAsLive, dayMarks, groupByHost, monthCells, scopeOf, slotMonths, sortByTime, type HubMode, type HubPlatform, type SlotDateFilter } from "@/lib/schedule-hub";
import { absInterval, addDays, addMonths, dayIndex, durationMinutes, fmtD, fmtHours, fmtLong, fmtMonthName, nowBangkokMinutes, sumRounds, todayBangkok } from "@/lib/time";
import type { Schedule } from "@/lib/types";
import { isFinished } from "@/lib/live-report";
import { Avatar, Button, Modal, PlatformMark } from "./ui";
import { Calendar, Check, ChevronLeft, ChevronRight, Grid, Layers, List, Time } from "./icons";
import { EventModal } from "./ScheduleBoard";
import { MonthOverview } from "./MonthOverview";
import { MonthPicker } from "./MonthPicker";
import { SlotSummary, useSlotAction } from "./SlotActions";
import { useCommission } from "./LiveReport";

const PF_LABEL: Record<HubPlatform, string> = { ALL: "ทั้งหมด", SHOPEE: "Shopee", TIKTOK: "TikTok" };
const WD = ["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"];
const monthShort = (m: string) => new Intl.DateTimeFormat("th-TH-u-ca-gregory", { month: "short", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));

export function ScheduleHub({ defaultMode }: { defaultMode: HubMode }) {
  const { db, me, shopsById, membersById, slotActionsState, dismissedSlots, refreshReports, myPlatforms, conflicts } = useStore();
  const vis = useVisibility();
  const commission = useCommission();
  const router = useRouter();
  const pathname = usePathname();
  const q = useSearchParams();
  const mode: HubMode = q.get("mode") === "team" ? "team" : q.get("mode") === "mine" ? "mine" : defaultMode;
  const slotsOpen = q.get("slots") === "1";
  const pushed = useRef(false);

  const [now, setNow] = useState<{ today: string; abs: number } | null>(null);
  useEffect(() => { const f = () => { const t = todayBangkok(); setNow({ today: t, abs: dayIndex(t) * 1440 + nowBangkokMinutes() }); }; f(); const id = setInterval(f, 60_000); return () => clearInterval(id); }, []);
  const [pf, setPf] = useState<HubPlatform>(() => { const p = q.get("pf"); return p === "SHOPEE" || p === "TIKTOK" ? p : "ALL"; });
  useEffect(() => { if (pf !== "ALL" && !myPlatforms.includes(pf)) setPf("ALL"); }, [pf, myPlatforms]);
  // "grid" = ตารางทั้งเดือนแบบที่แอดมินเห็น (ดูอย่างเดียว) — มีเฉพาะตารางรวม
  const [viewPick, setView] = useState<"calendar" | "grid" | "list">(q.get("view") === "list" ? "list" : "calendar");
  const view = viewPick === "grid" && mode !== "team" ? "calendar" : viewPick;
  const [month, setMonth] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  useEffect(() => { if (now && !sel) { setSel(now.today); setMonth(now.today.slice(0, 7)); } }, [now, sel]);

  /** เปลี่ยนค่าใน URL โดยไม่เพิ่มประวัติ (ยกเว้นเปิดหน้าเวลาว่าง → กดย้อนกลับได้) */
  const urlWith = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(q.toString());
    for (const [k, v] of Object.entries(patch)) if (v == null) p.delete(k); else p.set(k, v);
    const s = p.toString();
    return s ? `${pathname}?${s}` : pathname;
  };
  const setMode = (m: HubMode) => router.replace(urlWith({ mode: m === defaultMode ? null : m }), { scroll: false });
  // แพลตฟอร์มเก็บในหน้า (ใช้ร่วมกันทั้งตาราง + เวลาว่าง) ไม่เขียนลง URL — กดย้อนกลับจากเวลาว่างแล้วตัวกรองไม่เด้งกลับ
  const choosePf = (p: HubPlatform) => setPf(p);
  const openSlots = () => { pushed.current = true; router.push(urlWith({ slots: "1" })); };
  const closeSlots = () => { if (pushed.current) { pushed.current = false; router.back(); } else router.replace(urlWith({ slots: null })); };

  const source = mode === "mine" ? db.schedules : vis.schedules;
  const list = useMemo(() => byPlatform(scopeOf(source, mode, me.id), pf), [source, mode, me.id, pf]);
  const marks = useMemo(() => dayMarks(list.filter((s) => countsAsLive(s, mode, me.id))), [list, mode, me.id]);
  const holidays = useMemo(() => holidayDates(commission.holidays ?? [], mode === "mine" ? me.id : undefined), [commission.holidays, mode, me.id]);
  const actionsOn = slotActionsState === "ready";
  const slotsReady = actionsOn && dismissedSlots !== null;
  // Slot ว่าง: เฉพาะแพลตฟอร์มที่ MC เปิดไว้ (supabase/023)
  const open = useMemo(() => (now && slotsReady ? byPlatform(openSlotsFor(me.id, db.schedules, now.abs, new Set()).filter((s) => myPlatforms.includes(s.platform)), pf) : []), [now, slotsReady, me.id, db.schedules, pf, myPlatforms]);

  if (!me.isHost) return null;
  if (!now || !sel || !month) return <div className="ox-skeleton" style={{ height: 420 }} />;

  const shopName = (s: Schedule) => shopsById.get(s.shopId)?.name ?? s.shopName;

  if (slotsOpen) return <>
    <OpenSlots items={open} pf={pf} onPf={choosePf} showPf={myPlatforms.length > 1} nowAbs={now.abs} today={now.today} ready={slotsReady} notReady={actionsOn && dismissedSlots === null}
      onBack={closeSlots} onRefresh={refreshReports} shopName={shopName} />
  </>;

  const dayList = sortByTime(list.filter((s) => s.date === sel));
  const monthList = sortByTime(list.filter((s) => s.date.startsWith(month)));
  const live = (l: Schedule[]) => l.filter((s) => countsAsLive(s, mode, me.id));

  return <div className="ls-sch">
    <header className="ls-sch__head">
      <span className="ls-sch__ico" aria-hidden><Calendar size={26} /></span>
      <div>
        <h1>ตารางไลฟ์</h1>
        <p>{mode === "mine" ? `ตารางของ ${me.nickname || me.name}` : vis.restricted ? "ตารางรวมของทีม · เฉพาะร้านที่คุณมีตารางไลฟ์" : "ตารางรวมของทีม · ทุก MC ทุกร้าน"}</p>
      </div>
    </header>

    <div className="ls-sch__controls">
      {/* 1. ตารางของฉัน / ตารางรวม */}
      <div className="ls-sch-mode" role="tablist" aria-label="เลือกตาราง">
        {(["mine", "team"] as const).map((m) => (
          <button key={m} type="button" role="tab" aria-selected={mode === m} className={mode === m ? "is-on" : ""} onClick={() => mode !== m && setMode(m)}>
            {m === "mine" ? "ตารางของฉัน" : "ตารางรวม"}
          </button>
        ))}
      </div>

      {/* 2. แพลตฟอร์ม (ใช้ร่วมกันทั้งสองโหมด) */}
      {myPlatforms.length > 1 && <PlatformCards value={pf} onChange={choosePf} />}

      {/* 3. ดูเวลาว่าง */}
      <button type="button" className="ls-sch-free" onClick={openSlots}>
        <span className="ls-sch-free__ico" aria-hidden><Time size={24} /></span>
        <span className="ls-sch-free__txt">
          <strong>ดูเวลาว่าง</strong>
          <small>{!slotsReady ? "รอบที่เปิดให้จอง" : open.length ? `มี ${open.length} Slot เปิดให้จอง${pf !== "ALL" ? ` (${PF_LABEL[pf]})` : ""}` : "ยังไม่มี Slot ว่างตอนนี้"}</small>
        </span>
        {slotsReady && open.length > 0 && <span className="ls-sch-free__n ox-num">{open.length}</span>}
        <span className="ls-sch-free__go" aria-hidden><ChevronRight size={20} /></span>
      </button>
    </div>

    {/* 4. ปฏิทิน / รายการ */}
    <div className="ls-sch__bar">
      <div className="ls-sch-view" role="radiogroup" aria-label="รูปแบบการแสดงผล">
        <button type="button" role="radio" aria-checked={view === "calendar"} className={view === "calendar" ? "is-on" : ""} onClick={() => setView("calendar")}><Calendar size={16} />ปฏิทิน</button>
        {mode === "team" && <button type="button" role="radio" aria-checked={view === "grid"} className={view === "grid" ? "is-on" : ""} onClick={() => setView("grid")}><Grid size={16} />ตาราง</button>}
        <button type="button" role="radio" aria-checked={view === "list"} className={view === "list" ? "is-on" : ""} onClick={() => setView("list")}><List size={16} />รายการ</button>
      </div>
      <MonthNav month={month} today={now.today} onMonth={(m) => { setMonth(m); if (!sel.startsWith(m)) setSel(m === now.today.slice(0, 7) ? now.today : `${m}-01`); }} onToday={() => { setMonth(now.today.slice(0, 7)); setSel(now.today); }} />
    </div>

    {view === "grid" ? (
      <MonthOverview readOnly month={month} pool={list} shops={pf === "ALL" ? vis.shops : vis.shopsOf(pf)} shopFilter={[]} hostFilter="ALL" hosts={membersById}
        fromH={0} toH={24} today={now.today} onOpen={setDetail} conflictIds={conflicts.byId} />
    ) : view === "calendar" ? (
      <div className="ls-sch__grid">
        <section className="ls-sch-cal" aria-label={`ปฏิทิน ${fmtMonthName(month)}`}>
          <div className="ls-sch-cal__wd" aria-hidden>{WD.map((d) => <span key={d}>{d}</span>)}</div>
          <div className="ls-sch-cal__days" role="grid">
            {monthCells(month).map((d, i) => {
              if (!d) return <span key={`x${i}`} className="ls-sch-cal__pad" />;
              const mk = marks.get(d);
              const hol = holidays.get(d);
              const n = (mk?.SHOPEE ?? 0) + (mk?.TIKTOK ?? 0);
              return <button key={d} type="button" role="gridcell" aria-selected={d === sel}
                aria-label={`${fmtLong(d)}${n ? ` · ${n} ไลฟ์` : ""}${hol ? ` · วันหยุด ${hol}` : ""}`}
                className={`ls-sch-cal__day${d === sel ? " is-sel" : ""}${d === now.today ? " is-today" : ""}${d < now.today ? " is-past" : ""}${hol ? " is-hol" : ""}`}
                onClick={() => setSel(d)}>
                <span className="ls-sch-cal__n ox-num">{+d.slice(8)}</span>
                <span className="ls-sch-cal__dots" aria-hidden>
                  {mk?.SHOPEE ? <i className="is-shopee" /> : null}
                  {mk?.TIKTOK ? <i className="is-tiktok" /> : null}
                </span>
                {hol && <span className="ls-sch-cal__hol" aria-hidden>หยุด</span>}
              </button>;
            })}
          </div>
          <div className="ls-sch-cal__legend" aria-hidden>
            <span><i className="is-shopee" />Shopee</span><span><i className="is-tiktok" />TikTok</span>
            {holidays.size > 0 && <span><b>หยุด</b>วันหยุดพิเศษ</span>}
          </div>
        </section>

        <section className="ls-sch-day" aria-labelledby="sch-day-h">
          <div className="ls-sch-day__head">
            <h2 id="sch-day-h">{sel === now.today ? "วันนี้ · " : ""}{fmtLong(sel)}</h2>
            <span className="ox-muted ox-xs">{live(dayList).length ? `${sumRounds(live(dayList))} ไลฟ์ · ${fmtHours(live(dayList).reduce((a, s) => a + durationMinutes(s), 0))}` : "ไม่มีไลฟ์"}</span>
          </div>
          {holidays.get(sel) && <p className="ls-sch-day__hol">วันหยุดพิเศษ · {holidays.get(sel)}{mode === "mine" ? " (ไลฟ์วันนี้นับเป็นนอกเวลา)" : ""}</p>}
          {dayList.length === 0 ? <p className="ls-sch-empty">{mode === "mine" ? "วันนี้คุณไม่มีไลฟ์" : "ไม่มีไลฟ์ในวันนี้"}{pf !== "ALL" ? ` บน ${PF_LABEL[pf]}` : ""}</p>
            : mode === "mine" ? <ul className="ls-sch-items">{dayList.map((s) => <Item key={s.id} s={s} nowAbs={now.abs} meId={me.id} mode={mode} actionsOn={actionsOn} shop={shopName(s)} onOpen={setDetail} />)}</ul>
            : <div className="ls-sch-hosts">{groupByHost(dayList).map((g) => {
                const m = membersById.get(g.hostId);
                return <div key={g.hostId} className={`ls-sch-host${g.hostId === me.id ? " is-me" : ""}`}>
                  <div className="ls-sch-host__head">
                    {m ? <Avatar member={m} /> : <span className="ls-sch-host__dot" />}
                    <strong>{m ? m.nickname || m.name : g.hostName}{g.hostId === me.id && <span className="ls-sch-host__me">คุณ</span>}</strong>
                    <span className="ox-muted ox-xs ox-num">{sumRounds(live(g.items))} ไลฟ์</span>
                  </div>
                  <ul className="ls-sch-items">{g.items.map((s) => <Item key={s.id} s={s} nowAbs={now.abs} meId={me.id} mode={mode} actionsOn={actionsOn} shop={shopName(s)} onOpen={setDetail} />)}</ul>
                </div>;
              })}</div>}
        </section>
      </div>
    ) : (
      <MonthList items={monthList} month={month} today={now.today} nowAbs={now.abs} meId={me.id} mode={mode} actionsOn={actionsOn} shopName={shopName} holidays={holidays} onOpen={setDetail} pf={pf} />
    )}

    <p className="ls-sch__classic ls-hide-sm">
      <Link href={urlWith({ classic: "1", slots: null })}>เปิดตารางแบบเดิม (Matrix / สัปดาห์)</Link>
    </p>
    {detail && <EventModal id={detail} readOnly={view === "grid"} onClose={() => setDetail(null)} onOpen={setDetail} />}
  </div>;
}

/* ---------- ชิ้นส่วน ---------- */
function PlatformCards({ value, onChange }: { value: HubPlatform; onChange(p: HubPlatform): void }) {
  return <div className="ls-perf-plat ls-sch-plat" role="radiogroup" aria-label="แพลตฟอร์ม">
    {(["ALL", "SHOPEE", "TIKTOK"] as const).map((k) => (
      <button key={k} type="button" role="radio" aria-checked={value === k} className={`ls-perf-plat__btn is-${k.toLowerCase()}${value === k ? " is-on" : ""}`} onClick={() => onChange(k)}>
        {value === k && <span className="ls-perf-plat__check" aria-hidden><Check size={14} /></span>}
        <span className="ls-perf-plat__ico" aria-hidden>{k === "ALL" ? <Layers size={26} /> : <PlatformMark platform={k} size={28} />}</span>
        <span className="ls-perf-plat__name">{PF_LABEL[k]}</span>
      </button>
    ))}
  </div>;
}

function MonthNav({ month, today, onMonth, onToday }: { month: string; today: string; onMonth(m: string): void; onToday(): void }) {
  return <div className="ls-sch-month">
    <button type="button" className="ls-sch-month__btn" aria-label="เดือนก่อน" onClick={() => onMonth(addMonths(month, -1))}><ChevronLeft size={18} /></button>
    <MonthPicker plain month={month} thisMonth={today.slice(0, 7)} appFrom={null} onPick={onMonth} />
    <button type="button" className="ls-sch-month__btn" aria-label="เดือนถัดไป" onClick={() => onMonth(addMonths(month, 1))}><ChevronRight size={18} /></button>
    {month !== today.slice(0, 7) && <button type="button" className="ls-sch-month__today" onClick={onToday}>วันนี้</button>}
  </div>;
}

function Item({ s, nowAbs, meId, mode, actionsOn, shop, onOpen, showHost }: { s: Schedule; nowAbs: number; meId: string; mode: HubMode; actionsOn: boolean; shop: string; onOpen(id: string): void; showHost?: string }) {
  const chips = chipsOf(s, nowAbs, meId, actionsOn);
  const [a] = absInterval(s);
  const state = !countsAsLive(s, mode, meId) ? "cancelled" : isFinished(s, nowAbs) ? "past" : a <= nowAbs ? "now" : "next";
  return <li>
    <button type="button" className={`ls-sch-item pf-${s.platform} is-${state}`} onClick={() => onOpen(s.id)}>
      <span className="ls-sch-item__time ox-num"><strong>{s.startTime}</strong><small>{s.endTime}</small></span>
      <span className="ls-sch-item__main">
        <span className="ls-sch-item__shop"><PlatformMark platform={s.platform} size={18} /><strong>{shop}</strong></span>
        <span className="ls-sch-item__sub ox-num">{s.platform === "SHOPEE" ? "Shopee" : "TikTok"} · {fmtHours(durationMinutes(s))}{showHost ? ` · ${showHost}` : ""}</span>
        {chips.length > 0 && <span className="ls-sch-item__chips">{chips.map((c) => <span key={c.label} className={`ls-sch-chip is-${c.tone}`}>{c.label}</span>)}</span>}
      </span>
      <ChevronRight size={18} className="ls-sch-item__go" />
    </button>
  </li>;
}

function MonthList({ items, month, today, nowAbs, meId, mode, actionsOn, shopName, holidays, onOpen, pf }: {
  items: Schedule[]; month: string; today: string; nowAbs: number; meId: string; mode: HubMode; actionsOn: boolean;
  shopName(s: Schedule): string; holidays: Map<string, string>; onOpen(id: string): void; pf: HubPlatform;
}) {
  const { membersById } = useStore();
  const [showPast, setShowPast] = useState(false);
  useEffect(() => setShowPast(false), [month]);
  const isNow = month === today.slice(0, 7);
  const past = isNow ? items.filter((s) => s.date < today) : [];
  const shown = isNow && !showPast ? items.filter((s) => s.date >= today) : items;
  const days = [...new Set(shown.map((s) => s.date))];
  const hostName = (s: Schedule) => { const m = membersById.get(s.hostId); return m ? m.nickname || m.name : s.hostName; };
  return <section className="ls-sch-list" aria-label={`รายการไลฟ์ ${fmtMonthName(month)}`}>
    {past.length > 0 && <button type="button" className="ls-sch-list__past" onClick={() => setShowPast((v) => !v)} aria-expanded={showPast}>
      {showPast ? "ซ่อนวันที่ผ่านมา" : `ดูวันที่ผ่านมาในเดือนนี้ (${sumRounds(past)} รอบ)`}
    </button>}
    {days.length === 0 ? <p className="ls-sch-empty">{isNow && past.length ? "ไม่มีไลฟ์ที่เหลือในเดือนนี้" : "ไม่มีไลฟ์ในเดือนนี้"}{pf !== "ALL" ? ` บน ${PF_LABEL[pf]}` : ""}</p>
      : days.map((d) => {
        const l = shown.filter((s) => s.date === d);
        return <div key={d} className={`ls-sch-list__day${d === today ? " is-today" : ""}`}>
          <h3 className="ls-sch-list__date"><span>{d === today ? "วันนี้ · " : ""}{fmtLong(d)}</span>{holidays.get(d) && <span className="ls-sch-list__hol">หยุด · {holidays.get(d)}</span>}<small className="ox-muted ox-num">{sumRounds(l.filter((s) => countsAsLive(s, mode, meId)))} ไลฟ์</small></h3>
          <ul className="ls-sch-items">{l.map((s) => <Item key={s.id} s={s} nowAbs={nowAbs} meId={meId} mode={mode} actionsOn={actionsOn} shop={shopName(s)} onOpen={onOpen} showHost={mode === "team" ? hostName(s) : undefined} />)}</ul>
        </div>;
      })}
  </section>;
}

/* ---------- เวลาว่าง (Slot ที่เปิดให้จอง) ---------- */
function OpenSlots({ items, pf, onPf, showPf, nowAbs, today, ready, notReady, onBack, onRefresh, shopName }: {
  items: Schedule[]; pf: HubPlatform; onPf(p: HubPlatform): void; showPf: boolean; nowAbs: number; today: string; ready: boolean; notReady: boolean;
  onBack(): void; onRefresh(): Promise<void>; shopName(s: Schedule): string;
}) {
  const { db, me } = useStore();
  const { busy, run } = useSlotAction();
  const [f, setF] = useState<SlotDateFilter>({ kind: "ALL" });
  const [ask, setAsk] = useState<Schedule | null>(null);
  const [loading, setLoading] = useState(true);
  // เปิดหน้านี้ = โหลดสถานะล่าสุดก่อน (คนอื่นอาจจองไปแล้ว)
  useEffect(() => { let alive = true; void onRefresh().finally(() => alive && setLoading(false)); return () => { alive = false; }; }, [onRefresh]);
  const months = slotMonths(items);
  const shown = bySlotDate(items, f);
  const days = [...new Set(shown.map((s) => s.date))];
  const tomorrow = addDays(today, 1);
  const chip = (key: string, label: string, on: boolean, val: SlotDateFilter) =>
    <button key={key} type="button" role="radio" aria-checked={on} className={on ? "is-on" : ""} onClick={() => setF(val)}>{label}</button>;
  const askClash = ask ? clashWith(ask, me.id, db.schedules) : null;
  const stillOpen = ask ? items.some((s) => s.id === ask.id) : false;

  return <div className="ls-sch ls-sch-slots">
    <button type="button" className="ls-sch-back" onClick={onBack}><ChevronLeft size={18} />ตารางไลฟ์</button>
    <header className="ls-sch__head">
      <span className="ls-sch__ico" aria-hidden><Time size={26} /></span>
      <div>
        <h1>เวลาว่าง</h1>
        <p>Slot ที่เปิดให้จอง · คนแรกที่กดจองได้รอบ</p>
      </div>
    </header>
    {showPf && <PlatformCards value={pf} onChange={onPf} />}
    {ready && <div className="ls-sch-dates" role="radiogroup" aria-label="เลือกวันที่">
      {chip("all", "ทั้งหมด", f.kind === "ALL", { kind: "ALL" })}
      {chip("today", "วันนี้", f.kind === "DAY" && f.date === today, { kind: "DAY", date: today })}
      {chip("tmr", "พรุ่งนี้", f.kind === "DAY" && f.date === tomorrow, { kind: "DAY", date: tomorrow })}
      {months.map((m) => chip(m, monthShort(m), f.kind === "MONTH" && f.month === m, { kind: "MONTH", month: m }))}
      <label className={`ls-sch-dates__pick${f.kind === "DAY" && f.date !== today && f.date !== tomorrow ? " is-on" : ""}`}>
        <Calendar size={16} /><span>{f.kind === "DAY" && f.date !== today && f.date !== tomorrow ? fmtD(f.date) : "เลือกวัน"}</span>
        <input type="date" aria-label="เลือกวันที่" min={today} value={f.kind === "DAY" ? f.date : ""} onChange={(e) => e.target.value && setF({ kind: "DAY", date: e.target.value })} />
      </label>
    </div>}

    {notReady ? <div className="ox-alert ox-alert--warning ox-xs">ยังไม่ได้เปิดใช้ Slot ว่าง — แอดมินต้องรัน supabase/018-open-slots.sql ก่อน</div>
      : !ready ? <div className="ox-alert ox-alert--warning ox-xs">ยังโหลดสถานะรอบไม่ได้ ลองใหม่อีกครั้ง</div>
      : loading && !items.length ? <div className="ox-skeleton" style={{ height: 160 }} />
      : shown.length === 0 ? <div className="ls-sch-slots__empty">
          <strong>{items.length ? "ไม่มี Slot ว่างในวันที่เลือก" : "ยังไม่มี Slot ว่างตอนนี้"}</strong>
          <span>{items.length ? "ลองเลือก \"ทั้งหมด\" หรือวันอื่น" : `Slot ว่างจะขึ้นที่นี่เมื่อมีรอบที่เปิดให้จอง${pf !== "ALL" ? ` (กำลังดูเฉพาะ ${PF_LABEL[pf]})` : ""}`}</span>
          {f.kind !== "ALL" && items.length > 0 && <Button size="sm" variant="secondary" onClick={() => setF({ kind: "ALL" })}>ดูทั้งหมด</Button>}
        </div>
      : days.map((d) => <div key={d} className="ls-sch-list__day">
          <h3 className="ls-sch-list__date"><span>{d === today ? "วันนี้ · " : d === tomorrow ? "พรุ่งนี้ · " : ""}{fmtLong(d)}</span></h3>
          <ul className="ls-sch-slotlist">{shown.filter((s) => s.date === d).map((s) => {
            const clash = clashWith(s, me.id, db.schedules);
            const startsIn = absInterval(s)[0] - nowAbs;
            return <li key={s.id} className={`ls-sch-slot pf-${s.platform}`}>
              <div className="ls-sch-slot__top">
                <PlatformMark platform={s.platform} size={30} />
                <span className="ls-sch-slot__main">
                  <strong>{shopName(s)}</strong>
                  <small className="ox-num">{s.platform === "SHOPEE" ? "Shopee" : "TikTok"} · {s.startTime}–{s.endTime} · {fmtHours(durationMinutes(s))}</small>
                </span>
                <span className="ls-sch-chip is-open">เปิดจอง</span>
              </div>
              {startsIn < 240 && <p className="ls-sch-slot__soon">เริ่มในอีก {startsIn < 60 ? `${startsIn} นาที` : fmtHours(startsIn)}</p>}
              {clash && <p className="ls-sch-slot__clash">เวลาชนกับรอบ {clash.startTime}–{clash.endTime} ของคุณ จองไม่ได้</p>}
              <Button size="sm" variant="primary" className="ls-sch-slot__book" disabled={busy || !!clash} onClick={() => setAsk(s)}>จอง Slot นี้</Button>
            </li>;
          })}</ul>
        </div>)}

    {ask && <Modal title="จอง Slot ว่าง" onClose={() => setAsk(null)} foot={<>
      <Button variant="ghost" disabled={busy} onClick={() => setAsk(null)}>ปิด</Button>
      <Button variant="primary" disabled={busy || !!askClash || !stillOpen} onClick={async () => { await run(ask, "BOOK", { clash: !!askClash }, "จองแล้ว รอบนี้อยู่ในตารางของคุณ"); setAsk(null); }}>{busy ? "กำลังจอง…" : "ยืนยันจอง"}</Button>
    </>}>
      <SlotSummary s={ask} />
      {!stillOpen ? <p className="ls-sch-slot__clash">Slot นี้ไม่ว่างแล้ว (มีคนจองไปก่อน) — รายการอัปเดตแล้ว</p>
        : <p className="ox-xs ox-muted">จองแล้วรอบนี้เป็นของคุณทันที · ยกเลิกเองไม่ได้ ถ้าไลฟ์ไม่ได้ต้องแจ้งแอดมิน · อย่าลืมกด “ยืนยันพร้อมไลฟ์” ก่อนเริ่ม</p>}
    </Modal>}
  </div>;
}
