"use client";
// หน้าแรก MC (มือถือ) — เรียงตามสเปก: ทักทาย → สรุปงานวันนี้ → ไลฟ์ถัดไป → ไลฟ์ล่าสุด → ประกาศ
// ข้อมูลทั้งหมดมาจากตารางจริงของบัญชีที่ล็อกอิน (prop `mine`) · ส่วนที่หลังบ้านยังไม่รองรับแสดงเป็น Coming Soon ไม่มี action ปลอม
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { useLang } from "@/lib/i18n";
import { useMobileNavMode } from "./MobileNavMode";
import { Avatar, PlatformMark } from "./ui";
import { CalendarDaysOutline, MegaphoneOutline } from "./MobileNavIcons";
import { CheckCircle, ChevronRight, Time, Video } from "./icons";
import { mcHomeOverview, countdownText, RECENT_LIMIT } from "@/lib/mc-home";
import { pendingAcks, type Announcement } from "@/lib/announcements";
import { AnnouncementCard, AnnouncementModal, useAnnouncements } from "./Announcements";
import { absInterval, dayIndex, durationMinutes, fmtD, fmtHours, fmtLong, nowBangkokMinutes, todayBangkok } from "@/lib/time";
import type { Schedule } from "@/lib/types";

const pfName = (p: string) => (p === "SHOPEE" ? "Shopee" : "TikTok");
const ANN_LIMIT = 3;

