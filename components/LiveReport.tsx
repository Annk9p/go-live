"use client";
// บันทึกผลรอบไลฟ์: สรุปผล (ในหน้ารายละเอียดรอบ) + ฟอร์มบันทึก (ไลฟ์ครบ / ไม่ครบเวลา / ยกเลิก / ส่งต่อ) + ยืนยันด้วย PIN
import { useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import type { Schedule } from "@/lib/types";
import { absInterval, dayIndex, fmtHours, fmtTs, nowBangkokMinutes, todayBangkok } from "@/lib/time";
import { actualMinutes, canRecord, fmtBaht, initialInput, needsReport, ownerOf, REPORT_LABEL, toPayload, validateReport, type LiveReport, type ReportInput, type ReportStatus } from "@/lib/live-report";
import { backend, backendMode, errorText, savedPin } from "@/lib/backend";
import { overlaps } from "@/lib/conflicts";
import { Button, Field, useToast } from "./ui";
import { CheckCircle, Edit, ErrorCircle, Swap, Time, X } from "./icons";

const nowAbsMin = () => dayIndex(todayBangkok()) * 1440 + nowBangkokMinutes();

/** ป้ายสถานะผลไลฟ์แบบสั้น (ใช้ในรายการ) */
export function ReportBadge({ s, pending }: { s: Schedule; pending?: boolean }) {
  const r = s.report;
  if (!r) return pending ? <span className="ox-badge ox-badge--warning">รอบันทึกยอด</span> : null;
  const sales = r.sales != null ? ` · ${fmtBaht(r.sales)}` : "";
  if (r.status === "DONE") return <span className="ox-badge ox-badge--success ox-num">{REPORT_LABEL.DONE}{sales}</span>;
  if (r.status === "PARTIAL") return <span className="ox-badge ox-badge--warning ox-num">ไม่ครบเวลา{sales}</span>;
  if (r.status === "CANCELLED") return <span className="ox-badge">ยกเลิก</span>;
  return <span className="ox-badge ox-badge--info">ส่งต่อ → {r.liveHostName}</span>;
}

/** ส่วน "ผลการไลฟ์" ในหน้ารายละเอียดรอบ */
export function ReportSection({ s, onEdit }: { s: Schedule; onEdit: () => void }) {
  const { me, reportsState } = useStore();
  const r = s.report;
  const allowed = canRecord(me, ownerOf(s), r);
  const nowAbs = nowAbsMin();
  const started = absInterval(s)[0] <= nowAbs;

  if (reportsState === "off") return me.role === "ADMIN" ? <p className="ox-xs ox-muted">ยังไม่ได้เชื่อมต่อฐานข้อมูลสำหรับบันทึกยอดขาย</p> : null;
  return (
    <section className={`ls-report${r ? ` is-${r.status.toLowerCase()}` : needsReport(s, nowAbs) ? " is-pending" : ""}`} aria-label="ผลการไลฟ์">
      <div className="ls-report__head">
        <strong>ผลการไลฟ์</strong>
        {r && <ReportBadge s={s} />}
      </div>
      {reportsState === "error" && <p className="ox-xs ox-muted">โหลดบันทึกล่าสุดไม่ได้ — ข้อมูลอาจไม่ใช่ล่าสุด</p>}
      {!r ? (
        <p className="ox-muted ls-report__empty">
          {needsReport(s, nowAbs) ? "รอบนี้จบแล้ว ยังไม่ได้บันทึกยอดขาย" : started ? "กำลังไลฟ์ — บันทึกยอดได้เมื่อจบรอบ" : "ยังไม่ถึงเวลาไลฟ์ · แจ้งยกเลิกหรือส่งต่อให้คนอื่นไลฟ์แทนล่วงหน้าได้"}
        </p>
      ) : (
        <dl className="ls-report__kv">
          {r.sales != null && <><dt>ยอดขาย</dt><dd className="ls-report__sales ox-num">{fmtBaht(r.sales)}</dd></>}
          {r.status === "PARTIAL" && r.actualStart && <><dt>ไลฟ์จริง</dt><dd className="ox-num">{r.actualStart} – {r.actualEnd} ({fmtHours(actualMinutes(r) ?? 0)})</dd></>}
          {r.liveHostId !== r.hostId && <><dt>{r.status === "HANDOVER" ? "ส่งต่อให้" : "ไลฟ์แทนโดย"}</dt><dd>{r.liveHostName} <span className="ox-muted">(แทน {r.hostName})</span></dd></>}
          {r.note && <><dt>หมายเหตุ</dt><dd className="ls-report__note">{r.note}</dd></>}
          <dt>บันทึกโดย</dt><dd className="ox-xs ox-muted">{r.recordedByName} · {fmtTs(r.updatedAt)}</dd>
        </dl>
      )}
      {allowed && (
        <Button variant={r ? "secondary" : "primary"} className="ls-report__btn" onClick={onEdit}>
          <Edit size={16} />{r ? "แก้ไขผลการไลฟ์" : started ? "บันทึกผลการไลฟ์" : "แจ้งยกเลิก / ส่งต่อ"}
        </Button>
      )}
    </section>
  );
}

const STATUS_OPTIONS: { value: ReportStatus; label: string; hint: string; icon: typeof CheckCircle }[] = [
  { value: "DONE", label: "ไลฟ์ครบ", hint: "ตามเวลาที่กำหนด", icon: CheckCircle },
  { value: "PARTIAL", label: "ไลฟ์ไม่ครบเวลา", hint: "ระบุเวลาจริง", icon: Time },
  { value: "CANCELLED", label: "ยกเลิก", hint: "รอบนี้ไม่ได้ไลฟ์", icon: X },
  { value: "HANDOVER", label: "ส่งต่อให้คนอื่น", hint: "มีคนไลฟ์แทน", icon: Swap },
];

/** ฟอร์มบันทึกผลรอบไลฟ์ */
export function ReportForm({ s, onDone, onCancel }: { s: Schedule; onDone: () => void; onCancel: () => void }) {
  const { me, hosts, membersById, putReport, dropReport, db } = useStore();
  const toast = useToast();
  const nowAbs = useMemo(nowAbsMin, []);
  const started = absInterval(s)[0] <= nowAbs;
  const owner = ownerOf(s);
  // คนที่ไลฟ์จริงเมื่อไม่ได้เลือก "ส่งต่อ" = คนที่รับไลฟ์แทนครั้งก่อน (ถ้ามี) หรือเจ้าของรอบ
  const baseLive = s.report?.liveHostId ?? owner;
  const [v, setV] = useState<ReportInput>(() => initialInput(s, nowAbs));
  const [touched, setTouched] = useState(false);
  const [pin, setPin] = useState("");
  const [remember, setRemember] = useState(true);
  const [usingSaved, setUsingSaved] = useState(false);
  const [pinErr, setPinErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const p = savedPin.get(me.id); if (p) { setPin(p); setUsingSaved(true); } }, [me.id]);

  const set = <K extends keyof ReportInput>(k: K, val: ReportInput[K]) => setV((x) => ({ ...x, [k]: val }));
  const errs = touched ? validateReport({ ...s, hostId: owner }, v, nowAbs) : {};
  const lived = v.status === "DONE" || v.status === "PARTIAL";
  const liveHostId = v.status === "HANDOVER" ? v.liveHostId : baseLive;
  const candidates = hosts.filter((h) => h.active && h.id !== owner);
  // Host ที่มีไลฟ์อื่นทับช่วงเวลานี้อยู่แล้ว (ส่งต่อให้ได้ แต่จะขึ้นเป็นเวลาซ้อน)
  const busyHosts = useMemo(() => {
    const [a, b] = absInterval(s);
    return new Set(db.schedules.filter((x) => x.id !== s.id && x.status !== "CANCELLED" && overlaps(a, b, ...absInterval(x))).map((x) => x.hostId));
  }, [db.schedules, s]);

  async function submit() {
    setTouched(true);
    const e = validateReport({ ...s, hostId: owner }, v, nowAbs);
    if (Object.keys(e).length) return;
    if (!/^\d{4}$/.test(pin)) { setPinErr("กรอก PIN 4 หลัก"); return; }
    setBusy(true); setPinErr(null);
    const liveName = membersById.get(liveHostId)?.name ?? liveHostId;
    const res = await backend.saveReport({ id: me.id, name: me.name }, pin, toPayload(s, { ...v, liveHostId }, liveName));
    setBusy(false);
    if (!res.ok) {
      if (res.error === "BAD_PIN" || res.error === "LOCKED" || res.error === "NO_PIN") { savedPin.clear(me.id); setUsingSaved(false); setPin(""); setPinErr(errorText(res)); }
      else toast("danger", errorText(res));
      return;
    }
    if (remember) savedPin.set(me.id, pin); else savedPin.clear(me.id);
    putReport((res as { report: LiveReport }).report);
    toast("success", v.status === "HANDOVER" ? `ส่งต่อรอบนี้ให้ ${liveName} แล้ว` : "บันทึกผลการไลฟ์แล้ว");
    onDone();
  }

  async function clear() {
    if (!/^\d{4}$/.test(pin)) { setPinErr("กรอก PIN 4 หลักเพื่อยืนยันการล้างบันทึก"); return; }
    if (!window.confirm("ล้างบันทึกของรอบนี้? รอบจะกลับเป็นของเจ้าของรอบตามตาราง และยอดที่บันทึกไว้จะหายไป")) return;
    setBusy(true);
    const res = await backend.clearReport(me.id, pin, s.id);
    setBusy(false);
    if (!res.ok) { setPinErr(errorText(res)); return; }
    dropReport(s.id);
    toast("success", "ล้างบันทึกแล้ว");
    onDone();
  }

  return (
    <form className="ls-rform" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
      <fieldset className="ls-rform__status">
        <legend className="ox-label ox-label--required">ผลของรอบนี้</legend>
        <div className="ls-rchoices" role="radiogroup">
          {STATUS_OPTIONS.map((o) => {
            const disabled = !started && (o.value === "DONE" || o.value === "PARTIAL");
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
      </fieldset>

      {v.status === "HANDOVER" && (
        <Field label="ส่งต่อให้ใครไลฟ์แทน" required htmlFor="r-live" error={errs.liveHostId} help={busyHosts.has(v.liveHostId) ? <span className="ox-error">คนนี้มีไลฟ์อื่นช่วงเวลาเดียวกัน — จะขึ้นเป็นเวลาซ้อน</span> : "รอบนี้จะไปขึ้นในตารางของคนที่รับไลฟ์แทน และเขาบันทึกยอดต่อได้"}>
          <select id="r-live" className="ox-control" value={v.liveHostId} onChange={(e) => set("liveHostId", e.target.value)} aria-invalid={!!errs.liveHostId}>
            <option value="">— เลือก Host —</option>
            {[...candidates.filter((h) => !busyHosts.has(h.id)), ...candidates.filter((h) => busyHosts.has(h.id))].map((h) => <option key={h.id} value={h.id}>{h.name}{h.nickname && h.nickname !== h.name ? ` (${h.nickname})` : ""}{busyHosts.has(h.id) ? " · ติดไลฟ์ช่วงนี้" : ""}</option>)}
          </select>
        </Field>
      )}

      {lived && liveHostId !== owner && <p className="ox-xs ox-muted">ผู้ไลฟ์: {membersById.get(liveHostId)?.name ?? liveHostId} (ไลฟ์แทน {membersById.get(owner)?.name ?? owner})</p>}

      {v.status === "PARTIAL" && (
        <div className="ls-two-col ls-rform__times">
          <Field label="เริ่มไลฟ์จริง" required htmlFor="r-as" error={errs.actualStart}><input id="r-as" type="time" className="ox-control ox-num" value={v.actualStart} onChange={(e) => set("actualStart", e.target.value)} /></Field>
          <Field label="จบไลฟ์จริง" required htmlFor="r-ae" error={errs.actualEnd}><input id="r-ae" type="time" className="ox-control ox-num" value={v.actualEnd} onChange={(e) => set("actualEnd", e.target.value)} /></Field>
        </div>
      )}

      {lived && (
        <Field label="ยอดขาย (บาท)" required htmlFor="r-sales" error={errs.sales} help="ไม่มียอดให้ใส่ 0">
          <div className="ls-money">
            <span aria-hidden>฿</span>
            <input id="r-sales" className="ox-control ox-num" inputMode="decimal" autoComplete="off" placeholder="0" value={v.sales} onChange={(e) => set("sales", e.target.value.replace(/[^\d.,]/g, ""))} aria-invalid={!!errs.sales} />
          </div>
        </Field>
      )}

      <Field label={v.status === "CANCELLED" || v.status === "PARTIAL" ? "เหตุผล" : "หมายเหตุ"} required={v.status === "CANCELLED" || v.status === "PARTIAL"} htmlFor="r-note" error={errs.note}>
        <textarea id="r-note" className="ox-control" rows={2} maxLength={500} value={v.note} placeholder={v.status === "CANCELLED" ? "เช่น ไม่สบาย, ระบบล่ม, ร้านงดไลฟ์" : v.status === "PARTIAL" ? "เช่น เน็ตหลุด, ของหมด" : "ไม่บังคับ"} onChange={(e) => set("note", e.target.value)} aria-invalid={!!errs.note} />
      </Field>

      <div className="ls-rform__pin">
        <Field label={`PIN ของ ${me.nickname || me.name}`} required htmlFor="r-pin" error={pinErr} help={usingSaved ? "ใช้ PIN ที่จำไว้บนเครื่องนี้" : backendMode === "local-dev" ? "โหมดทดสอบในเครื่อง: PIN = 1234" : undefined}>
          <div className="ls-pin-row">
            <input id="r-pin" className="ox-control ox-num ls-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={pin} placeholder="••••" aria-invalid={!!pinErr}
              onChange={(e) => { setPin(e.target.value.replace(/\D/g, "").slice(0, 4)); setUsingSaved(false); setPinErr(null); }} />
            <label className="ox-check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />จำ PIN บนเครื่องนี้</label>
          </div>
        </Field>
      </div>

      <div className="ls-rform__foot">
        {s.report && <Button type="button" variant="ghost" className="ls-rform__clear" disabled={busy} onClick={() => void clear()}><ErrorCircle size={16} />ล้างบันทึก</Button>}
        <span className="ls-rform__spacer" />
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>ยกเลิก</Button>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "กำลังบันทึก…" : v.status === "HANDOVER" ? "ส่งต่อรอบนี้" : "บันทึกผล"}</Button>
      </div>
    </form>
  );
}

/** แอดมินตั้ง / รีเซ็ต PIN ให้ Host (ยืนยันด้วย PIN ของแอดมินเอง) */
export function SetPinModal({ host, onClose, onDone }: { host: { id: string; name: string }; onClose: () => void; onDone: () => void }) {
  const { me } = useStore();
  const toast = useToast();
  const [pin, setPin] = useState("");
  const [mine, setMine] = useState(() => savedPin.get(me.id) ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const digits = (x: string) => x.replace(/\D/g, "").slice(0, 4);
  async function submit() {
    if (!/^\d{4}$/.test(pin)) { setErr("PIN ใหม่ต้องเป็นตัวเลข 4 หลัก"); return; }
    if (!/^\d{4}$/.test(mine)) { setErr("กรอก PIN ของคุณเพื่อยืนยัน"); return; }
    setBusy(true);
    const r = await backend.setPin(me.id, mine, host.id, pin);
    setBusy(false);
    if (!r.ok) { setErr(errorText(r)); return; }
    if (host.id === me.id) savedPin.clear(me.id);
    toast("success", `ตั้ง PIN ให้ ${host.name} แล้ว — แจ้ง PIN นี้ให้เจ้าตัวทราบ`);
    onDone();
  }
  return (
    <div className="ox-modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="ox-modal" role="dialog" aria-modal="true" aria-label={`ตั้ง PIN ให้ ${host.name}`} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="ox-modal__head">ตั้ง PIN ให้ {host.name}</div>
        <div className="ox-modal__body">
          <Field label="PIN ใหม่ (ตัวเลข 4 หลัก)" required htmlFor="np" help="Host ใช้ PIN นี้ยืนยันตอนบันทึกยอดขาย · ตั้งซ้ำได้ถ้าลืม">
            <input id="np" className="ox-control ox-num ls-pin" inputMode="numeric" autoComplete="off" maxLength={4} value={pin} onChange={(e) => { setPin(digits(e.target.value)); setErr(null); }} autoFocus />
          </Field>
          <Field label={`PIN ของคุณ (${me.nickname || me.name})`} required htmlFor="ap" error={err} help={backendMode === "local-dev" ? "โหมดทดสอบในเครื่อง: PIN = 1234" : undefined}>
            <input id="ap" className="ox-control ox-num ls-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={mine} onChange={(e) => { setMine(digits(e.target.value)); setErr(null); }} />
          </Field>
        </div>
        <div className="ox-modal__foot">
          <Button type="button" variant="secondary" onClick={onClose}>ยกเลิก</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? "กำลังบันทึก…" : "บันทึก PIN"}</Button>
        </div>
      </form>
    </div>
  );
}
