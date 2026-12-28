"use client";
// บันทึกผลรอบไลฟ์: สรุปผล (ในหน้ารายละเอียดรอบ) + ฟอร์มบันทึก (ไลฟ์ครบเวลา / ไม่ครบเวลา / รีไลฟ์) · สิทธิ์ตามบัญชีที่ล็อกอิน
// กติกาเวลา (ขั้นต่ำต่อ 2 ชม. · ก่อน/เลทได้กี่นาที) มาจากค่าที่แอดมินตั้ง (gl_settings · supabase/013)
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { storage } from "@/lib/storage";
import { useStore } from "@/lib/store";
import type { Schedule } from "@/lib/types";
import { absInterval, addDays, addMonths, dayIndex, fmtHours, fmtMonthName, fmtTs, nowBangkokMinutes, roundsOf, startOfWeek, sumRounds, todayBangkok } from "@/lib/time";
import { coverOf } from "@/lib/slot-actions";
import { canRecord, endNowInput, liveHostOf, countedMinutes, DEFAULT_RULES, fmtBaht, fmtMin, initialInput, isLived, needsReport, ownerOf, parseSales, REPORT_LABEL, requiredMinutes, slotMinutes, toPayload, validateReport, type LiveReport, type ReportInput, type ReportRules, type ReportStatus } from "@/lib/live-report";
import { backend, errorText, session, type McProfile } from "@/lib/backend";
import { holidayDates, type Holiday } from "@/lib/holidays";
import { BONUS_LABEL, bonusEligible, commissionFor, DEFAULT_CONFIG, DEFAULT_SCHEDULE, fmtClock, fmtRate, inWorkHoursFor, isMinPay, TIER_MODE, weekday, WORK_DAYS_SHORT, WORK_REASON_LABEL, workHoursReason, type CommissionConfig, type McType, type WorkSchedule } from "@/lib/commission";
import { PLATFORMS } from "@/lib/types";
import { Button, Field, Modal, PlatformMark, useToast } from "./ui";
import { CheckCircle, ChevronLeft, ChevronRight, Edit, ErrorCircle, Refresh, Time } from "./icons";

const nowAbsMin = () => dayIndex(todayBangkok()) * 1440 + nowBangkokMinutes();

/** กติกาเวลาบันทึกไลฟ์ (โหลดครั้งเดียวต่อการเปิดแอป) · installed = ฐานข้อมูลมี supabase/013 แล้ว (ใช้รีไลฟ์ได้) */
type RulesState = { rules: ReportRules; installed: boolean; loaded: boolean; split: boolean };
let rulesCache: RulesState | null = null;
export function useReportRules(): RulesState & { reload(): Promise<void> } {
  const [v, setV] = useState<RulesState>(rulesCache ?? { rules: DEFAULT_RULES, installed: false, loaded: false, split: false });
  const reload = async () => {
    const r = await backend.reportRules();
    rulesCache = r.ok ? { rules: r.rules, installed: true, loaded: true, split: r.split } : { rules: DEFAULT_RULES, installed: false, loaded: true, split: false };
    setV(rulesCache);
  };
  useEffect(() => { if (!rulesCache) void reload(); }, []);
  return { ...v, reload };
}

/** ค่าคอม (supabase/015 + 016): อัตราตามแพลตฟอร์ม × ประเภท + ประเภทและวัน-เวลาทำงานของ MC (แอดมิน = ทุกคน · MC = ของตัวเอง)
 *  installed = ติดตั้ง 015 แล้ว · schedules = ติดตั้ง 016 แล้ว (ตั้งวัน-เวลารายคนได้) */
type CommissionState = { config: CommissionConfig; profiles: Record<string, McProfile>; installed: boolean; schedules: boolean; minPay: boolean; loaded: boolean; holidays: Holiday[] | null };
// ผูกกับ token ของบัญชีที่ล็อกอิน: ออกจากระบบแล้วเข้าบัญชีอื่นในแท็บเดิมจะโหลดใหม่ (ไม่เห็นข้อมูลของบัญชีก่อน)
let commissionCache: (CommissionState & { token: string | null }) | null = null;
const commissionNow = () => (commissionCache && commissionCache.token === session.get() ? commissionCache : null);
let commissionLoading: Promise<void> | null = null;
const commissionListeners = new Set<(v: CommissionState) => void>();
async function reloadCommission() {
  const token = session.get();
  const r = await backend.commission();
  commissionCache = r.ok
    ? { token, config: r.config, profiles: r.profiles, installed: r.installed, schedules: r.schedules, minPay: r.minPay, holidays: r.holidays, loaded: true }
    : { token, config: DEFAULT_CONFIG, profiles: {}, installed: false, schedules: false, minPay: false, holidays: null, loaded: true };
  commissionListeners.forEach((f) => f(commissionCache!));
}
export function useCommission(): CommissionState & { reload(): Promise<void>; typeOf(hostId: string): McType; scheduleOf(hostId: string): WorkSchedule } {
  const [v, setV] = useState<CommissionState>(commissionNow() ?? { config: DEFAULT_CONFIG, profiles: {}, installed: false, schedules: false, minPay: false, holidays: null, loaded: false });
  useEffect(() => {
    commissionListeners.add(setV);
    const cached = commissionNow();
    if (cached) setV(cached);
    else commissionLoading ??= reloadCommission().finally(() => { commissionLoading = null; });
    return () => { commissionListeners.delete(setV); };
  }, []);
  return { ...v, reload: reloadCommission, typeOf: (h) => v.profiles[h]?.type ?? "INTERNAL", scheduleOf: (h) => v.profiles[h]?.schedule ?? (v.holidays?.length ? { ...DEFAULT_SCHEDULE, off: holidayDates(v.holidays, h) } : DEFAULT_SCHEDULE) };
}

