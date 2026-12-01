"use client";
// ตารางไลฟ์ของฉัน — ภาพรวมวันนี้ (ทักทาย · KPI · ตารางวันนี้ · สัปดาห์นี้) แล้วตามด้วยตารางเต็ม (Matrix / Calendar / รายการ)
import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useStore } from "@/lib/store";
import { ScheduleBoard, EventModal } from "@/components/ScheduleBoard";
import { EmptyState, PlatformBadge, PlatformMark } from "@/components/ui";
import { Calendar as CalendarIco, CheckCircle, ChevronRight, Error as ErrorIcon, Time, Video } from "@/components/icons";
import { STATUS_LABEL, type Schedule } from "@/lib/types";
import { needsReport } from "@/lib/live-report";
import { MySalesCard } from "@/components/LiveReport";
import { absInterval, addDays, dayIndex, durationMinutes, fmtD, fmtHours, fmtLong, nowBangkokMinutes, startOfWeek, todayBangkok } from "@/lib/time";

const pfName = (p: string) => (p === "SHOPEE" ? "Shopee" : "TikTok");

function greeting(min: number) {
  if (min < 12 * 60) return "สวัสดีตอนเช้า";
  if (min < 17 * 60) return "สวัสดีตอนบ่าย";
  return "สวัสดีตอนเย็น";
}

