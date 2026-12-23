"use client";
// หน้าหลักแอดมิน — ภาพรวมการไลฟ์วันนี้ (ศูนย์ควบคุม)
// ข้อมูลจริงทั้งหมดจาก Store เดิม (ตารางจากชีต + บันทึกผล + Conflict) · คำนวณตามเวลา Asia/Bangkok · อัปเดตทุก 30 วินาที
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useStore } from "@/lib/store";
import { homeOverview, elapsedText } from "@/lib/home";
import { conflictKey, REASON_LABEL, type ConflictReason } from "@/lib/conflicts";
import { dayIndex, nowBangkokMinutes, todayBangkok } from "@/lib/time";
import { fmtLongIn, useLang } from "@/lib/i18n";
import { PLATFORMS, platformByCode, type PlatformCode, type Schedule } from "@/lib/types";
import { Avatar, KpiCard, PageHead, PlatformMark } from "./ui";
import { EventModal } from "./ScheduleBoard";
import { useSystemStatus } from "./AppShell";
import { Calendar, CheckCircle, ChevronRight, Error as ErrorIcon, Group, InfoCircle, Layers, Live, OnAir, Store as StoreIcon, Swap, Sync, Time, Video } from "./icons";
import { coverOf } from "@/lib/slot-actions";

function useNow() {
  const read = () => { const today = todayBangkok(); return { today, nowAbs: dayIndex(today) * 1440 + nowBangkokMinutes() }; };
  const [now, setNow] = useState(read);
  useEffect(() => { const id = setInterval(() => setNow(read()), 30_000); return () => clearInterval(id); }, []);
  return now;
}

const SHOW = 6;
const REASON_EN: Record<ConflictReason, string> = { HOST: "Same MC, overlapping times", SHOP: "Same shop, overlapping lives", BOTH: "Same MC and shop, overlapping times" };
const pct = (a: number, b: number) => (b ? ((a - b) / b) * 100 : null);