const DAY_SHORT = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];

/** กล่อง "ค่าคอมที่ได้รับ" ใต้ยอดขาย — คำนวณสดตามยอดที่กรอก (ยอดจริงคิดที่เซิร์ฟเวอร์ตอนบันทึก)
 *  + ช่องขอค่าคอมพิเศษ (ลงชื่อแทน slot ที่ยกเลิก) สำหรับ slot ที่มีสิทธิ์ */
function CommissionPreview({ s, liveHostId, sales, minutes, claim, onClaim }: { s: Schedule; liveHostId: string; sales: number | null; minutes: number | null; claim: boolean; onClaim(v: boolean): void }) {
  const { me } = useStore();
  const c = useCommission();
  const isAdmin = me.role === "ADMIN";
  // เห็นเฉพาะคนที่ไลฟ์รอบนี้ และแอดมิน
  if (!c.loaded || !c.installed || !(isAdmin || me.id === liveHostId)) return null;
  if (!isAdmin && !c.profiles[liveHostId]) return null;
  const type = c.typeOf(liveHostId);
  const sched = c.scheduleOf(liveHostId);
  const cfg = c.config;
  const eligible = bonusEligible(s, cfg);
  const r0 = s.report;
  // นับค่าคอมพิเศษในตัวเลขเมื่อ: แอดมินติ๊กเอง หรือเคยอนุมัติไว้แล้ว
  const approved = claim && eligible && (isAdmin || (!!r0?.bonusClaim && r0.bonusStatus === "APPROVED"));
  const amount = sales != null && Number.isFinite(sales) ? sales : 0;
  const live = { shopId: s.shopId, minutes };
  const res = commissionFor(s, amount, type, cfg, sched, approved, live)!;
  const withBonus = commissionFor(s, amount, type, cfg, sched, true, live)!;
  const reason = workHoursReason(s.date, s.startTime, sched);
  const rule = cfg.rules[s.platform][type];
  const status = claim && !approved ? (r0?.bonusClaim ? r0.bonusStatus ?? "PENDING" : "PENDING") : null;
  const bonusPct = fmtRate(cfg.bonus[s.platform]);
  const claimBox = eligible && (
    <label className="ls-commission__claim">
      <input type="checkbox" checked={claim} onChange={(e) => onClaim(e.target.checked)} />
      <span>
        <strong>ลงชื่อแทน slot ที่ถูกยกเลิก</strong>
        <small>{isAdmin ? `ขอค่าคอมพิเศษ +${bonusPct} · แอดมินติ๊ก = อนุมัติทันที` : "ขอค่าคอมพิเศษ · นับเมื่อแอดมินอนุมัติ"}</small>
      </span>
    </label>
  );
  // supabase/032: แอดมินที่ไม่ได้ไลฟ์รอบนี้ไม่เห็นยอด/ค่าคอมของ MC — เหลือเฉพาะช่องค่าคอมพิเศษ
  if (isAdmin && me.id !== liveHostId) return claimBox ? <div className="ls-commission is-claim-only">{claimBox}</div> : null;
  // MC: เห็นจำนวนเงิน + ในเวลา/นอกเวลา แต่ไม่เห็นสูตรหรือรายละเอียดการคำนวณ
  const showRule = isAdmin;
  return (
    <div className={`ls-commission${res.inHours ? " is-in" : " is-out"}`} aria-live="polite">
      <div className="ls-commission__main">
        <span>ค่าคอมที่ได้รับ</span>
        <strong className="ox-num">{fmtBaht(res.amount)}</strong>
      </div>
      <div className="ls-commission__meta ox-xs">
        <span className={`ls-wh-pill ${res.inHours ? "is-in" : "is-out"}`}>{res.inHours ? "ในเวลา" : "นอกเวลา"}</span>
        {res.bonus > 0 && <span className="ls-wh-pill is-bonus">รวมค่าคอมพิเศษ</span>}
        {res.minPay > 0 && <span className="ls-wh-pill is-min">ขั้นต่ำต่อไลฟ์</span>}
        {showRule && <span>
          {PLATFORMS.find((p) => p.code === s.platform)?.name ?? s.platform} · เริ่ม {DAY_SHORT[weekday(s.date)]} {s.startTime}
          {type === "INTERNAL" ? <> = {WORK_REASON_LABEL[reason]} (เวลางาน {WORK_DAYS_SHORT[sched.days]} {fmtClock(sched.start)}–{fmtClock(sched.end)})</> : <> · นับนอกเวลาทุกรอบ</>}
        </span>}
      </div>
      {showRule && !res.inHours && rule.tierAt > 0 && cfg.shopTier[s.shopId] !== TIER_MODE.NONE && (
        <p className={`ls-commission__tier ox-xs${res.tier ? " is-hit" : ""}`}>
          {cfg.shopTier[s.shopId] === TIER_MODE.EXCESS ? `ส่วนที่เกิน ${fmtBaht(rule.tierAt)} ได้ ${fmtRate(rule.outHigh)}` : res.tier ? `ยอดถึง ${fmtBaht(rule.tierAt)} แล้ว ได้ ${fmtRate(rule.outHigh)}` : `ยอดถึง ${fmtBaht(rule.tierAt)} ได้ ${fmtRate(rule.outHigh)} (อีก ${fmtBaht(Math.max(0, rule.tierAt - amount))})`}
        </p>
      )}
      {claimBox}
      {status && (
        <p className={`ls-commission__pending ox-xs is-${status.toLowerCase()}`}>
          ค่าคอมพิเศษ: {BONUS_LABEL[status]}{status !== "REJECTED" && ` · ถ้าอนุมัติจะได้ ${fmtBaht(withBonus.amount)}${showRule ? ` (${fmtRate(withBonus.rate)})` : ""}`}
        </p>
      )}
    </div>
  );
}

