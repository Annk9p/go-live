"use client";
// ส่วนที่ 3: จัดการผลไลฟ์ (แอดมิน · หน้า "รายงาน")
// - แท็บ ทั้งหมด / รอ MC บันทึก / ขาดไลฟ์ / เสร็จแล้ว (มีจำนวน) · ตัวกรอง Shop / MC (เดือน + Platform ใช้ของหน้า)
// - เตือน MC (supabase/033) · บันทึกแทน = เปิดรายละเอียดรอบ (บันทึกแล้วขึ้นป้าย "แอดมินบันทึกแทน")
// - ระบุ "ไม่ขึ้นไลฟ์" ด้วยมือเท่านั้น: ยืนยัน + ใส่หมายเหตุ (ใช้ gl_slot_action NO_SHOW เดิม · มีประวัติ)
// - ไม่แสดงยอดขาย/ค่าคอมของ MC (supabase/032) · ไม่เปลี่ยนวิธีคิด "ขาดไลฟ์" (lib/slot-actions isMissed)
import { useCallback, useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { backend, errorText, type ReportNudge } from "@/lib/backend";
import { REPORT_LABEL } from "@/lib/live-report";
import { isMissed } from "@/lib/slot-actions";
import { absInterval, dayIndex, fmtD, nowBangkokMinutes, todayBangkok } from "@/lib/time";
import type { PlatformCode, Schedule } from "@/lib/types";
import { Button, Field, HostDot, Modal, PlatformMark, useToast } from "./ui";
import { useSlotAction } from "./SlotActions";
import { EventModal } from "./ScheduleBoard";

type Tab = "ALL" | "WAITING" | "MISSED" | "DONE";
type Row = { s: Schedule; tab: Exclude<Tab, "ALL"> | "OTHER"; label: string; tone: "ok" | "wait" | "miss" | "muted"; ended: boolean };

const TABS: { id: Tab; label: string }[] = [
  { id: "ALL", label: "ทั้งหมด" }, { id: "WAITING", label: "รอ MC บันทึก" }, { id: "MISSED", label: "ขาดไลฟ์" }, { id: "DONE", label: "เสร็จแล้ว" },
];
const fmtStamp = (iso: string) => new Date(iso).toLocaleString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("th-TH", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit" });

/** จัดรอบที่เริ่มแล้วเข้าแท็บ — ใช้สถานะเดิมของแอปทั้งหมด ไม่คิดใหม่ */
function classify(s: Schedule, nowAbs: number): Row {
  const ended = absInterval(s)[1] <= nowAbs;
  const r = s.report;
  if (r && (r.status === "DONE" || r.status === "PARTIAL" || r.status === "RELIVE")) return { s, tab: "DONE", label: r.status === "PARTIAL" ? "ไม่ครบเวลา" : REPORT_LABEL[r.status], tone: "ok", ended };
  if (s.action?.cancelKind === "NO_SHOW") return { s, tab: "MISSED", label: "ไม่ขึ้นไลฟ์ (แอดมินระบุ)", tone: "miss", ended };
  if (isMissed(s, nowAbs)) return { s, tab: "MISSED", label: "ขาดไลฟ์ (ไม่ยืนยัน)", tone: "miss", ended };
  if (r) return { s, tab: "OTHER", label: r.status === "CANCELLED" ? "ยกเลิก" : "ยกเลิก · ส่งต่อ", tone: "muted", ended };
  if (s.status === "CANCELLED") return { s, tab: "OTHER", label: "ยกเลิก", tone: "muted", ended };
  if (!ended) return { s, tab: "OTHER", label: "ยังไม่จบรอบ", tone: "muted", ended };
  return { s, tab: "WAITING", label: "รอบันทึกผล", tone: "wait", ended };
}

export function LiveReportAdmin({ month, platform }: { month: string; platform: PlatformCode | "ALL" }) {
  const { db, membersById, shopsById, reportsState, can } = useStore();
  const canManage = can("live_reports", "manage");   // supabase/034: ดูได้อย่างเดียว = ไม่มีปุ่มเตือน/บันทึกแทน/ขาดไลฟ์
  const toast = useToast();
  const [nowAbs] = useState(() => dayIndex(todayBangkok()) * 1440 + nowBangkokMinutes());
  const [tab, setTab] = useState<Tab>("WAITING");
  const [shop, setShop] = useState("ALL");
  const [host, setHost] = useState("ALL");
  const [open, setOpen] = useState<string | null>(null);
  const [noShow, setNoShow] = useState<Schedule | null>(null);
  const [nudges, setNudges] = useState<ReportNudge[]>([]);
  const [nudgeState, setNudgeState] = useState<"loading" | "ready" | "off">("loading");
  const [sending, setSending] = useState<string | null>(null);

  const loadNudges = useCallback(async () => {
    const r = await backend.reportNudges(`${month}-01`);
    if (r.ok) { setNudges(r.rows); setNudgeState("ready"); } else setNudgeState(r.error === "NOT_READY" ? "off" : "ready");
  }, [month]);
  useEffect(() => { void loadNudges(); }, [loadNudges]);
  const lastNudge = useMemo(() => {
    const m = new Map<string, ReportNudge>();
    for (const n of nudges) { const p = m.get(n.scheduleId); if (!p || p.createdAt < n.createdAt) m.set(n.scheduleId, n); }
    return m;
  }, [nudges]);

  // รอบของเดือน/Platform ที่เลือก และเริ่มแล้ว (ล่าสุดก่อน)
  const base = useMemo(() => db.schedules
    .filter((s) => !s.isDemo && !s.beforeStart && s.date.startsWith(month) && (platform === "ALL" || s.platform === platform) && absInterval(s)[0] <= nowAbs)
    .map((s) => classify(s, nowAbs))
    .sort((a, b) => absInterval(b.s)[0] - absInterval(a.s)[0]), [db.schedules, month, platform, nowAbs]);
  const shops = useMemo(() => [...new Set(base.map((r) => r.s.shopId))].map((id) => ({ id, name: shopsById.get(id)?.name ?? base.find((r) => r.s.shopId === id)!.s.shopName })).sort((a, b) => a.name.localeCompare(b.name, "th")), [base, shopsById]);
  const hosts = useMemo(() => [...new Set(base.map((r) => r.s.hostId))].map((id) => ({ id, name: membersById.get(id)?.nickname || membersById.get(id)?.name || id })).sort((a, b) => a.name.localeCompare(b.name, "th")), [base, membersById]);
  const filtered = useMemo(() => base.filter((r) => (shop === "ALL" || r.s.shopId === shop) && (host === "ALL" || r.s.hostId === host || r.s.origHostId === host)), [base, shop, host]);
  const counts = useMemo(() => {
    const c: Record<Tab, number> = { ALL: filtered.length, WAITING: 0, MISSED: 0, DONE: 0 };
    for (const r of filtered) if (r.tab !== "OTHER") c[r.tab]++;
    return c;
  }, [filtered]);
  const rows = tab === "ALL" ? filtered : filtered.filter((r) => r.tab === tab);

  async function remind(s: Schedule) {
    setSending(s.id);
    const r = await backend.remindReport({ id: s.id, date: s.date, startTime: s.startTime, endTime: s.endTime, status: s.status, report: s.report, hostId: s.hostId, hostName: s.hostName });
    setSending(null);
    if (!r.ok) { toast("danger", r.error === "TOO_MANY" ? "เพิ่งเตือนรอบนี้ไป — เตือนซ้ำได้ทุก 30 นาที" : r.error === "NOT_READY" ? "ยังไม่ได้ติดตั้งการเตือน — รัน supabase/033 ใน Supabase" : errorText(r)); return; }
    setNudges((x) => [...x, r.nudge]);
    toast("success", `ส่งแจ้งเตือนถึง ${s.hostName} แล้ว (${r.devices} เครื่อง)`);
  }

  const owner = (s: Schedule) => membersById.get(s.hostId);
  return (
    <section className="ox-card ls-radmin" aria-labelledby="radmin-h">
      <div className="ox-card__body">
        <div className="ls-radmin__head">
          <h2 id="radmin-h" className="ls-comm-admin__h">จัดการผลไลฟ์</h2>
          <p className="ox-xs ox-muted">รอบที่เริ่มแล้วในเดือนที่เลือก · ไม่แสดงยอดขาย/ค่าคอมของ MC · กดแถวเพื่อดูรายละเอียดหรือบันทึกแทน</p>
        </div>
        {reportsState === "off" && <div className="ox-alert ox-alert--warning">ยังไม่ได้เชื่อมต่อฐานข้อมูลผลไลฟ์</div>}
        <div className="ls-radmin__bar">
          <div className="ls-radmin__tabs" role="tablist" aria-label="สถานะผลไลฟ์">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`ls-radmin__tab is-${t.id.toLowerCase()}${tab === t.id ? " is-active" : ""}`} onClick={() => setTab(t.id)}>
                {t.label}<span className="ox-num">{counts[t.id]}</span>
              </button>
            ))}
          </div>
          <label className="ls-filter-field"><span className="ox-label">Shop</span>
            <select className="ox-control" value={shop} onChange={(e) => setShop(e.target.value)}>
              <option value="ALL">ทุกร้าน</option>{shops.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <label className="ls-filter-field"><span className="ox-label">MC</span>
            <select className="ox-control" value={host} onChange={(e) => setHost(e.target.value)}>
              <option value="ALL">ทุกคน</option>{hosts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        </div>
        {nudgeState === "off" && <p className="ox-xs ox-muted">ปุ่ม “เตือน MC” ใช้ได้หลังรัน supabase/033 ใน Supabase</p>}
        <div className="ox-table-wrap ls-radmin__wrap">
          <table className="ox-table ls-radmin__table">
            <thead><tr><th>รอบ</th><th>ร้าน</th><th>MC</th><th>สถานะ</th><th>ยืนยัน</th><th>ผู้บันทึกล่าสุด</th><th className="is-act">จัดการ</th></tr></thead>
            <tbody>
              {rows.slice(0, 300).map(({ s, tab: t, label, tone }) => {
                const r = s.report;
                const nudge = lastNudge.get(s.id);
                const canAct = canManage && (t === "WAITING" || (t === "MISSED" && s.action?.cancelKind !== "NO_SHOW"));
                return (
                  <tr key={s.id} className={`is-${tone}`}>
                    <td><button type="button" className="ls-radmin__open ox-num" onClick={() => setOpen(s.id)}>{fmtD(s.date)} {s.startTime}–{s.endTime}</button></td>
                    <td><span className="ls-radmin__shop"><PlatformMark platform={s.platform} size={16} />{shopsById.get(s.shopId)?.name ?? s.shopName}</span></td>
                    <td><span className="ls-radmin__mc"><HostDot color={owner(s)?.color ?? "var(--omnix-fg-muted)"} />{s.hostName}</span>{s.origHostName && <small className="ox-muted"> (แทน {s.origHostName})</small>}</td>
                    <td><span className={`ls-sch-chip is-${tone === "ok" ? "ok" : tone === "wait" ? "wait" : tone === "miss" ? "open" : "cancel"}`}>{label}</span>
                      {s.action?.cancelKind === "NO_SHOW" && s.action.note && <small className="ox-muted ls-radmin__note">“{s.action.note}”</small>}</td>
                    <td className="ox-num ls-radmin__conf" data-l="ยืนยัน">{s.action?.confirmedAt ? fmtTime(s.action.confirmedAt) : <span className="ox-muted">—</span>}</td>
                    <td className="ls-radmin__bycell" data-l="บันทึกล่าสุด">{r ? <span className="ls-radmin__by">
                      <span>{r.recordedByName}{r.recordedByAdmin && <span className="ls-admin-tag">แอดมินบันทึกแทน</span>}</span>
                      <small className="ox-muted ox-num">{fmtStamp(r.updatedAt)}</small></span> : <span className="ox-muted">—</span>}</td>
                    <td className="is-act">
                      {canAct ? <span className="ls-radmin__acts">
                        <Button size="sm" disabled={sending === s.id || nudgeState === "off"} onClick={() => void remind(s)}>{sending === s.id ? "กำลังส่ง…" : "เตือน MC"}</Button>
                        <Button size="sm" onClick={() => setOpen(s.id)}>บันทึกแทน</Button>
                        <Button size="sm" variant="ghost" className="ls-radmin__noshow" onClick={() => setNoShow(s)}>ขาดไลฟ์</Button>
                        {nudge && <small className="ox-muted ox-num">เตือนแล้ว {fmtStamp(nudge.createdAt)} · {nudge.sentByName}</small>}
                      </span> : <Button size="sm" onClick={() => setOpen(s.id)}>ดูรายละเอียด</Button>}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && <tr><td colSpan={7} className="ox-muted">{tab === "WAITING" ? "ไม่มีรอบที่รอ MC บันทึก" : tab === "MISSED" ? "ไม่มีรอบที่ขาดไลฟ์" : "ไม่มีรายการ"}</td></tr>}
            </tbody>
          </table>
        </div>
        {rows.length > 300 && <p className="ox-xs ox-muted">แสดง 300 รายการล่าสุด — ใช้ตัวกรองเพื่อดูรายการอื่น</p>}
      </div>
      {open && <EventModal id={open} onClose={() => setOpen(null)} onOpen={setOpen} />}
      {noShow && <NoShowModal s={noShow} onClose={() => setNoShow(null)} />}
    </section>
  );
}

/** ระบุว่า MC ไม่ขึ้นไลฟ์ — ต้องใส่หมายเหตุ และยืนยันก่อนบันทึก */
function NoShowModal({ s, onClose }: { s: Schedule; onClose(): void }) {
  const { busy, run } = useSlotAction();
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const err = touched && !note.trim() ? "ใส่เหตุผล/สิ่งที่ตรวจสอบแล้ว" : null;
  async function submit() {
    setTouched(true);
    if (!note.trim()) return;
    if (await run(s, "NO_SHOW", { note: note.trim() }, `บันทึก ${s.hostName} ไม่ขึ้นไลฟ์แล้ว`)) onClose();
  }
  return (
    <Modal title="ระบุว่าไม่ขึ้นไลฟ์" onClose={onClose} foot={<>
      <Button disabled={busy} onClick={onClose}>ยกเลิก</Button>
      <Button variant="danger" disabled={busy} onClick={() => void submit()}>{busy ? "กำลังบันทึก…" : "ยืนยัน ไม่ขึ้นไลฟ์"}</Button>
    </>}>
      <div className="ls-radmin__confirm">
        <p><strong>{s.hostName}</strong> · <span className="ox-num">{fmtD(s.date)} {s.startTime}–{s.endTime}</span> · {s.shopName}</p>
        <div className="ox-alert ox-alert--warning">ใช้เมื่อตรวจสอบแล้วว่า MC ไม่ได้ขึ้นไลฟ์จริง · ถ้า MC แค่ลืมบันทึก ให้กด “เตือน MC” แทน · ระบบบันทึกชื่อแอดมินและเวลาไว้ · คืนสถานะได้ในส่วน “การยกเลิก / คนแทน / ไม่ขึ้นไลฟ์” ด้านล่าง</div>
        <Field label="หมายเหตุ" required htmlFor="ns-note" error={err}>
          <textarea id="ns-note" className="ox-control" rows={3} maxLength={300} value={note} placeholder="เช่น โทรไม่ติด ไม่มีไลฟ์ในช่อง" onChange={(e) => setNote(e.target.value)} aria-invalid={!!err} />
        </Field>
      </div>
    </Modal>
  );
}