export function HomeDashboard() {
  const { db, conflicts, membersById, reportsState, myPlatforms } = useStore();
  const { today, nowAbs } = useNow();
  const router = useRouter();
  const sync = useSystemStatus();
  const { t, lang } = useLang();
  const [open, setOpen] = useState<string | null>(null);
  // มุมมอง Platform: กรองทุกส่วนของหน้าพร้อมกัน (ค่าเริ่มต้น = ทั้งหมด)
  const [pf, setPf] = useState<PlatformCode | null>(null);
  const o = useMemo(() => homeOverview(db.schedules, db.shops, conflicts.pairs, today, nowAbs, pf), [db.schedules, db.shops, conflicts.pairs, today, nowAbs, pf]);

  const teamToday = `/schedule/team?date=${today}&view=list&cal=day`;
  const nextGroups = PLATFORMS.filter((p) => myPlatforms.includes(p.code) && (!pf || pf === p.code)).map((p) => ({ p, list: o.upcoming.filter((s) => s.platform === p.code) }));
  const mc = (s: Schedule) => membersById.get(s.hostId);
  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <>
      <PageHead icon={<Live />} title={t("ภาพรวมการไลฟ์", "Live overview")} desc={<>{t("ศูนย์ควบคุมการไลฟ์ · วันนี้", "Live control center · Today,")} {fmtLongIn(lang, today)}</>}>
        {myPlatforms.length > 1 && <PlatformSegment value={pf} onChange={setPf} />}
      </PageHead>

      <div className="ls-kpis has-conflict ls-home-kpis">
        <KpiCard tone="blue" icon={<Video size={22} />} label={t("ไลฟ์วันนี้", "Today")} value={String(o.today.length)} unit={t("รายการ", "")}
          delta={pct(o.today.length, o.yesterdayCount)} deltaLabel={t("จากเมื่อวาน", "vs yesterday")} onClick={() => router.push(teamToday)} />
        <KpiCard tone="primary" icon={<OnAir size={22} />} label={t("กำลังไลฟ์", "Live now")} value={String(o.live.length)} unit={t("รายการ", "")} onClick={() => scrollTo("home-live")} />
        <KpiCard tone="amber" icon={<Time size={22} />} label={t("กำลังจะเริ่ม", "Upcoming")} value={String(o.upcoming.length)} unit={t("รายการ", "")} note={t("ที่เหลือในวันนี้", "Remaining today")} onClick={() => scrollTo("home-next")} />
        <KpiCard tone="violet" icon={<Group size={22} />} label={t("MC วันนี้", "MCs today")} value={String(o.hosts)} unit={t("คน", "")} onClick={() => router.push("/team/members")} />
        <KpiCard tone={o.conflicts.length ? "danger" : "ok"} icon={<ErrorIcon size={22} />} label={t("Conflict", "Conflicts")} value={String(o.conflicts.length)} unit={t("รายการ", "")}
          note={o.conflicts.length ? t("ต้องแก้ในชีตต้นทาง", "Fix in the source sheet") : t("ไม่มีตารางซ้อน", "No overlaps")} onClick={() => scrollTo("home-alerts")} />
      </div>

      <div className="ls-home-grid">
        {/* ---------- กำลังไลฟ์อยู่ ---------- */}
        <section className="ls-home-card ls-home-live" id="home-live" aria-labelledby="home-live-h">
          <header className="ls-home-live__head">
            <OnAir size={28} aria-hidden />
            <h2 id="home-live-h">{t("กำลังไลฟ์อยู่", "Live now")}</h2>
            <span className="ls-home-pill is-light">{o.live.length} {t("รายการ", "live")}</span>
            <Link href={teamToday} className="ls-home-pill is-light is-link">{t("ดูทั้งหมด", "View all")} <ChevronRight size={16} aria-hidden /></Link>
          </header>
          {o.live.length === 0 ? (
            <Empty icon={<OnAir size={22} />} title={t("ยังไม่มีใครไลฟ์ตอนนี้", "No one is live right now")}>
              {o.upcoming[0] ? <>{t("รอบถัดไปเริ่ม", "Next starts at")} {o.upcoming[0].startTime}{t(" น.", "")} · {o.upcoming[0].shopName}</> : t("ไม่มีรอบที่เหลือในวันนี้", "No more lives today")}
            </Empty>
          ) : (
            <ul className="ls-home-list">
              {o.live.slice(0, SHOW).map((s) => {
                const m = mc(s);
                return (
                  <li key={s.id}>
                    <button type="button" className="ls-home-row ls-home-live__row" onClick={() => setOpen(s.id)}>
                      <PfTile platform={s.platform} />
                      {m && <Avatar member={m} />}
                      <span className="ls-home-who"><strong className="ls-truncate">{m?.name ?? s.hostName}</strong><span className="ls-truncate">{s.shopName}</span></span>
                      <span className="ls-home-time ox-num">{s.startTime} – {s.endTime}</span>
                      <span className="ls-home-elapsed"><Time size={15} aria-hidden />{elapsedText(s, nowAbs, lang)}</span>
                      <span className="ls-home-onair"><span aria-hidden />LIVE</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {o.live.length > SHOW && <Link href={teamToday} className="ls-home-more">{t(`ดูอีก ${o.live.length - SHOW} รายการ`, `${o.live.length - SHOW} more`)}</Link>}
        </section>

        {/* ---------- กำหนดการถัดไป ---------- */}
        <section className="ls-home-card" id="home-next" aria-labelledby="home-next-h">
          <header className="ls-home-card__head">
            <Calendar size={22} aria-hidden />
            <h2 id="home-next-h">{t("กำหนดการถัดไป", "Up next")}</h2>
            <span className="ls-home-pill">{o.upcoming.length} {t("รายการ", "lives")}</span>
          </header>
          {o.upcoming.length === 0 ? (
            <Empty icon={<Calendar size={22} />} title={t("ไม่มีไลฟ์ที่เหลือในวันนี้", "No more lives today")}>{t("ดูตารางวันถัดไปได้ที่ตารางไลฟ์ทีม", "See upcoming days in Team schedule")}</Empty>
          ) : (
            /* แยกฝั่ง Shopee / TikTok · แท็ก: ยืนยันพร้อมไลฟ์ · ไลฟ์แทนใคร (supabase/017–018) */
            <div className={`ls-home-next__cols${nextGroups.length > 1 ? " is-split" : ""}`}>
              {nextGroups.map(({ p, list }) => (
                <div key={p.code} className={`ls-home-next__col is-${p.code.toLowerCase()}`}>
                  <div className="ls-home-next__colhead"><PlatformMark platform={p.code} size={22} /><strong>{p.name}</strong><span className="ox-num">{list.length} {t("รายการ", "lives")}</span></div>
                  {list.length === 0 ? <p className="ls-home-next__none">{t("ไม่มีรอบที่เหลือวันนี้", "No more lives today")}</p> : (
                    <ul className="ls-home-list">
                      {list.slice(0, SHOW).map((s) => {
                        const m = mc(s);
                        const cover = coverOf(s.action);
                        const orig = s.origHostId ?? s.action?.ownerHostId;
                        const origName = (orig && membersById.get(orig)?.name) || s.origHostName || s.action?.ownerName;
                        return (
                          <li key={s.id}>
                            <button type="button" className="ls-home-row ls-home-next__row" onClick={() => setOpen(s.id)}>
                              <span className="ls-home-clock ox-num">{s.startTime}</span>
                              <span className="ls-home-who">
                                <strong className="ls-truncate">{m?.name ?? s.hostName}</strong>
                                <span className="ls-truncate">{s.shopName} · <span className="ox-num">{s.startTime}–{s.endTime}</span></span>
                                {(s.action?.confirmedAt || cover) && <span className="ls-home-tags">
                                  {s.action?.confirmedAt && <span className="ls-home-tag is-ok"><CheckCircle size={13} aria-hidden />{t("ยืนยันพร้อมไลฟ์", "Confirmed")}</span>}
                                  {cover && origName && <span className="ls-home-tag is-cover"><Swap size={13} aria-hidden />{t(`ไลฟ์แทน ${origName}`, `Covering ${origName}`)}</span>}
                                </span>}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {list.length > SHOW && <Link href={teamToday} className="ls-home-more">{t(`ดูอีก ${list.length - SHOW} รายการ`, `${list.length - SHOW} more`)}</Link>}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* ---------- สถานะ Platform วันนี้ ---------- */}
        <section className="ls-home-card" aria-labelledby="home-pf-h">
          <header className="ls-home-card__head">
            <StoreIcon size={22} aria-hidden />
            <h2 id="home-pf-h">{t("สถานะ Platform วันนี้", "Platforms today")}</h2>
          </header>
          <ul className="ls-home-list">
            {o.byPlatform.filter((x) => myPlatforms.includes(x.platform)).map((x) => {
              const p = platformByCode(x.platform);
              const pctDone = x.planned ? Math.round((x.done / x.planned) * 100) : 0;
              return (
                <li key={x.platform}>
                  <Link href={`/platform/${p.slug}`} className={`ls-home-row ls-home-pf is-${p.slug}`}>
                    <PfTile platform={x.platform} />
                    <strong className="ls-home-pf__name">{p.name}</strong>
                    <span className="ls-home-pf__stat"><span>{t("ตามแผน", "Planned")}</span><b className="ox-num">{x.planned}</b></span>
                    <span className="ls-home-pf__stat is-live"><span>{t("กำลังไลฟ์", "Live")}</span><b className="ox-num">{x.live}</b></span>
                    <span className="ls-home-pf__stat"><span>{t("เสร็จแล้ว", "Done")}</span><b className="ox-num">{x.done}</b></span>
                    <span className="ls-home-pf__bar" role="progressbar" aria-valuenow={pctDone} aria-valuemin={0} aria-valuemax={100} aria-label={t(`${p.name} เสร็จแล้ว ${pctDone}%`, `${p.name} ${pctDone}% done`)}>
                      <span style={{ width: `${pctDone}%` }} />
                    </span>
                    <span className="ls-home-pf__pct ox-num">{pctDone}%</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>

        {/* ---------- แจ้งเตือนและปัญหาตาราง ---------- */}
        <section className="ls-home-card" id="home-alerts" aria-labelledby="home-alerts-h">
          <header className="ls-home-card__head">
            <ErrorIcon size={22} aria-hidden />
            <h2 id="home-alerts-h">{t("แจ้งเตือนและปัญหาตาราง", "Alerts & issues")}</h2>
            <Link href="/admin/dashboard" className="ls-home-pill is-red is-link">{t("ดูทั้งหมด", "View all")} <ChevronRight size={16} aria-hidden /></Link>
          </header>
          <Alerts o={o} sync={sync} reportsError={reportsState === "error"} onOpen={setOpen} />
        </section>
      </div>

      {open && <EventModal id={open} onClose={() => setOpen(null)} onOpen={setOpen} />}
    </>
  );
}

/** ทั้งหมด | Shopee | TikTok — Segmented control */
function PlatformSegment({ value, onChange }: { value: PlatformCode | null; onChange: (v: PlatformCode | null) => void }) {
  const { t } = useLang();
  const opts: { v: PlatformCode | null; label: string; icon: ReactNode }[] = [
    { v: null, label: t("ทั้งหมด", "All"), icon: <Layers size={20} /> },
    ...PLATFORMS.map((p) => ({ v: p.code, label: p.name, icon: <PlatformMark platform={p.code} size={24} /> })),
  ];
  return (
    <div className="ls-pfseg" role="group" aria-label={t("มุมมอง Platform", "Platform view")}>
      {opts.map((x) => (
        <button key={x.v ?? "all"} type="button" className={value === x.v ? "is-active" : undefined} aria-pressed={value === x.v} onClick={() => onChange(x.v)}>
          <span className="ls-pfseg__ico" aria-hidden>{x.icon}</span>{x.label}
        </button>
      ))}
    </div>
  );
}

function PfTile({ platform }: { platform: Schedule["platform"] }) {
  return <span className="ls-home-pftile" title={platformByCode(platform).name}><PlatformMark platform={platform} size={34} /></span>;
}

function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return <div className="ls-home-empty"><span className="ls-home-empty__ico" aria-hidden>{icon}</span><div><strong>{title}</strong>{children && <p>{children}</p>}</div></div>;
}

type Tone = "danger" | "warning" | "info";
function Alerts({ o, sync, reportsError, onOpen }: { o: ReturnType<typeof homeOverview>; sync: { tone: "ok" | "warn"; text: string }; reportsError: boolean; onOpen: (id: string) => void }) {
  const { conflicts, membersById } = useStore();
  const { t, lang } = useLang();
  const items: { key: string; tone: Tone; title: string; detail: ReactNode; href?: string; open?: string }[] = [];
  if (sync.tone === "warn") items.push({ key: "sync", tone: "danger", title: t(`การ Sync มีปัญหา: ${sync.text}`, `Sync problem: ${sync.text}`), detail: t("ตรวจสอบแหล่งข้อมูลและการนำเข้า", "Check data sources and imports"), href: "/admin/import" });
  if (reportsError) items.push({ key: "reports", tone: "warning", title: t("โหลดบันทึกผลไลฟ์ไม่สำเร็จ", "Couldn’t load live reports"), detail: t("กดรีเฟรชที่แถบด้านบนเพื่อลองใหม่", "Tap refresh in the top bar to try again") });
  for (const [a, b] of o.conflicts.slice(0, 3)) {
    const who = (s: Schedule) => `${s.startTime}–${s.endTime} ${membersById.get(s.hostId)?.name ?? s.hostName} · ${s.shopName}`;
    items.push({ key: a.id + b.id, tone: "danger", title: `Conflict: ${(lang === "en" ? REASON_EN : REASON_LABEL)[conflicts.reasons.get(conflictKey(a.id, b.id)) ?? "HOST"]}`, detail: <>{who(a)}<br />{who(b)}</>, open: a.id });
  }
  if (o.conflicts.length > 3) items.push({ key: "more-c", tone: "danger", title: t(`Conflict อีก ${o.conflicts.length - 3} คู่ในวันนี้`, `${o.conflicts.length - 3} more conflicts today`), detail: t("ดูทั้งหมดที่หน้าภาพรวมระบบ", "See all in System overview"), href: "/admin/dashboard" });
  if (o.idleShops.length) items.push({
    key: "idle", tone: "warning", title: t(`ร้านที่ไม่มีตารางไลฟ์วันนี้ ${o.idleShops.length} ร้าน`, `${o.idleShops.length} shops with no live today`),
    detail: o.idleShops.slice(0, 6).map((s) => `${s.name} (${platformByCode(s.platform).name})`).join(" · ") + (o.idleShops.length > 6 ? t(` และอีก ${o.idleShops.length - 6} ร้าน`, ` and ${o.idleShops.length - 6} more`) : ""),
    href: "/schedule/team",
  });
  if (o.unrecorded.length) items.push({ key: "unrec", tone: "info", title: t(`ยังไม่บันทึกผล ${o.unrecorded.length} รายการ (วันนี้)`, `${o.unrecorded.length} lives not yet reported (today)`), detail: t("รอบที่จบแล้วแต่ MC ยังไม่บันทึกผลการไลฟ์", "Ended lives the MC hasn’t reported yet"), href: "/team/summary" });

  if (!items.length) return (
    <div className="ls-home-ok">
      <span className="ls-home-ok__ico" aria-hidden><CheckCircle size={26} /></span>
      <div><strong>{t("ไม่มีปัญหาตารางในวันนี้", "No schedule issues today")}</strong><p>{t("ยังไม่พบรายการ Conflict หรือการขาดตารางไลฟ์", "No conflicts or missing schedules found")} · {sync.text}</p></div>
    </div>
  );
  return (
    <ul className="ls-home-alerts">
      {items.map((x) => {
        const body = <>
          <span className={`ls-home-alert__ico is-${x.tone}`} aria-hidden>{x.key === "sync" ? <Sync size={18} /> : x.tone === "info" ? <InfoCircle size={18} /> : <ErrorIcon size={18} />}</span>
          <span className="ls-home-alert__text"><strong>{x.title}</strong><span>{x.detail}</span></span>
          {(x.href || x.open) && <ChevronRight size={18} className="ls-home-alert__go" aria-hidden />}
        </>;
        return (
          <li key={x.key}>
            {x.open ? <button type="button" className={`ls-home-alert is-${x.tone}`} onClick={() => onOpen(x.open!)}>{body}</button>
              : x.href ? <Link href={x.href} className={`ls-home-alert is-${x.tone}`}>{body}</Link>
              : <div className={`ls-home-alert is-${x.tone}`}>{body}</div>}
          </li>
        );
      })}
    </ul>
  );
}