/** แอดมิน: ปุ่มอนุมัติ / ไม่อนุมัติค่าคอมพิเศษของรอบ */
export function BonusDecision({ r, compact }: { r: LiveReport; compact?: boolean }) {
  const { putReport } = useStore();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const decide = async (approve: boolean) => {
    setBusy(true);
    const res = await backend.approveBonus(r.scheduleId, approve);
    setBusy(false);
    if (!res.ok) { toast("danger", errorText(res)); return; }
    putReport((res as { report: LiveReport }).report);
    toast("success", approve ? "อนุมัติค่าคอมพิเศษแล้ว" : "ไม่อนุมัติค่าคอมพิเศษ");
  };
  return (
    <span className="ls-bonus-act">
      {r.bonusStatus !== "APPROVED" && <Button size="sm" variant="primary" disabled={busy} onClick={() => void decide(true)}>อนุมัติ</Button>}
      {r.bonusStatus !== "REJECTED" && <Button size="sm" variant={compact ? "ghost" : "secondary"} disabled={busy} onClick={() => void decide(false)}>ไม่อนุมัติ</Button>}
    </span>
  );
}

/** ป้ายสถานะผลไลฟ์แบบสั้น (ใช้ในรายการ) */
export function ReportBadge({ s, pending }: { s: Schedule; pending?: boolean }) {
  const r = s.report;
  if (!r) return pending ? <span className="ox-badge ox-badge--warning">รอบันทึกยอด</span> : null;
  const sales = r.sales != null ? ` · ${fmtBaht(r.sales)}` : "";
  if (r.status === "DONE") return <span className="ox-badge ox-badge--success ox-num">{REPORT_LABEL.DONE}{sales}</span>;
  if (r.status === "PARTIAL") return <span className="ox-badge ox-badge--warning ox-num">ไม่ครบเวลา{sales}</span>;
  if (r.status === "RELIVE") return <span className="ox-badge ox-badge--info ox-num">{REPORT_LABEL.RELIVE}{sales}</span>;
  if (r.status === "CANCELLED") return <span className="ox-badge">ยกเลิก</span>;
  return <span className="ox-badge ox-badge--info">ส่งต่อ → {r.liveHostName}</span>;
}

/** ส่วน "ผลการไลฟ์" ในหน้ารายละเอียดรอบ */
/** ปุ่ม "จบไลฟ์" ใช้ได้เฉพาะระหว่างรอบ (ก่อนเวลาจบตามตาราง) และยังไม่มีบันทึก */
export const canEndEarly = (s: Schedule, nowAbs: number) => { const [a, b] = absInterval(s); return !s.report && s.status !== "CANCELLED" && a <= nowAbs && nowAbs < b; };

/** หน้าต่าง "จบไลฟ์" (หน้าแรก MC) — ฟอร์มบันทึกผลที่ตั้งเวลาจบ = ตอนนี้ */
export function EndLiveModal({ s, onClose }: { s: Schedule; onClose(): void }) {
  return <Modal title="จบไลฟ์" onClose={onClose}><ReportForm s={s} endNow onDone={onClose} onCancel={onClose} /></Modal>;
}

