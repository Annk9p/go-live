"use client";
// ยืนยันพร้อมไลฟ์ · ยกเลิก · แจ้งคนแทน (supabase/017-slot-actions.sql)
// - ยกเลิกมีผลทันที เก็บเวลาที่กด + ประเภทตามเวลาล่วงหน้า · แจ้งคนแทนต้องให้คนแทนกดรับ แล้วนับเป็นการยกเลิกตามเวลาที่แจ้ง
// - Slot ว่าง (supabase/018): รอบที่ถูกยกเลิก ประกาศให้ MC คนอื่นกด "จอง" (ได้ทันที) หรือ "ไม่สนใจ" (ซ่อนประกาศ)
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { useLang } from "@/lib/i18n";
import { backend, errorText } from "@/lib/backend";
import { ownerOf } from "@/lib/live-report";
import { CANCEL_KIND_LABEL, CANCEL_LEAD_LABEL, CANCEL_LEAD_SHORT, cancelLeadOf, clashWith, confirmLateMin, coverOf, isMissed, handoverRequestsFor, isCovering, openSlotHours, openSlotsFor, ownerCan, slotPhase, type SlotAction } from "@/lib/slot-actions";
import { absInterval, dayIndex, fmtD, nowBangkokMinutes, todayBangkok } from "@/lib/time";
import type { Schedule } from "@/lib/types";
import { Avatar, Button, Field, Modal, PlatformMark, useToast } from "./ui";
import { CheckCircle, Time } from "./icons";
import { drillProps } from "./Drill";

type Act = Parameters<typeof backend.slotAction>[1];
const pfName = (p: string) => (p === "SHOPEE" ? "Shopee" : "TikTok");
const fmtStamp = (iso: string) => new Date(iso).toLocaleString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** เรียก backend แล้วอัปเดตข้อมูลในหน้า · คืน true ถ้าสำเร็จ
 *  รอบถูกคนอื่นจอง/เปลี่ยนสถานะไปก่อน (TAKEN · BAD_STATUS · TOO_LATE) → โหลดข้อมูลล่าสุดใหม่ทันที */
export function useSlotAction() {
  const { putSlotAction, membersById, me, refreshReports } = useStore();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function run(s: Schedule, action: Act, opts: { to?: string; note?: string; clash?: boolean } = {}, done?: string) {
    setBusy(true);
    const owner = ownerOf(s);
    const toM = opts.to ? membersById.get(opts.to) : undefined;
    const r = await backend.slotAction(
      { id: s.id, date: s.date, startTime: s.startTime, endTime: s.endTime, status: s.status, ownerId: owner, ownerName: s.origHostName ?? s.hostName },
      action, { ...opts, toName: toM ? toM.nickname || toM.name : undefined, myName: me.nickname || me.name },
    );
    setBusy(false);
    if (!r.ok) {
      toast("danger", errorText(r));
      if (r.error === "TAKEN" || r.error === "BAD_STATUS" || r.error === "TOO_LATE") void refreshReports();
      return false;
    }
    putSlotAction((r as { action: SlotAction }).action);
    if (done) toast("success", done);
    return true;
  }
  return { busy, run };
}