function MyPage() {
  const { me, db, shopsById, conflicts, reportsState } = useStore();
  const q = useSearchParams();
  const date = q.get("date") ?? undefined, open = q.get("open") ?? undefined;
  const base = useCallback((s: Schedule) => s.hostId === me.id, [me.id]);
  const [now, setNow] = useState<{ today: string; min: number } | null>(null);
  useEffect(() => { const f = () => setNow({ today: todayBangkok(), min: nowBangkokMinutes() }); f(); const id = setInterval(f, 60_000); return () => clearInterval(id); }, []);
  const [detail, setDetail] = useState<string | null>(null);
  const [editFirst, setEditFirst] = useState(false);

  const mine = useMemo(() => db.schedules.filter((s) => s.hostId === me.id).sort((a, b) => absInterval(a)[0] - absInterval(b)[0]), [db.schedules, me.id]);
  const view = useMemo(() => {
    if (!now) return null;
    const live = mine.filter((s) => s.status !== "CANCELLED");
    const nowAbs = dayIndex(now.today) * 1440 + now.min;
    const todayList = mine.filter((s) => s.date === now.today);
    const weekStart = startOfWeek(now.today), weekEnd = addDays(weekStart, 7);
    const weekMin = live.filter((s) => s.date >= weekStart && s.date < weekEnd).reduce((a, s) => a + durationMinutes(s), 0);
    const next = live.find((s) => absInterval(s)[1] > nowAbs);
    const upcoming = Array.from({ length: 6 }, (_, i) => addDays(now.today, i + 1)).map((d) => {
      const l = live.filter((s) => s.date === d);
      return { date: d, count: l.length, minutes: l.reduce((a, s) => a + durationMinutes(s), 0) };
    });
    const doneToday = todayList.filter((s) => s.status !== "CANCELLED" && absInterval(s)[1] <= nowAbs).length;
    // รอบที่จบแล้วใน 7 วันล่าสุดแต่ยังไม่บันทึกยอด (เรียงล่าสุดก่อน)
    const weekAgo = addDays(now.today, -7);
    const pending = reportsState === "ready" ? mine.filter((s) => s.date >= weekAgo && needsReport(s, nowAbs)).reverse() : [];
    return { nowAbs, todayList, todayLive: todayList.filter((s) => s.status !== "CANCELLED").length, doneToday, weekMin, next, upcoming, pending };
  }, [mine, now, reportsState]);

  const name = me.nickname || me.name;
  return (
    <div className="ls-me-wrap">
      <div className="ls-hello">
        <div className="ls-hello__text">
          <h1 className="ls-hello__h">{now ? greeting(now.min) : "สวัสดี"}, {name} <span aria-hidden>👋</span></h1>
          <p className="ox-muted">{me.isHost ? "นี่คือตารางไลฟ์ของคุณวันนี้" : "บัญชีนี้ไม่ได้ตั้งเป็น Host จึงไม่มีตารางไลฟ์ส่วนตัว"}</p>
        </div>
        <LiveIllustration />
        <Link href="/schedule/team" className="ox-btn ox-btn--secondary ls-hide-sm">ดูตารางไลฟ์ทีม<ChevronRight size={16} /></Link>
      </div>

      {!me.isHost ? (
        <EmptyState title="ยังไม่มีตารางไลฟ์ส่วนตัว" action={<Link className="ox-btn ox-btn--primary" href="/schedule/team">ไปที่ตารางไลฟ์ทีม</Link>}>ดูตารางของทุกคนได้ที่ “ตารางไลฟ์ทีม”</EmptyState>
      ) : !view ? (
        <div className="ox-skeleton" style={{ height: 160 }} />
      ) : (
        <>
          <div className="ls-hello-kpis">
            <div className={`ox-kpi${view.todayLive ? " is-highlight" : ""}`}>
              <div className="ox-kpi__label"><Video size={18} className="ls-kpi-ico is-live" />ไลฟ์วันนี้</div>
              <div className="ox-kpi__value">{view.todayLive}</div>
              <div className="ox-kpi__delta">{view.todayLive
                ? <span className="ls-pills">
                    <span className={`ls-pill-ok${view.doneToday ? "" : " is-zero"}`}><CheckCircle size={14} />เสร็จแล้ว <b className="ox-num">{view.doneToday}</b></span>
                    <span className={`ls-pill-left${view.todayLive - view.doneToday ? "" : " is-zero"}`}><Time size={14} />คงเหลือ <b className="ox-num">{view.todayLive - view.doneToday}</b></span>
                  </span>
                : "ไม่มีไลฟ์วันนี้"}</div>
            </div>
            <div className="ox-kpi">
              <div className="ox-kpi__label"><Time size={18} className="ls-kpi-ico" />ชั่วโมงไลฟ์</div>
              <div className="ox-kpi__value ox-num" title={fmtHours(view.weekMin)}>{(view.weekMin / 60).toLocaleString("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}<small className="ls-unit"> ชม.</small></div>
              <div className="ox-kpi__delta">สัปดาห์นี้ (จ.–อา.)</div>
            </div>
            <div className="ox-kpi">
              <div className="ox-kpi__label"><CalendarIco size={18} className="ls-kpi-ico" />{view.next && absInterval(view.next)[0] <= view.nowAbs ? "กำลังไลฟ์" : "ไลฟ์ถัดไป"}</div>
              <div className="ox-kpi__value">{view.next ? view.next.startTime : "—"}</div>
              <div className="ox-kpi__delta ls-next-shop">
                {view.next ? <><PlatformMark platform={view.next.platform} size={16} /><span>{view.next.date !== now!.today && `${fmtD(view.next.date)} · `}{pfName(view.next.platform)} · {shopsById.get(view.next.shopId)?.name ?? view.next.shopName}</span></> : "ไม่มีไลฟ์ที่กำลังจะถึง"}
              </div>
            </div>
          </div>

          <MySalesCard mine={mine} today={now!.today} />

          {view.pending.length > 0 && (
            <div className="ox-alert ox-alert--warning ls-me-pending" role="status">
              <span>มี <strong className="ox-num">{view.pending.length}</strong> รอบที่ไลฟ์จบแล้วแต่ยังไม่บันทึกยอดขาย (7 วันล่าสุด)</span>
              <button type="button" className="ox-btn ox-btn--primary ox-btn--sm" onClick={() => { setEditFirst(true); setDetail(view.pending[0].id); }}>
                บันทึกรอบ {fmtD(view.pending[0].date)} {view.pending[0].startTime}
              </button>
            </div>
          )}

          <section className="ox-card ls-today ls-hide-sm" aria-labelledby="today-h">
            <div className="ls-today__head"><h2 id="today-h">ตารางวันนี้</h2><span className="ox-muted">{fmtLong(now!.today)}</span></div>
            {view.todayList.length === 0 ? (
              <p className="ox-muted ls-today__empty">วันนี้ไม่มีไลฟ์ — ดูวันถัดไปได้ที่ “สัปดาห์นี้” ด้านล่าง</p>
            ) : (
              <ol className="ls-timeline">
                {view.todayList.map((s) => {
                  const [a, b] = absInterval(s);
                  const state = s.status === "CANCELLED" ? "cancelled" : b <= view.nowAbs ? "past" : a <= view.nowAbs ? "now" : "next";
                  const shop = shopsById.get(s.shopId)?.name ?? s.shopName;
                  const conflict = conflicts.byId.has(s.id);
                  return (
                    <li key={s.id} className={`ls-timeline__row is-${state}`}>
                      <span className="ls-timeline__time ox-num">{s.startTime}</span>
                      <button type="button" className={`ls-timeline__card pf-${s.platform}${conflict ? " is-conflict" : ""}`} onClick={() => setDetail(s.id)}>
                        <span className="ls-timeline__main">
                          <span className="ls-timeline__title">{pfName(s.platform)} · {shop}</span>
                          <span className="ls-timeline__sub ox-num">{s.startTime} – {s.endTime} · {me.nickname || me.name} · {fmtHours(durationMinutes(s))}</span>
                        </span>
                        <span className="ls-timeline__side">
                          <PlatformBadge platform={s.platform} />
                          {state === "now" ? <span className="ox-badge ox-badge--danger">กำลังไลฟ์</span>
                            : state === "past" || s.status === "CANCELLED" ? <span className="ox-badge">{s.status === "CANCELLED" ? STATUS_LABEL.CANCELLED : "เสร็จแล้ว"}</span> : null}
                          {conflict && <span className="ox-badge ox-badge--danger"><ErrorIcon size={12} />เวลาซ้อน</span>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <section className="ox-card ls-upcoming ls-hide-sm" aria-labelledby="up-h">
            <div className="ls-today__head"><h2 id="up-h">สัปดาห์นี้</h2><span className="ox-muted ox-xs">6 วันถัดไป · กดเพื่อดูตารางวันนั้น</span></div>
            <ul>
              {view.upcoming.map((d) => (
                <li key={d.date}>
                  <Link href={`/schedule/me?date=${d.date}#board`} className={d.count ? undefined : "is-empty"}>
                    <span className="ls-upcoming__d">{fmtLong(d.date).replace(/ \d{4}$/, "")}</span>
                    <strong className="ox-num">{d.count ? `${d.count} ไลฟ์` : "ว่าง"}</strong>
                    {d.count > 0 && <span className="ox-muted ox-xs ox-num">{fmtHours(d.minutes)}</span>}
                    <ChevronRight size={16} className="ls-upcoming__go" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <section id="board" className="ox-stack" aria-labelledby="board-h" style={{ scrollMarginTop: 90 }}>
            <h2 id="board-h" className="ls-section-h"><span className="ls-hide-sm">ตารางทั้งหมดของฉัน</span><span className="ls-show-sm">ปฏิทินไลฟ์ของฉัน</span></h2>
            <ScheduleBoard key={`me-${me.id}-${date}-${open}`} pageKey="me" base={base} hostScope="page" defaultView="calendar" mobileViews={["calendar", "list"]} hideConflicts hideHostStat forceMobile initialDate={date} initialOpen={open} show={{ platform: true, shop: true }} />
          </section>
        </>
      )}
      {detail && <EventModal id={detail} startEditing={editFirst} onClose={() => { setDetail(null); setEditFirst(false); }} onOpen={(id) => { setEditFirst(false); setDetail(id); }} />}
    </div>
  );
}

/** ภาพประกอบเล็ก ๆ (ปฏิทิน + ปุ่มเล่น) สื่อถึงการไลฟ์ — ตกแต่งเท่านั้น ไม่แย่งความสำคัญจากข้อมูล */
function LiveIllustration() {
  return (
    <svg className="ls-hello__art" viewBox="0 0 140 120" aria-hidden focusable="false">
      <path d="M14 46l14-6M10 62h14" stroke="#e1122d" strokeWidth="6" strokeLinecap="round" opacity=".75" />
      <g transform="rotate(8 86 64)">
        <rect x="44" y="24" width="84" height="80" rx="16" fill="#fff" />
        <rect x="44" y="24" width="84" height="80" rx="16" fill="none" stroke="#f3c6cb" strokeWidth="2" />
        <path d="M44 40a16 16 0 0 1 16-16h52a16 16 0 0 1 16 16v8H44z" fill="#e1122d" />
        <rect x="64" y="14" width="8" height="20" rx="4" fill="#c4c9d2" />
        <rect x="100" y="14" width="8" height="20" rx="4" fill="#c4c9d2" />
        <path d="M80 62v24l20-12z" fill="#e1122d" stroke="#e1122d" strokeWidth="6" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

export default function MySchedulePage() {
  return <Suspense fallback={<div className="ox-skeleton" style={{ height: 400 }} />}><MyPage /></Suspense>;
}