export function ReportSection({ s, onEdit, onEndNow }: { s: Schedule; onEdit: () => void; onEndNow?: () => void }) {
  const { me, reportsState, can } = useStore();
  const c = useCommission();
  const r = s.report;
  // ในเวลา/นอกเวลา: ตามวัน-เวลาทำงาน + วันหยุดพิเศษของคนที่ไลฟ์ (เหมือนตัวกรองหน้าผลงาน) · ยังโหลดไม่ได้ใช้ค่าที่บันทึก
  const liveHost = r?.liveHostId || s.hostId;
  const whIn = c.loaded && (me.role === "ADMIN" || !!c.profiles[liveHost])
    ? inWorkHoursFor(c.typeOf(liveHost), s.date, s.startTime, c.scheduleOf(liveHost))
    : r?.commissionInHours === true;
  // supabase/034: แอดมินบันทึกแทนได้เมื่อมีสิทธิ์จัดการผลไลฟ์ (รอบที่ตัวเองเป็น MC ยังบันทึกได้เสมอ)
  // คนที่รับไลฟ์แทน (กดรับคำขอ / จอง Slot ว่าง) บันทึกได้ด้วย
  const cover = coverOf(s.action)?.id;
  const allowed = me.role === "ADMIN" && !can("live_reports", "manage") ? canRecord({ ...me, role: "EMPLOYEE" }, ownerOf(s), r, cover) : canRecord(me, ownerOf(s), r, cover);
  const nowAbs = nowAbsMin();
  const started = absInterval(s)[0] <= nowAbs;
  const ended = absInterval(s)[1] <= nowAbs;

  if (reportsState === "off") return me.role === "ADMIN" ? <p className="ox-xs ox-muted">ยังไม่ได้เชื่อมต่อฐานข้อมูลสำหรับบันทึกยอดขาย</p> : null;
  // รอบของคนอื่น (ที่เราไม่มีสิทธิ์บันทึก) ไม่ต้องเห็นสถานะ/ผลการไลฟ์
  if (!allowed) return null;
  return (
    <section className={`ls-report${r ? ` is-${r.status.toLowerCase()}` : needsReport(s, nowAbs) ? " is-pending" : ""}`} aria-label="ผลการไลฟ์">
      <div className="ls-report__head">
        <strong>ผลการไลฟ์</strong>
        {r && <ReportBadge s={s} />}
      </div>
      {reportsState === "error" && <p className="ox-xs ox-muted">โหลดบันทึกล่าสุดไม่ได้ — ข้อมูลอาจไม่ใช่ล่าสุด</p>}
      {!r ? (
        <p className="ox-muted ls-report__empty">
          {ended ? "รอบนี้จบแล้ว ยังไม่ได้บันทึกยอดขาย" : started ? "กำลังไลฟ์ — ลงไลฟ์ก่อนเวลา กด “จบไลฟ์” แล้วบันทึกยอด" : "ยังไม่ถึงเวลาไลฟ์ — บันทึกยอดได้หลังเริ่มรอบ"}
        </p>
      ) : (
        <dl className="ls-report__kv">
          {r.sales != null && <><dt>ยอดขาย</dt><dd className="ls-report__sales ox-num">{fmtBaht(r.sales)}</dd></>}
          {r.commission != null && <><dt>ค่าคอม</dt><dd className="ls-report__comm">
            <span className="ox-num">{fmtBaht(r.commission)}</span>
            {/* ในเวลา/นอกเวลา: กรอบแยกสี ไม่แสดง % */}
            <span className={`ls-wh-pill ${whIn ? "is-in" : "is-out"}`}>{whIn ? "ในเวลา" : "นอกเวลา"}</span>
            {(r.commissionBonus ?? 0) > 0 && <span className="ls-wh-pill is-bonus">รวมค่าคอมพิเศษ</span>}
            {isMinPay(r) && <span className="ls-wh-pill is-min">ขั้นต่ำต่อไลฟ์</span>}
            {/* แอดมิน: ค่าคอมที่บันทึกไว้คิดด้วยช่วงเวลาที่ไม่ตรงกับวัน-เวลาทำงานปัจจุบัน → ให้คำนวณใหม่ */}
            {me.role === "ADMIN" && c.loaded && (r.commissionInHours === true) !== whIn && <span className="ox-xs ox-muted ls-report__stale">ค่าคอมรอบนี้คิดจากเวลางานเดิม — กด “คำนวณค่าคอมใหม่” ในหน้าตั้งค่า</span>}
          </dd></>}
          {r.bonusClaim && r.bonusStatus && <><dt>ค่าคอมพิเศษ</dt><dd className="ls-report__bonus">
            <span className={`ls-bonus-badge is-${r.bonusStatus.toLowerCase()}`}>{BONUS_LABEL[r.bonusStatus]}</span>
            <span className="ox-xs ox-muted">ลงชื่อแทน slot ที่ยกเลิก</span>
            {me.role === "ADMIN" && can("commission", "manage") && <BonusDecision r={r} compact />}
          </dd></>}
          {/* ส่วนที่ 2: เวลาไลฟ์จริง + ระยะเวลา · ป้ายในเวลา/นอกเวลา (ถ้าไม่ได้แสดงคู่กับค่าคอม) */}
          {r.status === "DONE" && <><dt>ไลฟ์จริง</dt><dd className="ox-num">{s.startTime} – {s.endTime} ({fmtMin(countedMinutes(s, r) ?? 0)})</dd></>}
          {r.status === "PARTIAL" && r.actualStart && <><dt>ไลฟ์จริง</dt><dd className="ox-num">{r.actualStart} – {r.actualEnd} ({fmtMin(countedMinutes(s, r) ?? 0)})</dd></>}
          {r.commission == null && r.status !== "CANCELLED" && r.status !== "HANDOVER" && (c.loaded || r.commissionInHours != null) && <><dt>ช่วงเวลา</dt><dd><span className={`ls-wh-pill ${whIn ? "is-in" : "is-out"}`}>{whIn ? "ในเวลา" : "นอกเวลา"}</span></dd></>}
          {r.status === "RELIVE" && <>
            <dt>รอบแรก</dt><dd className="ox-num">{fmtMin(r.reliveMin1 ?? 0)}{r.reliveSales1 != null && ` · ${fmtBaht(r.reliveSales1)}`}</dd>
            <dt>รอบที่ 2</dt><dd className="ox-num">{fmtMin(r.reliveMin2 ?? 0)}{r.reliveSales2 != null && ` · ${fmtBaht(r.reliveSales2)}`}</dd>
            <dt>รวมเวลา</dt><dd className="ox-num">{fmtMin(countedMinutes(s, r) ?? 0)}</dd>
          </>}
          {r.liveHostId !== r.hostId && <><dt>{r.status === "HANDOVER" ? "ส่งต่อให้" : "ไลฟ์แทนโดย"}</dt><dd>{r.liveHostName} <span className="ox-muted">(แทน {r.hostName})</span></dd></>}
          {r.note && <><dt>หมายเหตุ</dt><dd className="ls-report__note">{r.note}</dd></>}
          <dt>บันทึกโดย</dt><dd className="ox-xs ox-muted">{r.recordedByName}{r.recordedByAdmin && <span className="ls-admin-tag">แอดมินบันทึกแทน</span>} · {fmtTs(r.updatedAt)}</dd>
        </dl>
      )}
      {allowed && onEndNow && canEndEarly(s, nowAbs) ? (
        <div className="ls-report__btns">
          <Button variant="danger" className="ls-report__btn ls-report__end" onClick={onEndNow}><StopIcon />จบไลฟ์</Button>
          <Button variant="secondary" className="ls-report__btn" onClick={onEdit}><Edit size={16} />บันทึกผลการไลฟ์</Button>
        </div>
      ) : allowed && (r || started) && (
        <Button variant={r ? "secondary" : "primary"} className="ls-report__btn" onClick={onEdit}>
          <Edit size={16} />{r ? "แก้ไขผลการไลฟ์" : "บันทึกผลการไลฟ์"}
        </Button>
      )}
    </section>
  );
}