export function MCHomeMobile({ mine, onOpen }: { mine: Schedule[]; onOpen(id: string): void }) {
  const { me, isAdmin, shopsById } = useStore();
  const { t } = useLang();
  const { setMode } = useMobileNavMode();
  const router = useRouter();
  const [clock, setClock] = useState<Date | null>(null);
  const ann = useAnnouncements();
  const pending = useMemo(() => pendingAcks(ann.items), [ann.items]);
  const [openAnn, setOpenAnn] = useState<Announcement | null>(null);
  useEffect(() => {
    const tick = () => setClock(new Date());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);
  const today = clock ? todayBangkok(clock) : null;
  const nowAbs = clock && today ? dayIndex(today) * 1440 + nowBangkokMinutes(clock) : null;
  const view = useMemo(() => today && nowAbs !== null ? mcHomeOverview(mine, today, nowAbs) : null, [mine, today, nowAbs]);
  const shopName = (slot: Schedule) => shopsById.get(slot.shopId)?.name ?? slot.shopName;
  const shops = useMemo(() => [...new Set(mine.map((slot) => shopsById.get(slot.shopId)?.name ?? slot.shopName).filter(Boolean))], [mine, shopsById]);
  const personalSchedule = "/schedule/me?view=all";
  const dateSchedule = today ? `${personalSchedule}&date=${today}` : personalSchedule;
  const next = view?.next;
  const countdownSeconds = next && clock && nowAbs !== null ? (absInterval(next)[0] - nowAbs) * 60 - clock.getUTCSeconds() : null;
  const units = { day: t("วัน", "d"), hour: t("ชม.", "h") };
  const dayLabel = (date: string) => (date === today ? t("วันนี้", "Today") : fmtD(date));

  return <div className="ls-mc-home" aria-label={t("หน้าแรก MC", "MC home")}>
    {/* 1. ทักทาย */}
    <header className="ls-mc-home__hello">
      <Avatar member={me} large />
      <div className="ls-mc-home__identity">
        <h1>{t("สวัสดี", "Hello")}, {me.nickname || me.name} <span aria-hidden>👋</span></h1>
        <p className="ls-mc-home__role"><span className="ls-mc-home__role-tag">MC</span>{shops.length > 0 && <span className="ls-mc-home__shops">{shops.join(" · ")}</span>}</p>
        {today && <p className="ls-mc-home__date"><CalendarDaysOutline size={15} />{fmtLong(today)}</p>}
      </div>
      {isAdmin && me.isHost && <button type="button" className="ls-mc-home__admin" onClick={() => { setMode("admin"); router.push("/"); }}>Admin</button>}
    </header>

    {!view || !today || nowAbs === null ? <div className="ox-skeleton" style={{ height: 220 }} /> : <>
      {/* 2. สรุปงานวันนี้ */}
      <section className="ls-mc-card ls-mc-home__summary" aria-labelledby="mc-summary-h">
        <div className="ls-mc-home__section-head">
          <h2 id="mc-summary-h"><CalendarDaysOutline size={20} />{t("สรุปงานวันนี้", "Today's summary")}</h2>
          <Link href={dateSchedule}>{t("ดูตารางวันนี้", "View today")}<ChevronRight size={16} /></Link>
        </div>
        <div className="ls-mc-home__stats">
          <div className="is-total"><span className="ls-mc-home__stat-label"><Video size={16} />{t("ไลฟ์วันนี้", "Today")}</span><strong>{view.total}</strong></div>
          <div className="is-done"><span className="ls-mc-home__stat-label"><CheckCircle size={16} />{t("เสร็จแล้ว", "Done")}</span><strong>{view.completed}</strong></div>
          <div className="is-waiting"><span className="ls-mc-home__stat-label"><Time size={16} />{t("รอเริ่ม", "Upcoming")}</span><strong>{view.waiting}</strong></div>
        </div>
      </section>

      {/* 3. ไลฟ์ถัดไป */}
      <section className="ls-mc-home__next" aria-labelledby="mc-next-h">
        <div className="ls-mc-home__next-head">
          <h2 id="mc-next-h"><Video size={21} />{t("ไลฟ์ถัดไป", "Next live")}</h2>
          {countdownSeconds !== null && <span className="ls-mc-home__countdown" aria-live="off"><Time size={15} />{t("เริ่มใน", "Starts in")} {countdownText(countdownSeconds, units)}</span>}
        </div>
        {next ? <div className="ls-mc-home__next-body">
          <button type="button" className="ls-mc-home__next-shop" onClick={() => onOpen(next.id)} aria-label={t(`ดูรายละเอียด ${shopName(next)}`, `Open ${shopName(next)}`)}>
            <PlatformMark platform={next.platform} size={40} />
            <span><strong>{shopName(next)}</strong><small>{pfName(next.platform)}</small></span>
            <ChevronRight size={18} />
          </button>
          <dl className="ls-mc-home__next-facts">
            <div><dt><CalendarDaysOutline size={15} />{t("วันที่", "Date")}</dt><dd>{next.date === today ? `${t("วันนี้", "Today")} · ${fmtD(next.date)}` : fmtD(next.date)}</dd></div>
            <div><dt><Time size={15} />{t("เวลา", "Time")}</dt><dd className="ox-num">{next.startTime} – {next.endTime}</dd></div>
            <div><dt><Video size={15} />{t("ระยะเวลา", "Duration")}</dt><dd>{fmtHours(durationMinutes(next))}</dd></div>
            <div><dt><CheckCircle size={15} />{t("สถานะยืนยัน", "Confirmation")}</dt><dd><span className="ls-mc-home__soon-tag">{t("ยังไม่เปิดใช้", "Not available yet")}</span></dd></div>
          </dl>
          <div className="ls-mc-home__next-actions">
            <button type="button" disabled>{t("ยืนยันพร้อมไลฟ์", "Confirm ready")}<small>Coming Soon</small></button>
            <button type="button" disabled>{t("แจ้งมาสาย / หมายเหตุ", "Running late / note")}<small>Coming Soon</small></button>
          </div>
        </div> : <div className="ls-mc-home__next-empty">
          <Video size={26} />
          <strong>{t("ยังไม่มีไลฟ์ถัดไป", "No upcoming live")}</strong>
          <span>{t("เมื่อมีตารางใหม่ จะแสดงที่นี่", "New schedules will show up here")}</span>
        </div>}
      </section>

      {/* 4. ไลฟ์ล่าสุด */}
      <section className="ls-mc-card ls-mc-home__recent" aria-labelledby="mc-recent-h">
        <div className="ls-mc-home__section-head">
          <div>
            <h2 id="mc-recent-h"><Video size={20} />{t("ไลฟ์ล่าสุด", "Recent lives")}</h2>
            <p className="ls-mc-home__sub">{t(`${RECENT_LIMIT} รอบล่าสุดที่เสร็จสิ้น`, `Last ${RECENT_LIMIT} completed`)}</p>
          </div>
          <Link href={`${personalSchedule}#board`}>{t("ดูทั้งหมด", "View all")}<ChevronRight size={16} /></Link>
        </div>
        {view.recent.length === 0 ? <p className="ls-mc-home__empty">{t("ยังไม่มีประวัติไลฟ์", "No live history yet")}</p> : <ul className="ls-mc-recent">
          {view.recent.map((slot) => <li key={slot.id}>
            <button type="button" className="ls-mc-recent__card" onClick={() => onOpen(slot.id)} aria-label={t(`ดูรายละเอียด ${fmtD(slot.date)} ${slot.startTime} ${shopName(slot)}`, `Open ${fmtD(slot.date)} ${slot.startTime} ${shopName(slot)}`)}>
              <span className={`ls-mc-recent__pf is-${slot.platform.toLowerCase()}`}><PlatformMark platform={slot.platform} size={26} /><span>{pfName(slot.platform)}</span></span>
              <span className="ls-mc-recent__info">
                <span className="ls-mc-recent__date">{dayLabel(slot.date)}</span>
                <strong className="ls-mc-recent__shop">{shopName(slot)}</strong>
              </span>
              <span className="ls-mc-recent__side">
                <span className="ls-mc-recent__time ox-num"><Time size={14} />{slot.startTime}–{slot.endTime}</span>
                <span className="ls-mc-recent__badge"><CheckCircle size={13} />{t("เสร็จแล้ว", "Done")}</span>
              </span>
            </button>
          </li>)}
        </ul>}
      </section>

      {/* 5. ประกาศที่ยังไม่รับทราบ (supabase/012-announcements.sql) — เปิดอ่านไม่ถือว่ารับทราบ ต้องกดปุ่มรับทราบ */}
      <section className="ls-mc-card ls-mc-home__announcements" aria-labelledby="mc-ann-h">
        <div className="ls-mc-home__section-head">
          <h2 id="mc-ann-h"><MegaphoneOutline size={20} />{t("ประกาศ", "Announcements")}
            {ann.unacked > 0 && <span className="ls-mc-home__count" aria-label={t(`ยังไม่รับทราบ ${ann.unacked} ประกาศ`, `${ann.unacked} to acknowledge`)}>{ann.unacked}</span>}</h2>
          <Link href="/announcements">{t("ดูทั้งหมด", "View all")}<ChevronRight size={16} /></Link>
        </div>
        {ann.state === "loading" ? <div className="ox-skeleton" style={{ height: 96 }} />
          : ann.state === "not_ready" ? <div className="ls-mc-home__ann-empty">
            <MegaphoneOutline size={26} />
            <strong>{t("ระบบประกาศกำลังจะเปิดใช้งาน", "Announcements are coming soon")}</strong>
            <span>{t("ประกาศที่ต้องกดรับทราบจะแสดงที่นี่", "Announcements to acknowledge will show up here")}</span>
            <span className="ls-mc-home__soon-tag">Coming Soon</span>
          </div>
          : ann.state === "error" ? <div className="ox-alert ox-alert--danger" role="alert">{ann.error} <button type="button" className="ox-btn ox-btn--secondary ox-btn--sm" onClick={() => void ann.reload()}>{t("โหลดใหม่", "Retry")}</button></div>
          : pending.length === 0 ? <div className="ls-mc-home__ann-empty">
            <CheckCircle size={26} />
            <strong>{t("รับทราบครบทุกประกาศแล้ว", "You're all caught up")}</strong>
            <span>{t("ดูประกาศย้อนหลังได้ที่ “ดูทั้งหมด”", "See past announcements in “View all”")}</span>
          </div>
          : <div className="ls-mc-home__ann-list">
            {pending.slice(0, ANN_LIMIT).map((a) => <AnnouncementCard key={a.id} a={a} onOpen={() => setOpenAnn(a)} />)}
            {pending.length > ANN_LIMIT && <Link className="ls-mc-home__ann-more" href="/announcements">{t(`ยังไม่รับทราบอีก ${pending.length - ANN_LIMIT} ประกาศ`, `${pending.length - ANN_LIMIT} more to acknowledge`)}<ChevronRight size={16} /></Link>}
          </div>}
      </section>
      {openAnn && <AnnouncementModal a={openAnn} onClose={() => setOpenAnn(null)} onChanged={() => void ann.reload()} />}
    </>}
  </div>;
}