/** ป้ายสถานะบนการ์ดไลฟ์ถัดไป */
export function SlotStatusChip({ s }: { s: Schedule }) {
  const { slotActionsState, me } = useStore();
  const { t } = useLang();
  if (slotActionsState === "not_ready" || slotActionsState === "off") return <span className="ls-slot-chip is-off">{t("ยังไม่เปิดใช้", "Not available")}</span>;
  const p = slotPhase(s.action, me.id);
  const nowAbs = dayIndex(todayBangkok()) * 1440 + nowBangkokMinutes();
  const late = confirmLateMin(s);
  if (p.kind === "WAITING" && isMissed(s, nowAbs)) return <span className="ls-slot-chip is-cancel">{t("ขาดไลฟ์", "Missed")}</span>;
  if (p.kind === "WAITING" && absInterval(s)[0] <= nowAbs) return <span className="ls-slot-chip is-cancel"><Time size={13} />{t("ถึงเวลาแล้ว · รอยืนยัน", "Started · not confirmed")}</span>;
  switch (p.kind) {
    case "CONFIRMED": return <span className="ls-slot-chip is-ok"><CheckCircle size={13} />{late ? t(`ยืนยันแล้ว (ช้า ${late} นาที)`, `Confirmed (${late} min late)`) : t("ยืนยันแล้ว", "Confirmed")}</span>;
    case "HANDOVER_PENDING": return <span className="ls-slot-chip is-wait"><Time size={13} />{t(`รอ ${p.to} ตอบรับ`, `Waiting for ${p.to}`)}</span>;
    case "HANDED_OVER": return <span className="ls-slot-chip is-moved">{t(`${p.to} ไลฟ์แทน`, `${p.to} covering`)}</span>;
    case "BOOKED": return <span className="ls-slot-chip is-moved">{t(`${p.to} จองแล้ว`, `Booked by ${p.to}`)}</span>;
    case "CANCELLED": case "NO_SHOW": return <span className="ls-slot-chip is-cancel">{p.kind === "NO_SHOW" ? t("ไม่ขึ้นไลฟ์", "No-show") : t("ยกเลิกแล้ว", "Cancelled")}</span>;
    default: return <span className="ls-slot-chip is-wait">{t("รอยืนยัน", "Not confirmed")}</span>;
  }
}

/** ปุ่ม: ยืนยันพร้อมไลฟ์ · ยกเลิก · แจ้งคนแทน (เจ้าของรอบ ก่อนรอบเริ่ม) */
export function NextLiveActions({ s, nowAbs }: { s: Schedule; nowAbs: number }) {
  const { slotActionsState, me } = useStore();
  const { t } = useLang();
  const { busy, run } = useSlotAction();
  const [modal, setModal] = useState<"cancel" | "handover" | null>(null);
  const ready = slotActionsState === "ready";
  const can = ownerCan(s, s.action, nowAbs, me.id);
  const covering = isCovering(s.action, me.id);
  const confirmed = !!s.action?.confirmedAt;
  const pending = s.action?.handoverStatus === "PENDING";
  return <>
    {!ready && slotActionsState !== "loading" && <p className="ls-slot-note">{slotActionsState === "error" ? t("โหลดสถานะไม่ได้ ลองรีเฟรช", "Couldn't load status — refresh") : t("ปุ่มเหล่านี้จะใช้ได้เมื่อแอดมินติดตั้งฐานข้อมูลแล้ว", "Available once the database is updated")}</p>}
    {covering && <p className="ls-slot-note is-cover">{coverOf(s.action)?.booked
      ? t(`คุณจองรอบนี้ (เดิมของ ${s.action!.ownerName}) · ถ้าไลฟ์ไม่ได้ ให้แจ้งแอดมิน`, `You booked this slot (was ${s.action!.ownerName}'s). If you can't, tell an admin.`)
      : t(`คุณรับไลฟ์แทน ${s.action!.ownerName} · ถ้าไลฟ์ไม่ได้ ให้แจ้งแอดมิน`, `You're covering for ${s.action!.ownerName}. If you can't, tell an admin.`)}</p>}
    {pending && <p className="ls-slot-note is-wait">{t(`ส่งคำขอให้ ${s.action!.handoverToName} ไลฟ์แทนแล้ว รอตอบรับ`, `Asked ${s.action!.handoverToName} to cover — waiting`)}</p>}
    <div className="ls-mc-home__next-actions is-live">
      {pending ? <>
        <button type="button" className="is-ghost" disabled={busy || !can.withdraw} onClick={() => void run(s, "WITHDRAW", {}, t("ถอนคำขอแล้ว", "Request withdrawn"))}>{t("ถอนคำขอคนแทน", "Withdraw request")}</button>
      </> : <>
        <button type="button" className={`is-confirm${confirmed ? " is-done" : ""}`} disabled={busy || !ready || !can.confirm} onClick={() => void run(s, "CONFIRM", {}, t("ยืนยันพร้อมไลฟ์แล้ว", "Confirmed"))}>
          {confirmed ? <><CheckCircle size={16} />{t("ยืนยันแล้ว", "Confirmed")}</> : t("ยืนยันพร้อมไลฟ์", "Confirm ready")}
        </button>
        <button type="button" className="is-cancel" disabled={busy || !ready || !can.cancel} onClick={() => setModal("cancel")}>{t("ยกเลิก", "Cancel")}</button>
        <button type="button" className="is-handover" disabled={busy || !ready || !can.handover} onClick={() => setModal("handover")}>{t("แจ้งคนแทน", "Find cover")}</button>
      </>}
    </div>
    {modal === "cancel" && <CancelModal s={s} nowAbs={nowAbs} busy={busy} onClose={() => setModal(null)}
      onSubmit={async (note) => { if (await run(s, "CANCEL", { note }, t("ยกเลิกรอบแล้ว แอดมินจะเห็นรายการนี้", "Cancelled — admins will see this"))) setModal(null); }} />}
    {modal === "handover" && <HandoverModal s={s} nowAbs={nowAbs} busy={busy} onClose={() => setModal(null)}
      onSubmit={async (to, note) => { if (await run(s, "HANDOVER", { to, note }, t("ส่งคำขอแล้ว รอคนแทนกดรับ", "Sent — waiting for them to accept"))) setModal(null); }} />}
  </>;
}