/** ยกเลิก / ส่งต่อ ไม่ต้องบันทึกในแอป: ทีมแก้ที่ชีตต้นทาง (ลบชื่อ/เปลี่ยนชื่อ MC) แล้วตารางอัปเดตตามรอบซิงก์ */
const STATUS_OPTIONS: { value: ReportStatus; label: string; hint: string; icon: typeof CheckCircle }[] = [
  { value: "DONE", label: "ไลฟ์ครบเวลา", hint: "ไม่ต้องกรอกเวลา", icon: CheckCircle },
  { value: "PARTIAL", label: "ไลฟ์ไม่ครบเวลา", hint: "ระบุเวลาจริง", icon: Time },
  { value: "RELIVE", label: "รีไลฟ์", hint: "ขึ้นไลฟ์ 2 รอบใน slot", icon: Refresh },
];

/** ฟอร์มบันทึกผลรอบไลฟ์ */
const StopIcon = () => <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden><rect x="6" y="6" width="12" height="12" rx="2" /></svg>;

export function ReportForm({ s, onDone, onCancel, endNow }: { s: Schedule; onDone: () => void; onCancel: () => void; endNow?: boolean }) {
  const { me, membersById, putReport, dropReport } = useStore();
  const toast = useToast();
  const { rules, installed, loaded } = useReportRules();
  const nowAbs = useMemo(nowAbsMin, []);
  const started = absInterval(s)[0] <= nowAbs;
  const owner = ownerOf(s);
  // คนที่ไลฟ์ = คนที่รับไลฟ์แทน/จอง Slot ว่าง (ถ้ามี) → ตามบันทึกเดิม → MC ของรอบตามชีต
  const liveHostId = liveHostOf(s);
  // จบไลฟ์ก่อนเวลา: เวลาจบ = ตอนนี้ · สถานะตามเวลาขั้นต่ำ (ถึง = ครบเวลา · ไม่ถึง = ไม่ครบเวลา)
  const endMode = !!endNow && canEndEarly(s, nowAbs);
  const [v, setV] = useState<ReportInput>(() => {
    if (endMode) return endNowInput(s, nowAbs, rules);
    const x = initialInput(s, nowAbs);
    return isLived(x.status) ? x : { ...x, status: "DONE" };
  });
  const [touched, setTouched] = useState(false);
  // กติกาเวลาโหลดจากฐานข้อมูลทีหลัง → คิดสถานะใหม่ (ถ้ายังไม่ได้แก้อะไร)
  useEffect(() => { if (endMode && loaded && !touched) setV((x) => ({ ...endNowInput(s, nowAbs, rules), sales: x.sales, note: x.note })); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);
  const [busy, setBusy] = useState(false);

  const set = <K extends keyof ReportInput>(k: K, val: ReportInput[K]) => setV((x) => ({ ...x, [k]: val }));
  const need = requiredMinutes(slotMinutes(s), rules);
  // รีไลฟ์ต้องใช้ฐานข้อมูลที่รัน supabase/013 แล้ว (ยังไม่รัน = ซ่อนตัวเลือก · บันทึกเดิมที่เป็นรีไลฟ์ยังแสดง)
  const options = STATUS_OPTIONS.filter((o) => o.value !== "RELIVE" || installed || !loaded || s.report?.status === "RELIVE");
  const reliveTotal = (Number(v.reliveMin1) || 0) + (Number(v.reliveMin2) || 0);
  const livedMin = countedMinutes(s, { status: v.status, actualStart: v.actualStart || null, actualEnd: v.actualEnd || null, reliveMin1: Number(v.reliveMin1) || null, reliveMin2: Number(v.reliveMin2) || null });
  const reliveSales = (parseSales(v.sales1) ?? 0) + (parseSales(v.sales2) ?? 0);
  const reliveShort = v.status === "RELIVE" && reliveTotal > 0 && reliveTotal < need;
  // supabase/032: แอดมินที่ไม่ได้ไลฟ์รอบนี้ไม่เห็น/ไม่กรอกยอด — บันทึกแล้วคงยอดเดิมที่ MC กรอกไว้
  const salesBlind = me.role === "ADMIN" && me.id !== liveHostId;
  const check = () => {
    const e = validateReport({ ...s, hostId: owner }, v, nowAbs, rules);
    if (salesBlind) { delete e.sales; delete e.sales1; delete e.sales2; }
    return e;
  };
  const errs = touched ? check() : {};

  async function submit() {
    setTouched(true);
    const e = check();
    if (Object.keys(e).length) return;
    setBusy(true);
    const liveName = membersById.get(liveHostId)?.name ?? liveHostId;
    const payload = toPayload(s, { ...v, liveHostId }, liveName);
    const res = await backend.saveReport(salesBlind ? { ...payload, sales: null, relive_sales1: null, relive_sales2: null } : payload);
    setBusy(false);
    if (!res.ok) { toast("danger", errorText(res)); return; }
    putReport((res as { report: LiveReport }).report);
    toast("success", "บันทึกผลการไลฟ์แล้ว");
    onDone();
  }

  async function clear() {
    if (!window.confirm("ล้างบันทึกของรอบนี้? รอบจะกลับเป็นของเจ้าของรอบตามตาราง และยอดที่บันทึกไว้จะหายไป")) return;
    setBusy(true);
    const res = await backend.clearReport(s.id);
    setBusy(false);
    if (!res.ok) { toast("danger", errorText(res)); return; }
    dropReport(s.id);
    toast("success", "ล้างบันทึกแล้ว");
    onDone();
  }

  return (
    <form className="ls-rform" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
      <fieldset className="ls-rform__status">
        <legend className="ox-label ox-label--required">ผลของรอบนี้</legend>
        <div className={`ls-rchoices${options.length === 3 ? " is-3" : ""}`} role="radiogroup">
          {options.map((o) => {
            const disabled = !started;
            const Ico = o.icon;
            return (
              <label key={o.value} className={`ls-rchoice is-${o.value.toLowerCase()}${v.status === o.value ? " is-active" : ""}${disabled ? " is-disabled" : ""}`}>
                <input type="radio" name="rstatus" value={o.value} checked={v.status === o.value} disabled={disabled} onChange={() => set("status", o.value)} />
                <Ico size={20} />
                <span><strong>{o.label}</strong><small>{disabled ? "ได้หลังเริ่มไลฟ์" : o.hint}</small></span>
              </label>
            );
          })}
        </div>
        {errs.status && <span className="ox-error">{errs.status}</span>}
        <p className="ls-rform__rule ox-xs">เวลาขั้นต่ำรอบนี้ <strong>{fmtMin(need)}</strong></p>
      </fieldset>


      {liveHostId !== owner && <p className="ox-xs ox-muted">ผู้ไลฟ์: {membersById.get(liveHostId)?.name ?? liveHostId} (ไลฟ์แทน {membersById.get(owner)?.name ?? owner})</p>}

      {v.status === "PARTIAL" && (
        <div className="ls-two-col ls-rform__times">
          <Field label="เริ่มไลฟ์จริง" required htmlFor="r-as" error={errs.actualStart}><input id="r-as" type="time" className="ox-control ox-num" value={v.actualStart} onChange={(e) => set("actualStart", e.target.value)} /></Field>
          <Field label="จบไลฟ์จริง" required htmlFor="r-ae" error={errs.actualEnd}><input id="r-ae" type="time" className="ox-control ox-num" value={v.actualEnd} onChange={(e) => set("actualEnd", e.target.value)} /></Field>
        </div>
      )}

      {v.status === "RELIVE" && (
        <div className="ls-relive">
          {([1, 2] as const).map((n) => {
            const mk = n === 1 ? "reliveMin1" : "reliveMin2", sk = n === 1 ? "sales1" : "sales2";
            return (
              <fieldset key={n} className="ls-relive__round">
                <legend>{n === 1 ? "ไลฟ์รอบแรก" : "ไลฟ์รอบที่ 2"}</legend>
                <Field label="ไลฟ์กี่นาที" required htmlFor={`r-m${n}`} error={errs[mk]}>
                  <div className="ls-unit-input"><input id={`r-m${n}`} className="ox-control ox-num" inputMode="numeric" autoComplete="off" placeholder="0" value={v[mk]} onChange={(e) => set(mk, e.target.value.replace(/\D/g, "").slice(0, 4))} aria-invalid={!!errs[mk]} /><span aria-hidden>นาที</span></div>
                </Field>
                {!salesBlind && <Field label="ยอดขาย (บาท)" required htmlFor={`r-s${n}`} error={errs[sk]}>
                  <div className="ls-money"><span aria-hidden>฿</span><input id={`r-s${n}`} className="ox-control ox-num" inputMode="decimal" autoComplete="off" placeholder="0" value={v[sk]} onChange={(e) => set(sk, e.target.value.replace(/[^\d.,]/g, ""))} aria-invalid={!!errs[sk]} /></div>
                </Field>}
              </fieldset>
            );
          })}
          <div className={`ls-relive__sum${reliveShort ? " is-short" : ""}`}>
            <span>รวมเวลา <strong className="ox-num">{fmtMin(reliveTotal)}</strong>{reliveTotal > 0 && (reliveShort ? ` · ไม่ถึงขั้นต่ำ ${fmtMin(need)}` : " · ถึงขั้นต่ำแล้ว")}</span>
            {!salesBlind && <span>ยอดรวม <strong className="ox-num">{fmtBaht(reliveSales)}</strong></span>}
          </div>
          <div className="ls-relive__comm"><CommissionPreview s={s} liveHostId={liveHostId} sales={reliveSales} minutes={livedMin} claim={!!v.bonusClaim} onClaim={(x) => set("bonusClaim", x)} /></div>
        </div>
      )}

      {salesBlind && <p className="ox-xs ox-muted ls-rform__blind">ยอดขายเป็นข้อมูลที่ MC บันทึกไว้ดูเอง — แอดมินไม่ต้องกรอก บันทึกแล้วยอดเดิมของ MC ยังอยู่</p>}

      {!salesBlind && (v.status === "DONE" || v.status === "PARTIAL") && (
        <Field label="ยอดขาย (บาท)" required htmlFor="r-sales" error={errs.sales} help="ไม่มียอดให้ใส่ 0">
          <div className="ls-money">
            <span aria-hidden>฿</span>
            <input id="r-sales" className="ox-control ox-num" inputMode="decimal" autoComplete="off" placeholder="0" value={v.sales} onChange={(e) => set("sales", e.target.value.replace(/[^\d.,]/g, ""))} aria-invalid={!!errs.sales} />
          </div>
        </Field>
      )}

      {(v.status === "DONE" || v.status === "PARTIAL") && <CommissionPreview s={s} liveHostId={liveHostId} sales={parseSales(v.sales)} minutes={livedMin} claim={!!v.bonusClaim} onClaim={(x) => set("bonusClaim", x)} />}

      <Field label={v.status === "PARTIAL" || reliveShort ? "เหตุผลที่ไลฟ์ไม่ครบ" : "หมายเหตุ"} required={v.status === "PARTIAL" || reliveShort} htmlFor="r-note" error={errs.note}>
        <textarea id="r-note" className="ox-control" rows={2} maxLength={500} value={v.note} placeholder={v.status === "PARTIAL" || reliveShort ? "เช่น เน็ตหลุด, ของหมด" : "ไม่บังคับ"} onChange={(e) => set("note", e.target.value)} aria-invalid={!!errs.note} />
      </Field>

      <div className="ls-rform__foot">
        {s.report && <Button type="button" variant="ghost" className="ls-rform__clear" disabled={busy} onClick={() => void clear()}><ErrorCircle size={16} />ล้างบันทึก</Button>}
        <span className="ls-rform__spacer" />
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>ยกเลิก</Button>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "กำลังบันทึก…" : "บันทึกผล"}</Button>
      </div>
    </form>
  );
}

