"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { useMobileNavMode } from "./MobileNavMode";
import { Avatar, PlatformMark } from "./ui";
import { MySalesCard } from "./LiveReport";
import { CalendarDaysOutline, MegaphoneOutline } from "./MobileNavIcons";
import { CheckCircle, ChevronRight, Error as ErrorIcon, Time, Video } from "./icons";
import { mcHomeOverview, countdownText } from "@/lib/mc-home";
import { absInterval, dayIndex, durationMinutes, fmtD, fmtHours, fmtLong, nowBangkokMinutes, todayBangkok } from "@/lib/time";
import type { Schedule } from "@/lib/types";

export function MCHomeMobile({ mine, onOpen }: { mine: Schedule[]; onOpen(id: string): void }) {
  const { me, isAdmin, shopsById } = useStore();
  const { setMode } = useMobileNavMode();
  const router = useRouter();
  const [clock, setClock] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setClock(new Date());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);
  const today = clock ? todayBangkok(clock) : null;
  const nowAbs = clock && today ? dayIndex(today) * 1440 + nowBangkokMinutes(clock) : null;
  const view = useMemo(() => today && nowAbs !== null ? mcHomeOverview(mine, today, nowAbs) : null, [mine, today, nowAbs]);
  const shops = useMemo(() => [...new Set(mine.map((slot) => shopsById.get(slot.shopId)?.name ?? slot.shopName).filter(Boolean))], [mine, shopsById]);
  const personalSchedule = `/schedule/team?host=${encodeURIComponent(me.id)}`;
  const dateSchedule = today ? `${personalSchedule}&date=${today}` : personalSchedule;
  const next = view?.next;
  const countdownSeconds = next && clock && nowAbs !== null ? (absInterval(next)[0] - nowAbs) * 60 - clock.getUTCSeconds() : null;
  const shopName = (slot: Schedule) => shopsById.get(slot.shopId)?.name ?? slot.shopName;

  return <div className="ls-mc-home" aria-label="หน้าแรก MC">
    <header className="ls-mc-home__hello">
      <Avatar member={me} large />
      <div className="ls-mc-home__identity">
        <h1>สวัสดี, {me.nickname || me.name} <span aria-hidden>👋</span></h1>
        {shops.length > 0 && <p>MC · {shops.join(" / ")}</p>}
        {today && <p className="ls-mc-home__date"><CalendarDaysOutline size={15} />{fmtLong(today)}</p>}
      </div>
      {isAdmin && me.isHost && <button type="button" className="ls-mc-home__admin" onClick={() => { setMode("admin"); router.push("/"); }}>Admin</button>}
    </header>

    {!view || !today || nowAbs === null ? <div className="ox-skeleton" style={{ height: 220 }} /> : <>
      <section className="ls-mc-card ls-mc-home__summary" aria-labelledby="mc-summary-h">
        <div className="ls-mc-home__section-head"><h2 id="mc-summary-h"><CalendarDaysOutline size={20} />สรุปงานวันนี้</h2><Link href={dateSchedule}>ดูตารางวันนี้<ChevronRight size={16} /></Link></div>
        <div className="ls-mc-home__stats">
          <div className="is-total"><Video size={19} /><strong>{view.total}</strong><span>ไลฟ์วันนี้</span></div>
          <div className="is-done"><CheckCircle size={19} /><strong>{view.completed}</strong><span>เสร็จแล้ว</span></div>
          <div className="is-waiting"><Time size={19} /><strong>{view.waiting}</strong><span>รอเริ่ม</span></div>
        </div>
      </section>

      <section className="ls-mc-home__next" aria-labelledby="mc-next-h">
        <div className="ls-mc-home__next-head"><h2 id="mc-next-h"><Video size={21} />ไลฟ์ถัดไป</h2>{countdownSeconds !== null && <span className="ls-mc-home__countdown"><Time size={15} />เริ่มใน {countdownText(countdownSeconds)}</span>}</div>
        {next ? <div className="ls-mc-home__next-body">
          <div className="ls-mc-home__next-shop"><PlatformMark platform={next.platform} size={34} /><div><strong>{shopName(next)}</strong><span>{next.platform === "SHOPEE" ? "Shopee" : "TikTok"}</span></div></div>
          <p><CalendarDaysOutline size={16} />{next.date === today ? "วันนี้" : fmtD(next.date)} · {next.startTime}–{next.endTime} ({fmtHours(durationMinutes(next))})</p>
          <span className="ls-mc-home__status">สถานะยืนยัน: ยังไม่เปิดใช้</span>
          <div className="ls-mc-home__next-actions">
            <button type="button" disabled>ยืนยันพร้อมไลฟ์ <small>Coming Soon</small></button>
            <button type="button" disabled>แจ้งมาสาย / หมายเหตุ <small>Coming Soon</small></button>
          </div>
        </div> : <div className="ls-mc-home__next-empty">ยังไม่มีไลฟ์ถัดไป</div>}
      </section>

      <section className="ls-mc-card ls-mc-home__announcements" aria-labelledby="mc-ann-h">
        <div className="ls-mc-home__section-head"><h2 id="mc-ann-h"><MegaphoneOutline size={21} />ประกาศล่าสุด</h2><Link href="/announcements">ดูทั้งหมด<ChevronRight size={16} /></Link></div>
        <p>ยังไม่มีประกาศ</p>
      </section>

      <section className="ls-mc-card ls-mc-home__today" aria-labelledby="mc-today-h">
        <div className="ls-mc-home__section-head"><h2 id="mc-today-h"><CalendarDaysOutline size={21} />ตารางไลฟ์วันนี้</h2><span>{view.today.length} รายการ</span></div>
        {view.today.length === 0 ? <p className="ls-mc-home__empty">วันนี้ยังไม่มีตารางไลฟ์</p> : <ol>
          {view.today.map((slot) => {
            const [start, end] = absInterval(slot);
            const cancelled = slot.status === "CANCELLED" || slot.report?.status === "CANCELLED";
            const state = cancelled ? "ยกเลิก" : end <= nowAbs ? "เสร็จแล้ว" : start <= nowAbs ? "กำลังไลฟ์" : "รอเริ่ม";
            return <li key={slot.id}><button type="button" onClick={() => onOpen(slot.id)} aria-label={`ดูรายละเอียด ${slot.startTime} ${shopName(slot)}`}>
              <span className="ls-mc-home__slot-time">{slot.startTime}<small>{slot.endTime}</small></span>
              <PlatformMark platform={slot.platform} size={25} />
              <span className="ls-mc-home__slot-name">{shopName(slot)}<small>{slot.platform === "SHOPEE" ? "Shopee" : "TikTok"}</small></span>
              <span className={`ls-mc-home__slot-state is-${cancelled ? "cancelled" : end <= nowAbs ? "done" : start <= nowAbs ? "live" : "waiting"}`}>{state}</span>
              <ChevronRight size={16} />
            </button></li>;
          })}
        </ol>}
      </section>

      <section className="ls-mc-card ls-mc-home__quick" aria-labelledby="mc-quick-h">
        <div className="ls-mc-home__section-head"><h2 id="mc-quick-h"><Video size={21} />ทางลัด</h2></div>
        <div className="ls-mc-home__quick-grid">
          <button type="button" disabled>จอง Slot ว่าง<small>Coming Soon</small></button>
          <button type="button" disabled>ส่งต่อ Slot<small>Coming Soon</small></button>
          <button type="button" disabled>Re-live<small>Coming Soon</small></button>
          <Link href="/feedback"><ErrorIcon size={20} />แจ้งปัญหา</Link>
        </div>
      </section>
      <MySalesCard mine={mine} today={today} />
    </>}
  </div>;
}