export function SlotSummary({ s }: { s: Schedule }) {
  const { shopsById } = useStore();
  return <div className="ls-slot-sum">
    <PlatformMark platform={s.platform} size={30} />
    <span><strong>{shopsById.get(s.shopId)?.name ?? s.shopName}</strong><small className="ox-num">{pfName(s.platform)} · {fmtD(s.date)} · {s.startTime}–{s.endTime}</small></span>
  </div>;
}

function CancelModal({ s, nowAbs, busy, onClose, onSubmit }: { s: Schedule; nowAbs: number; busy: boolean; onClose(): void; onSubmit(note: string): void }) {
  const { t } = useLang();
  const [note, setNote] = useState("");
  const lead = cancelLeadOf(absInterval(s)[0] - nowAbs);
  return <Modal title={t("ยกเลิกรอบไลฟ์", "Cancel this live")} onClose={onClose} foot={<>
    <Button variant="ghost" disabled={busy} onClick={onClose}>{t("ไม่ยกเลิก", "Keep it")}</Button>
    <Button variant="danger" disabled={busy} onClick={() => onSubmit(note)}>{busy ? t("กำลังบันทึก…", "Saving…") : t("ยืนยันยกเลิกรอบ", "Cancel live")}</Button>
  </>}>
    <SlotSummary s={s} />
    <div className={`ls-slot-lead is-${lead.toLowerCase()}`}>
      <span className="ox-xs">{t("ระบบจะบันทึกเวลาที่กดและประเภท", "We'll record the time and type")}</span>
      <strong>{CANCEL_LEAD_LABEL[lead]}</strong>
    </div>
    <p className="ox-xs ox-muted">{t("ยกเลิกแล้วมีผลทันที รอบนี้จะขึ้นว่า \"ยกเลิก\" และแอดมินเห็นรายการนี้ · ถ้าหาคนแทนได้ ให้กด \"แจ้งคนแทน\" แทน", "Takes effect immediately and admins are notified. If someone can cover, use \"Find cover\" instead.")}</p>
    <Field label={t("เหตุผล (ไม่บังคับ)", "Reason (optional)")} htmlFor="sa-note">
      <textarea id="sa-note" className="ox-control" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
    </Field>
  </Modal>;
}