/** การ์ด "ยอดขายของฉัน" — เห็นเฉพาะเจ้าตัว (เซิร์ฟเวอร์ส่งยอดมาเฉพาะรอบของคนที่ล็อกอิน) */
/** ไอคอนตา (แสดง/ซ่อน) */
export function EyeIcon({ off, size = 18 }: { off?: boolean; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
      {off && <path d="M3 3l18 18" />}
    </svg>
  );
}

const SALES_HIDDEN_KEY = "live-schedule:sales-hidden";

export function MySalesCard({ mine, today }: { mine: Schedule[]; today: string }) {
  const { shopsById, reportsState } = useStore();
  // ซ่อน/แสดงยอดขาย (จำค่าไว้ในเครื่อง) — ใช้ตอนเปิดแอปต่อหน้าคนอื่น
  const [hidden, setHidden] = useState(false);
  useEffect(() => { setHidden(storage.get<boolean>(SALES_HIDDEN_KEY) === true); }, []);
  const toggleHidden = () => setHidden((h) => { storage.set(SALES_HIDDEN_KEY, !h); return !h; });
  const [month, setMonth] = useState(today.slice(0, 7));
  const stat = useMemo(() => {
    const nowAbs = nowAbsMin();
    const inMonth = mine.filter((s) => s.date.startsWith(month));
    const withSales = inMonth.filter((s) => s.report?.sales != null);
    const total = withSales.reduce((a, s) => a + s.report!.sales!, 0);
    const ws = startOfWeek(today), we = addDays(ws, 7);
    const week = mine.filter((s) => s.date >= ws && s.date < we && s.report?.sales != null).reduce((a, s) => a + s.report!.sales!, 0);
    const shops = new Map<string, { id: string; total: number; count: number; platform: Schedule["platform"]; name: string }>();
    for (const s of withSales) {
      const x = shops.get(s.shopId) ?? { id: s.shopId, total: 0, count: 0, platform: s.platform, name: shopsById.get(s.shopId)?.name ?? s.shopName };
      x.total += s.report!.sales!; x.count += roundsOf(s); shops.set(s.shopId, x);
    }
    const pending = sumRounds(inMonth.filter((s) => needsReport(s, nowAbs)));
    const withComm = inMonth.filter((s) => s.report?.commission != null);
    const commission = withComm.length ? withComm.reduce((a, s) => a + s.report!.commission!, 0) : null;
    return { total, count: sumRounds(withSales), week, shops: [...shops.values()].sort((a, b) => b.total - a.total), pending, commission };
  }, [mine, month, today, shopsById]);

  if (reportsState === "off") return null;
  return (
    <section className="ox-card ls-sales" aria-labelledby="sales-h">
      <div className="ls-sales__head">
        <h2 id="sales-h">ยอดขายของฉัน</h2>
        <span className="ox-badge" title="คนอื่นในทีมไม่เห็นยอดของคุณ">เห็นเฉพาะคุณ</span>
        <button type="button" className="ls-sales__eye" onClick={toggleHidden} aria-pressed={hidden} aria-label={hidden ? "แสดงยอดขาย" : "ซ่อนยอดขาย"}>
          <EyeIcon off={!hidden} />{hidden ? "แสดง" : "ซ่อน"}
        </button>
      </div>
      {hidden ? (
        <button type="button" className="ls-sales__hidden" onClick={toggleHidden}>
          <span className="ls-sales__mask ox-num">฿ • • • • •</span>
          <span className="ox-muted ox-xs">ซ่อนยอดขายอยู่ · แตะเพื่อแสดง</span>
        </button>
      ) : reportsState === "error" ? <p className="ox-muted">โหลดยอดขายไม่ได้ ลองรีเฟรชอีกครั้ง</p> : reportsState === "loading" ? <div className="ox-skeleton" style={{ height: 120 }} /> : (
        <>
          <div className="ls-sales__month">
            <Button size="sm" variant="ghost" icon aria-label="เดือนก่อน" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft size={18} /></Button>
            <span>{fmtMonthName(month)}</span>
            <Button size="sm" variant="ghost" icon aria-label="เดือนถัดไป" disabled={month >= today.slice(0, 7)} onClick={() => setMonth(addMonths(month, 1))}><ChevronRight size={18} /></Button>
          </div>
          <div className="ls-sales__total ox-num">{fmtBaht(stat.total)}</div>
          <div className="ls-sales__minis">
            <div><span>รอบที่บันทึก</span><strong className="ox-num">{stat.count}</strong></div>
            <div><span>เฉลี่ย/รอบ</span><strong className="ox-num">{stat.count ? fmtBaht(Math.round(stat.total / stat.count)) : "—"}</strong></div>
            {month === today.slice(0, 7) && <div><span>สัปดาห์นี้</span><strong className="ox-num">{fmtBaht(stat.week)}</strong></div>}
            {stat.commission != null && <div className="is-comm"><span>ค่าคอมรวม</span><strong className="ox-num">{fmtBaht(Math.round(stat.commission * 100) / 100)}</strong></div>}
          </div>
          {stat.shops.length > 0 && (
            <ul className="ls-sales__shops">
              {stat.shops.map((x) => (
                <li key={x.id}>
                  <PlatformMark platform={x.platform} size={18} />
                  <span className="ls-sales__shop">{x.name}<small className="ox-muted"> · {x.count} รอบ</small></span>
                  <strong className="ox-num">{fmtBaht(x.total)}</strong>
                  <i style={{ width: `${stat.total ? (x.total / stat.total) * 100 : 0}%` }} aria-hidden />
                </li>
              ))}
            </ul>
          )}
          {stat.count === 0 && <p className="ox-muted ls-sales__empty">ยังไม่มียอดที่บันทึกใน{fmtMonthName(month)}</p>}
          {stat.pending > 0 && <p className="ox-xs ls-sales__pending">ยังไม่บันทึกยอดอีก {stat.pending} รอบในเดือนนี้ — ยอดรวมยังไม่ครบ</p>}
        </>
      )}
    </section>
  );
}