function HandoverModal({ s, nowAbs, busy, onClose, onSubmit }: { s: Schedule; nowAbs: number; busy: boolean; onClose(): void; onSubmit(to: string, note: string): void }) {
  const { hosts, me } = useStore();
  const { t } = useLang();
  const [to, setTo] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [note, setNote] = useState("");
  const owner = ownerOf(s);
  const list = useMemo(() => hosts.filter((h) => h.active && !h.isDemo && h.id !== owner && h.id !== me.id)
    .filter((h) => !q.trim() || `${h.name} ${h.nickname}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (a.nickname || a.name).localeCompare(b.nickname || b.name, "th")), [hosts, owner, me.id, q]);
  const lead = cancelLeadOf(absInterval(s)[0] - nowAbs);
  const picked = hosts.find((h) => h.id === to);
  return <Modal title={t("แจ้งคนแทน", "Find cover")} onClose={onClose} foot={<>
    <Button variant="ghost" disabled={busy} onClick={onClose}>{t("ปิด", "Close")}</Button>
    <Button variant="primary" disabled={busy || !to} onClick={() => to && onSubmit(to, note)}>{busy ? t("กำลังส่ง…", "Sending…") : picked ? t(`ส่งคำขอให้ ${picked.nickname || picked.name}`, `Ask ${picked.nickname || picked.name}`) : t("เลือก MC ที่จะแทน", "Pick an MC")}</Button>
  </>}>
    <SlotSummary s={s} />
    <p className="ox-xs ox-muted">{t("คนแทนต้องกดรับก่อน รอบจึงย้ายไป · เมื่อรับแล้วนับเป็นการยกเลิกของคุณตามเวลาที่แจ้งตอนนี้:", "They must accept first. Once accepted it counts as your cancellation, timed from now:")} <strong>{CANCEL_LEAD_SHORT[lead]}</strong></p>
    <input className="ox-control" type="search" placeholder={t("ค้นหา MC", "Search MC")} aria-label={t("ค้นหา MC", "Search MC")} value={q} onChange={(e) => setQ(e.target.value)} />
    <div className="ls-pick-list" role="radiogroup" aria-label={t("MC ที่จะไลฟ์แทน", "Covering MC")}>
      {list.length === 0 ? <p className="ox-xs ox-muted">{t("ไม่พบ MC", "No MC found")}</p> : list.map((h) => (
        <button key={h.id} type="button" role="radio" aria-checked={to === h.id} className={`ls-pick${to === h.id ? " is-on" : ""}`} onClick={() => setTo(h.id)}>
          <Avatar member={h} /><span>{h.nickname || h.name}</span>{to === h.id && <CheckCircle size={18} />}
        </button>
      ))}
    </div>
    <Field label={t("ข้อความถึงคนแทน (ไม่บังคับ)", "Message (optional)")} htmlFor="sa-hnote">
      <textarea id="sa-hnote" className="ox-control" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
    </Field>
  </Modal>;
}

/** คำขอไลฟ์แทนที่รอฉันตอบ (หน้าแรก MC) */
export function HandoverInbox({ nowAbs }: { nowAbs: number }) {
  const { db, me, shopsById } = useStore();
  const { t } = useLang();
  const { busy, run } = useSlotAction();
  const items = useMemo(() => handoverRequestsFor(me.id, db.schedules, nowAbs), [me.id, db.schedules, nowAbs]);
  if (!items.length) return null;
  return <section className="ls-mc-card ls-handover-inbox" aria-labelledby="mc-handover-h">
    <h2 id="mc-handover-h">{t("คำขอให้ไลฟ์แทน", "Cover requests")} <span className="ls-mc-home__count">{items.length}</span></h2>
    <ul>
      {items.map((s) => <li key={s.id}>
        <div className="ls-slot-sum">
          <PlatformMark platform={s.platform} size={30} />
          <span><strong>{shopsById.get(s.shopId)?.name ?? s.shopName}</strong><small className="ox-num">{fmtD(s.date)} · {s.startTime}–{s.endTime} · {t("จาก", "from")} {s.action?.ownerName ?? s.hostName}</small></span>
        </div>
        {s.action?.note && <p className="ls-handover-inbox__note">“{s.action.note}”</p>}
        <div className="ls-handover-inbox__btns">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(s, "DECLINE", {}, t("ตอบไม่รับแล้ว", "Declined"))}>{t("ไม่รับ", "Decline")}</Button>
          <Button size="sm" variant="primary" disabled={busy} onClick={() => void run(s, "ACCEPT", {}, t("รับไลฟ์แทนแล้ว รอบนี้อยู่ในตารางของคุณ", "Accepted — it's now in your schedule"))}>{t("รับไลฟ์แทน", "Accept")}</Button>
        </div>
      </li>)}
    </ul>
  </section>;
}

/** ประกาศ Slot ว่าง (หน้าแรก MC) · แสดงเฉพาะ 06:00–02:00 · จอง = ได้รอบทันที · ไม่สนใจ = ซ่อนประกาศนั้น */
export function OpenSlotBoard({ nowAbs }: { nowAbs: number }) {
  const { db, me, shopsById, dismissedSlots, dismissSlot, slotActionsState, myPlatforms } = useStore();
  const { t } = useLang();
  const toast = useToast();
  const { busy, run } = useSlotAction();
  const [hiding, setHiding] = useState<string | null>(null);
  const [ask, setAsk] = useState<Schedule | null>(null);
  // เฉพาะแพลตฟอร์มที่ MC เปิดไว้ (supabase/023)
  const items = useMemo(() => dismissedSlots ? openSlotsFor(me.id, db.schedules, nowAbs, dismissedSlots).filter((s) => myPlatforms.includes(s.platform)) : [], [me.id, db.schedules, nowAbs, dismissedSlots, myPlatforms]);
  if (!me.isHost || slotActionsState !== "ready" || !dismissedSlots || !openSlotHours(((nowAbs % 1440) + 1440) % 1440) || !items.length) return null;
  async function dismiss(s: Schedule) {
    setHiding(s.id);
    const r = await backend.dismissSlot(s.id);
    setHiding(null);
    if (!r.ok) { toast("danger", errorText(r)); return; }
    dismissSlot(s.id);
  }
  const askClash = ask ? clashWith(ask, me.id, db.schedules) : null;
  return <section className="ls-mc-card ls-open-slots" aria-labelledby="mc-open-h">
    <div className="ls-mc-home__section-head">
      <div>
        <h2 id="mc-open-h">{t("Slot ว่าง", "Open slots")} <span className="ls-mc-home__count">{items.length}</span></h2>
        <p className="ls-mc-home__sub">{t("มีคนแจ้งยกเลิก · จองได้ทันที คนแรกที่กดได้รอบ", "Someone cancelled — first to book gets it")}</p>
      </div>
    </div>
    <ul className="ls-open-slots__list">
      {items.map((s) => { const clash = clashWith(s, me.id, db.schedules); return <li key={s.id}>
        <div className="ls-slot-sum">
          <PlatformMark platform={s.platform} size={30} />
          <span><strong>{shopsById.get(s.shopId)?.name ?? s.shopName}</strong><small className="ox-num">{pfName(s.platform)} · {s.date === todayBangkok() ? t("วันนี้", "Today") : fmtD(s.date)} · {s.startTime}–{s.endTime}</small></span>
        </div>
        {clash && <p className="ls-open-slots__clash">{t(`เวลาชนกับรอบ ${clash.startTime}–${clash.endTime} ของคุณ`, `Clashes with your ${clash.startTime}–${clash.endTime}`)}</p>}
        <div className="ls-handover-inbox__btns">
          <Button size="sm" variant="ghost" disabled={busy || hiding === s.id} onClick={() => void dismiss(s)}>{t("ไม่สนใจ", "Not interested")}</Button>
          <Button size="sm" variant="primary" disabled={busy || !!clash} onClick={() => setAsk(s)}>{t("จอง", "Book")}</Button>
        </div>
      </li>; })}
    </ul>
    {ask && <Modal title={t("จอง Slot ว่าง", "Book open slot")} onClose={() => setAsk(null)} foot={<>
      <Button variant="ghost" disabled={busy} onClick={() => setAsk(null)}>{t("ปิด", "Close")}</Button>
      <Button variant="primary" disabled={busy || !!askClash} onClick={async () => { if (await run(ask, "BOOK", { clash: !!askClash }, t("จองแล้ว รอบนี้อยู่ในตารางของคุณ", "Booked — it's now in your schedule"))) setAsk(null); }}>{busy ? t("กำลังจอง…", "Booking…") : t("ยืนยันจอง", "Book it")}</Button>
    </>}>
      <SlotSummary s={ask} />
      <p className="ox-xs ox-muted">{t("จองแล้วรอบนี้เป็นของคุณทันที · ยกเลิกเองไม่ได้ ถ้าไลฟ์ไม่ได้ต้องแจ้งแอดมิน · อย่าลืมกด \"ยืนยันพร้อมไลฟ์\" ก่อนเริ่ม", "It's yours immediately. You can't cancel it yourself — tell an admin if you can't make it.")}</p>
    </Modal>}
  </section>;
}

/** แอดมิน: รายการยกเลิก / ส่งต่อ / ไม่ขึ้นไลฟ์ + รอบที่จบแล้วแต่ไม่มีบันทึกผล */
export function AdminSlotCancellations({ month }: { month: string }) {
  const { db, slotActionsState, shopsById, can } = useStore();
  const canManage = can("live_reports", "manage");   // supabase/034
  const { t } = useLang();
  const { busy, run } = useSlotAction();
  const [nowAbs] = useState(() => dayIndex(todayBangkok()) * 1440 + nowBangkokMinutes());
  const [lead, setLead] = useState<string | null>(null);   // กดการ์ด = กรองตารางตามประเภท (กดซ้ำ = ทั้งหมด)
  const rows = useMemo(() => db.schedules
    .filter((s) => s.date.startsWith(month) && s.action?.cancelKind)
    .sort((a, b) => absInterval(b)[0] - absInterval(a)[0]), [db.schedules, month]);
  const missing = useMemo(() => db.schedules
    .filter((s) => s.date.startsWith(month) && !s.report && !s.beforeStart && s.status !== "CANCELLED" && !s.action?.cancelKind && !s.isDemo && absInterval(s)[0] <= nowAbs)
    .sort((a, b) => absInterval(b)[0] - absInterval(a)[0]), [db.schedules, month, nowAbs]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { OVER_24H: 0, OVER_4H: 0, UNDER_4H: 0, NO_SHOW: 0 };
    for (const s of rows) if (s.action?.cancelLead) c[s.action.cancelLead]++;
    return c;
  }, [rows]);
  const owner = (s: Schedule) => s.action?.ownerName ?? s.origHostName ?? s.hostName;
  if (slotActionsState === "not_ready") return <div className="ox-alert ox-alert--warning">{t("ยังไม่ได้ติดตั้งการยกเลิก/คนแทน — รัน supabase/017-slot-actions.sql ใน Supabase", "Run supabase/017-slot-actions.sql in Supabase first")}</div>;
  return <div className="ls-cancel-admin">
    <div className="ls-cancel-admin__kpis">
      {(["OVER_24H", "OVER_4H", "UNDER_4H", "NO_SHOW"] as const).map((k) => <div key={k} className={`is-${k.toLowerCase()}${lead === k ? " is-on" : ""}`} aria-pressed={lead === k}
        {...drillProps(() => setLead(lead === k ? null : k), CANCEL_LEAD_LABEL[k])}><span>{CANCEL_LEAD_LABEL[k]}</span><strong className="ox-num">{counts[k]}</strong></div>)}
    </div>
    {lead && <p className="ox-xs ox-muted ls-cancel-admin__filter">{t("แสดงเฉพาะ", "Showing only")} “{CANCEL_LEAD_LABEL[lead as keyof typeof CANCEL_LEAD_LABEL]}” · <button type="button" className="ls-linkbtn" onClick={() => setLead(null)}>{t("ดูทั้งหมด", "Show all")}</button></p>}
    {rows.length === 0 ? <p className="ox-muted ox-xs">{t("เดือนนี้ยังไม่มีการยกเลิก", "No cancellations this month")}</p>
      : lead && !rows.some((s) => s.action?.cancelLead === lead) ? <p className="ox-muted ox-xs">{t("ไม่มีรายการประเภทนี้", "None of this type")}</p> : <div className="ox-table-wrap"><table className="ox-table">
      <thead><tr><th>{t("รอบ", "Slot")}</th><th>MC</th><th>{t("รายการ", "Type")}</th><th>{t("ประเภท", "Lead time")}</th><th>{t("เวลาที่แจ้ง", "Reported at")}</th><th /></tr></thead>
      <tbody>{(lead ? rows.filter((s) => s.action?.cancelLead === lead) : rows).map((s) => { const a = s.action!; return <tr key={s.id}>
        <td><span className="ox-num">{fmtD(s.date)} {s.startTime}–{s.endTime}</span><br /><small className="ox-muted">{pfName(s.platform)} · {shopsById.get(s.shopId)?.name ?? s.shopName}</small></td>
        <td>{owner(s)}{a.cancelKind === "HANDOVER" && <><br /><small className="ox-muted">→ {a.handoverToName}</small></>}
          {a.cancelKind === "CANCEL" && a.bookedBy && <><br /><small className="ox-muted">→ {t("จองโดย", "booked by")} {a.bookedByName ?? a.bookedBy}</small></>}</td>
        <td>{CANCEL_KIND_LABEL[a.cancelKind!]}{a.note && <><br /><small className="ox-muted">“{a.note}”</small></>}</td>
        <td><span className={`ls-lead-tag is-${(a.cancelLead ?? "").toLowerCase()}`}>{a.cancelLead ? CANCEL_LEAD_SHORT[a.cancelLead] : "—"}</span></td>
        <td className="ox-num">{a.cancelledAt ? fmtStamp(a.cancelledAt) : "—"}</td>
        <td><Button size="sm" variant="ghost" disabled={busy || !canManage} onClick={() => { if (window.confirm(t("คืนสถานะรอบนี้ (ล้างการยกเลิก/คนแทน/การจอง)?", "Restore this slot?"))) void run(s, "RESET", {}, t("คืนสถานะรอบแล้ว", "Restored")); }}>{t("คืนสถานะ", "Restore")}</Button></td>
      </tr>; })}</tbody>
    </table></div>}
    <h3 className="ls-comm-admin__h">{t("รอบที่เริ่มแล้วแต่ยังไม่มีบันทึกผล", "Started slots without a result")} <span className={`ls-comm-count${missing.length ? " is-on" : ""}`}>{missing.length}</span></h3>
    <p className="ox-xs ox-muted">{t("ตรวจสอบแล้วกด \"ไม่ขึ้นไลฟ์\" ถ้า MC ไม่ขึ้นไลฟ์ตามกำหนดหรือไม่แจ้งล่วงหน้า · ถ้าแค่ลืมบันทึก ปล่อยไว้ให้ MC บันทึกผล", "Mark \"No-show\" only if the MC didn't go live; if they just forgot to record, leave it.")}</p>
    {missing.length === 0 ? <p className="ox-muted ox-xs">{t("ไม่มี", "None")}</p> : <ul className="ls-noshow-list">
      {missing.slice(0, 50).map((s) => <li key={s.id}>
        <PlatformMark platform={s.platform} size={18} />
        <span><strong>{s.hostName}</strong> {isMissed(s, nowAbs) ? <span className="ls-sch-chip is-cancel">{t("ขาดไลฟ์ (ไม่ยืนยัน)", "Missed (not confirmed)")}</span> : s.action?.confirmedAt ? <span className="ls-sch-chip is-ok">{t("ยืนยันแล้ว · ยังไม่บันทึกผล", "Confirmed · no result yet")}</span> : null}
          <small className="ox-muted ox-num">{fmtD(s.date)} {s.startTime}–{s.endTime} · {shopsById.get(s.shopId)?.name ?? s.shopName}</small></span>
        <Button size="sm" variant="danger" disabled={busy || slotActionsState !== "ready" || !canManage} onClick={() => { if (window.confirm(t(`ระบุว่า ${s.hostName} ไม่ขึ้นไลฟ์รอบ ${fmtD(s.date)} ${s.startTime}?`, `Mark ${s.hostName} as no-show?`))) void run(s, "NO_SHOW", {}, t("บันทึกไม่ขึ้นไลฟ์แล้ว", "Marked as no-show")); }}>{t("ไม่ขึ้นไลฟ์", "No-show")}</Button>
      </li>)}
    </ul>}
  </div>;
}