/** ยอดขายของฉัน (หน้าแรก MC มือถือ): ยอดรวม + ค่าคอมรวมของเดือนที่เลือก · กดเพื่อดูเพิ่มเติมในหน้าผลงาน */
export function HomeSalesCard({ mine, today }: { mine: Schedule[]; today: string }) {
  const { reportsState } = useStore();
  const [hidden, setHidden] = useState(false);
  useEffect(() => { setHidden(storage.get<boolean>(SALES_HIDDEN_KEY) === true); }, []);
  const toggleHidden = () => setHidden((h) => { storage.set(SALES_HIDDEN_KEY, !h); return !h; });
  const [month, setMonth] = useState(today.slice(0, 7));
  const stat = useMemo(() => {
    const nowAbs = nowAbsMin();
    const inMonth = mine.filter((s) => s.date.startsWith(month));
    const withSales = inMonth.filter((s) => s.report?.sales != null);
    const withComm = inMonth.filter((s) => s.report?.commission != null);
    return {
      total: withSales.reduce((a, s) => a + s.report!.sales!, 0),
      count: sumRounds(withSales),
      commission: withComm.length ? Math.round(withComm.reduce((a, s) => a + s.report!.commission!, 0) * 100) / 100 : null,
      pending: sumRounds(inMonth.filter((s) => needsReport(s, nowAbs))),
    };
  }, [mine, month]);
  if (reportsState === "off") return null;
  const href = `/team/summary?view=me&month=${month}`;
  return (
    <section className="ls-mc-card ls-home-sales" aria-labelledby="home-sales-h">
      <div className="ls-home-sales__head">
        <h2 id="home-sales-h">ยอดขายของฉัน</h2>
        <span className="ls-home-sales__only" title="คนอื่นในทีมไม่เห็นยอดของคุณ">เห็นเฉพาะคุณ</span>
        <button type="button" className="ls-sales__eye" onClick={toggleHidden} aria-pressed={hidden} aria-label={hidden ? "แสดงยอดขาย" : "ซ่อนยอดขาย"}>
          <EyeIcon off={!hidden} size={16} />{hidden ? "แสดง" : "ซ่อน"}
        </button>
      </div>
      <div className="ls-home-sales__month">
        <button type="button" aria-label="เดือนก่อน" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft size={18} /></button>
        <span>{fmtMonthName(month)}</span>
        <button type="button" aria-label="เดือนถัดไป" disabled={month >= today.slice(0, 7)} onClick={() => setMonth(addMonths(month, 1))}><ChevronRight size={18} /></button>
      </div>
      {reportsState === "error" ? <p className="ox-muted">โหลดยอดขายไม่ได้ ลองรีเฟรชอีกครั้ง</p> : reportsState === "loading" ? <div className="ox-skeleton" style={{ height: 96 }} /> : (
        <Link href={href} className="ls-home-sales__body" aria-label={`ดูผลงาน${fmtMonthName(month)}เพิ่มเติม`}>
          <span className="ls-home-sales__figs">
            <span className="is-sales"><small>ยอดขายรวม</small><strong className="ox-num">{hidden ? "฿ • • • •" : fmtBaht(stat.total)}</strong><em className="ox-num">{stat.count} รอบที่บันทึก</em></span>
            <span className="is-comm"><small>ค่าคอมรวม</small><strong className="ox-num">{hidden ? "฿ • • • •" : stat.commission != null ? fmtBaht(stat.commission) : "—"}</strong>
              {stat.pending > 0 ? <em className="is-warn">ยังไม่บันทึก {stat.pending} รอบ</em> : <em>&nbsp;</em>}</span>
          </span>
          <span className="ls-home-sales__more">ดูเพิ่มเติมในหน้าผลงาน<ChevronRight size={16} /></span>
        </Link>
      )}
    </section>
  );
}
