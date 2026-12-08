"use client";
// แอดมิน: ตั้งค่าค่าคอมมิชชัน (supabase/015 + 016)
// - รออนุมัติค่าคอมพิเศษ (MC ลงชื่อแทน slot ที่ยกเลิก)
// - อัตรา % ตามแพลตฟอร์ม × ประเภท MC + ขั้นยอดนอกเวลา + ค่าคอมพิเศษ · ช่วงเวลาค่าคอมพิเศษ
// - ประเภท MC ใน / MC นอก + วัน-เวลาทำงาน รายคน (เลือกหลายคนแล้วตั้งทีเดียวได้)
// - คำนวณค่าคอมใหม่ของรอบที่บันทึกแล้ว
import { useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { backend, errorText } from "@/lib/backend";
import { bonusKey, COMMISSION_PLATFORMS, commissionFor, configToSettings, DEFAULT_SCHEDULE, fmtClock, fmtRate, GLOBAL_KEYS, MC_TYPE_LABEL, MC_TYPES, parseClock, ruleKey, validSchedule, validValue, WORK_DAYS, WORK_DAYS_LABEL, WORK_DAYS_SHORT, type McType, type WorkSchedule } from "@/lib/commission";
import { fmtBaht } from "@/lib/live-report";
import { todayBangkok } from "@/lib/time";
import { PLATFORMS, type PlatformCode } from "@/lib/types";
import { Avatar, Button, Card, Field, PlatformMark, SectionTitle, useToast } from "./ui";
import { BonusDecision, useCommission } from "./LiveReport";

const platformName = (p: PlatformCode) => PLATFORMS.find((x) => x.code === p)?.name ?? p;
const cleanNum = (s: string, dp: number) => {
  const t = s.replace(/[^\d.]/g, "");
  if (dp === 0) return t.replace(/\./g, "").slice(0, 8);
  const [a, b] = t.split(".");
  return b === undefined ? a.slice(0, 3) : `${a.slice(0, 3)}.${b.slice(0, dp)}`;
};
const CLOCK_KEYS = new Set<string>(Object.values(GLOBAL_KEYS));

export function CommissionCard() {
  const c = useCommission();
  return (
    <Card className="ls-comm-admin">
      <SectionTitle title="ค่าคอมมิชชัน MC" />
      {c.loaded && !c.installed ? (
        <div className="ox-alert ox-alert--warning">ฐานข้อมูลยังไม่ได้ติดตั้งค่าคอมแบบแยกแพลตฟอร์ม — รัน supabase/015-commission-platform.sql ใน Supabase ก่อน · ระหว่างนี้ MC จะยังไม่เห็นค่าคอม</div>
      ) : (
        <>
          <p className="ox-muted ox-xs">ค่าคอม = ยอดขายของรอบ × % · รีไลฟ์ใช้ยอดรวม 2 รอบ · ใช้ <strong>วันและเวลาเริ่ม slot</strong> เทียบกับวัน-เวลาทำงานของ MC คนที่ไลฟ์ ตัดสินว่าในเวลาหรือนอกเวลา · MC เห็นเฉพาะของตัวเอง · แก้อัตราแล้วมีผลกับรอบที่บันทึกหลังจากนี้ (รอบเก่ากด "คำนวณค่าคอมใหม่")</p>
          <BonusQueue />
          <RatesEditor />
          <McTypeTable />
          <Recalc />
        </>
      )}
    </Card>
  );
}

/* ---------- รออนุมัติค่าคอมพิเศษ ---------- */
function BonusQueue() {
  const { schedulesById, shopsById } = useStore();
  const c = useCommission();
  const items = useMemo(() => [...schedulesById.values()]
    .filter((s) => s.report?.bonusClaim && s.report.bonusStatus === "PENDING")
    .sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime)), [schedulesById]);
  return (
    <div className="ls-comm-admin__block">
      <h3 className="ls-comm-admin__h">รออนุมัติค่าคอมพิเศษ <span className={`ls-comm-count${items.length ? " is-on" : ""}`}>{items.length}</span></h3>
      {items.length === 0 ? <p className="ox-xs ox-muted">ไม่มีคำขอค้าง · MC ติ๊ก "ลงชื่อแทน slot ที่ถูกยกเลิก" ตอนบันทึกผล แล้วคำขอจะมาขึ้นที่นี่</p> : (
        <ul className="ls-bonus-list">
          {items.map((s) => {
            const r = s.report!;
            const type = c.typeOf(r.liveHostId);
            const after = r.sales != null ? commissionFor(s, r.sales, type, c.config, c.scheduleOf(r.liveHostId), true) : null;
            return (
              <li key={s.id}>
                <PlatformMark platform={s.platform} size={18} />
                <div className="ls-bonus-list__main">
                  <strong>{r.liveHostName}</strong>
                  <span className="ox-xs ox-muted ox-num">{s.date.slice(8)}/{s.date.slice(5, 7)} · {s.startTime}–{s.endTime} · {shopsById.get(s.shopId)?.name ?? s.shopName}</span>
                </div>
                <div className="ls-bonus-list__num ox-num">
                  <span>{r.sales != null ? fmtBaht(r.sales) : "—"}</span>
                  {after && <small className="ox-muted">ค่าคอม {fmtBaht(r.commission ?? 0)} → {fmtBaht(after.amount)}</small>}
                </div>
                <BonusDecision r={r} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/* ---------- อัตรา % ---------- */
function RatesEditor() {
  const c = useCommission();
  const toast = useToast();
  const init = () => Object.fromEntries(Object.entries(configToSettings(c.config)).map(([k, v]) => [k, CLOCK_KEYS.has(k) ? fmtClock(v) : String(v)]));
  const [draft, setDraft] = useState<Record<string, string>>(init);
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(init()), [c.config]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: string, v: string) => setDraft((d) => ({ ...d, [k]: v }));
  const saved = configToSettings(c.config);

  async function save() {
    const values: Record<string, number> = {};
    for (const [k, raw] of Object.entries(draft)) {
      const n = CLOCK_KEYS.has(k) ? parseClock(raw, k === GLOBAL_KEYS.bonusEnd) : raw.trim() === "" ? NaN : Number(raw);
      if (!validValue(k, n)) { toast("danger", CLOCK_KEYS.has(k) ? "กรอกเวลาให้ครบ" : "% ต้องอยู่ระหว่าง 0–50 (ค่าคอมพิเศษ 0–10) ทศนิยมไม่เกิน 2 ตำแหน่ง · ยอดขั้นเป็นจำนวนเต็ม"); return; }
      if (n !== saved[k]) values[k] = n;
    }
    if (!Object.keys(values).length) { toast("success", "ไม่มีค่าที่เปลี่ยน"); return; }
    setBusy(true);
    const r = await backend.setCommissionConfig(values);
    if (!r.ok) { setBusy(false); toast("danger", errorText(r)); return; }
    await c.reload();
    setBusy(false);
    toast("success", `บันทึกอัตราค่าคอมแล้ว (${Object.keys(values).length} ค่า)`);
  }

  const pct = (k: string, label: string) => (
    <span className="ls-pct"><input aria-label={label} className="ox-control ox-num" inputMode="decimal" value={draft[k] ?? ""} onChange={(e) => set(k, cleanNum(e.target.value, 2))} /><span aria-hidden>%</span></span>
  );
  const dirty = Object.entries(draft).some(([k, v]) => v !== (CLOCK_KEYS.has(k) ? fmtClock(saved[k]) : String(saved[k])));

  return (
    <div className="ls-comm-admin__block">
      <h3 className="ls-comm-admin__h">อัตราค่าคอม</h3>
      <div className="ls-two-col">
        <Field label="ช่วงเวลาที่ได้ค่าคอมพิเศษ" htmlFor="cm-bs" help="slot ต้องอยู่ในช่วงนี้ทั้ง slot · 00:00 ด้านขวา = เที่ยงคืน">
          <div className="ls-time-range">
            <input id="cm-bs" type="time" className="ox-control ox-num" value={draft[GLOBAL_KEYS.bonusStart] ?? ""} onChange={(e) => set(GLOBAL_KEYS.bonusStart, e.target.value)} />
            <span>–</span>
            <input aria-label="สิ้นสุดช่วงค่าคอมพิเศษ" type="time" className="ox-control ox-num" value={draft[GLOBAL_KEYS.bonusEnd] ?? ""} onChange={(e) => set(GLOBAL_KEYS.bonusEnd, e.target.value)} />
          </div>
        </Field>
      </div>

      {COMMISSION_PLATFORMS.map((p) => (
        <div key={p} className={`ls-rate-card is-${p.toLowerCase()}`}>
          <div className="ls-rate-card__head"><PlatformMark platform={p} size={20} /><strong>{platformName(p)}</strong></div>
          <div className="ls-rate-grid" role="table" aria-label={`อัตราค่าคอม ${platformName(p)}`}>
            <div role="row" className="ls-rate-grid__head">
              <span role="columnheader">ประเภท</span><span role="columnheader">ในเวลา</span><span role="columnheader">นอกเวลา</span><span role="columnheader">นอกเวลา · ยอดถึงขั้น</span>
            </div>
            {MC_TYPES.map((t) => {
              const tk = ruleKey(p, t, "tierAt");
              const tierOn = Number(draft[tk]) > 0;
              return (
                <div role="row" key={t}>
                  <span role="rowheader"><span className={`ls-mctype is-${t.toLowerCase()}`}>{MC_TYPE_LABEL[t]}</span></span>
                  <span role="cell">{pct(ruleKey(p, t, "in"), `${platformName(p)} ${MC_TYPE_LABEL[t]} ในเวลา %`)}</span>
                  <span role="cell">{pct(ruleKey(p, t, "out"), `${platformName(p)} ${MC_TYPE_LABEL[t]} นอกเวลา %`)}</span>
                  <span role="cell" className="ls-rate-tier">
                    <span className="ls-baht"><span aria-hidden>≥ ฿</span><input aria-label={`${platformName(p)} ${MC_TYPE_LABEL[t]} ยอดขั้น (บาท · 0 = ไม่มี)`} className="ox-control ox-num" inputMode="numeric" value={draft[tk] ?? ""} onChange={(e) => set(tk, cleanNum(e.target.value, 0))} /></span>
                    {tierOn ? pct(ruleKey(p, t, "outHigh"), `${platformName(p)} ${MC_TYPE_LABEL[t]} นอกเวลา ยอดถึงขั้น %`) : <small className="ox-muted">ไม่มีขั้น</small>}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="ls-rate-card__bonus">
            <span>ค่าคอมพิเศษ ลงชื่อแทน slot ที่ยกเลิก (ทั้ง MC ใน และ MC นอก) <b>+</b></span>
            {pct(bonusKey(p), `${platformName(p)} ค่าคอมพิเศษ %`)}
            <small className="ox-muted">{Number(draft[bonusKey(p)]) > 0 ? "MC ขอได้ตอนบันทึกผล · แอดมินอนุมัติ" : "0 = ไม่มีค่าคอมพิเศษ"}</small>
          </div>
        </div>
      ))}
      <p className="ox-xs ox-muted">ยอดขั้น 0 = ไม่มีขั้น · ยอดถึงขั้นแล้วใช้ % ขั้นกับยอดทั้งรอบ (เช่น ≥ ฿20,000 ได้ 4% ทั้งยอด)</p>
      <div className="ox-row">
        <Button variant="primary" disabled={busy || !c.loaded || !dirty} onClick={() => void save()}>{busy ? "กำลังบันทึก…" : "บันทึกอัตราค่าคอม"}</Button>
        {dirty && <Button variant="ghost" disabled={busy} onClick={() => setDraft(init())}>ยกเลิกการแก้</Button>}
      </div>
    </div>
  );
}

/* ---------- วัน-เวลาทำงาน: เลือกวัน (จ–ศ / จ–ส) + เวลาเริ่ม-เลิก ---------- */
function ScheduleEditor({ value, busy, cta, onSave, onCancel }: { value: WorkSchedule; busy: boolean; cta: string; onSave(s: WorkSchedule): void; onCancel?(): void }) {
  const toast = useToast();
  const [days, setDays] = useState(value.days);
  const [start, setStart] = useState(fmtClock(value.start));
  const [end, setEnd] = useState(fmtClock(value.end));
  function save() {
    const s: WorkSchedule = { days, start: parseClock(start), end: parseClock(end, true) };
    if (!validSchedule(s)) { toast("danger", "กรอกเวลาให้ครบ และเวลาเริ่มต้องก่อนเวลาเลิกงาน"); return; }
    onSave(s);
  }
  return (
    <div className="ls-sched-edit">
      <div className="ls-seg-mini" role="radiogroup" aria-label="วันทำงาน">
        {WORK_DAYS.map((d) => (
          <button key={d} type="button" role="radio" aria-checked={days === d} className={days === d ? "is-active is-days" : ""} onClick={() => setDays(d)}>{WORK_DAYS_LABEL[d]}</button>
        ))}
      </div>
      <div className="ls-time-range ls-sched-edit__time">
        <input type="time" className="ox-control ox-num" aria-label="เวลาเริ่มงาน" value={start} onChange={(e) => setStart(e.target.value)} />
        <span>–</span>
        <input type="time" className="ox-control ox-num" aria-label="เวลาเลิกงาน (00:00 = เที่ยงคืน)" value={end} onChange={(e) => setEnd(e.target.value)} />
      </div>
      <Button size="sm" variant="primary" disabled={busy} onClick={save}>{cta}</Button>
      {onCancel && <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>ยกเลิก</Button>}
    </div>
  );
}
const schedText = (s: WorkSchedule) => `${WORK_DAYS_SHORT[s.days]} ${fmtClock(s.start)}–${fmtClock(s.end)}`;

/* ---------- ประเภท MC + วัน-เวลาทำงาน รายคน (เลือกหลายคน) ---------- */
function McTypeTable() {
  const { db } = useStore();
  const c = useCommission();
  const toast = useToast();
  const hosts = useMemo(() => db.members.filter((m) => m.isHost && m.active && !m.isDemo).sort((a, b) => a.name.localeCompare(b.name, "th")), [db.members]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"ALL" | McType>("ALL");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const counts = { INTERNAL: 0, FREELANCE: 0 } as Record<McType, number>;
  for (const h of hosts) counts[c.typeOf(h.id)]++;
  const shown = hosts.filter((h) => (filter === "ALL" || c.typeOf(h.id) === filter) && (!q.trim() || `${h.name} ${h.nickname}`.toLowerCase().includes(q.trim().toLowerCase())));
  const allShown = shown.length > 0 && shown.every((h) => sel.has(h.id));
  const toggle = (id: string) => setSel((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = () => setSel((x) => { const n = new Set(x); for (const h of shown) if (allShown) n.delete(h.id); else n.add(h.id); return n; });

  async function apply(ids: string[], type: McType) {
    if (!ids.length) return;
    setBusy(true);
    const r = await backend.setMcType(ids, type);
    if (!r.ok) { setBusy(false); toast("danger", errorText(r)); return; }
    await c.reload();
    setBusy(false);
    setSel(new Set());
    toast("success", ids.length === 1 ? `ตั้ง ${hosts.find((h) => h.id === ids[0])?.name ?? ""} เป็น ${MC_TYPE_LABEL[type]} แล้ว` : `ตั้ง ${ids.length} คนเป็น ${MC_TYPE_LABEL[type]} แล้ว`);
  }

  async function applySchedule(ids: string[], sched: WorkSchedule) {
    if (!ids.length) return;
    setBusy(true);
    const r = await backend.setMcSchedule(ids, sched);
    if (!r.ok) { setBusy(false); toast("danger", errorText(r)); return; }
    await c.reload();
    setBusy(false);
    setEditing(null);
    if (ids.length > 1) setSel(new Set());
    toast("success", `ตั้งเวลางาน ${schedText(sched)} ให้ ${ids.length === 1 ? hosts.find((h) => h.id === ids[0])?.name ?? "" : `${ids.length} คน`} แล้ว`);
  }

  return (
    <div className="ls-comm-admin__block">
      <div className="ls-comm-admin__bar">
        <h3 className="ls-comm-admin__h">ประเภท MC และเวลางานรายคน</h3>
        <div className="ls-seg-mini" role="radiogroup" aria-label="กรองตามประเภท">
          {(["ALL", ...MC_TYPES] as const).map((f) => (
            <button key={f} type="button" role="radio" aria-checked={filter === f} className={filter === f ? "is-active is-filter" : ""} onClick={() => setFilter(f)}>
              {f === "ALL" ? `ทั้งหมด ${hosts.length}` : `${MC_TYPE_LABEL[f]} ${counts[f]}`}
            </button>
          ))}
        </div>
        <input className="ox-control ls-comm-admin__search" type="search" placeholder="ค้นหา MC" aria-label="ค้นหา MC" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <div className={`ls-bulk${sel.size ? " is-on" : ""}`} role="region" aria-label="ตั้งค่าหลายคน">
        <label className="ls-check"><input type="checkbox" checked={allShown} onChange={toggleAll} disabled={!shown.length} /><span>เลือกทั้งหมด{q || filter !== "ALL" ? "ที่แสดง" : ""}</span></label>
        {sel.size > 0 ? <>
          <strong className="ls-bulk__n">เลือก {sel.size} คน</strong>
          <span className="ox-xs ox-muted">ตั้งเป็น</span>
          {MC_TYPES.map((t) => <Button key={t} size="sm" variant="primary" className={`ls-bulk__btn is-${t.toLowerCase()}`} disabled={busy} onClick={() => void apply([...sel], t)}>{MC_TYPE_LABEL[t]}</Button>)}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setSel(new Set())}>ล้างการเลือก</Button>
          {c.schedules && (
            <div className="ls-bulk__sched">
              <span className="ox-xs ox-muted">วัน-เวลาทำงาน</span>
              <ScheduleEditor key={[...sel].join()} value={DEFAULT_SCHEDULE} busy={busy} cta={`ตั้งเวลางาน ${sel.size} คน`} onSave={(x) => void applySchedule([...sel], x)} />
            </div>
          )}
        </> : <span className="ox-xs ox-muted">ติ๊กเลือก MC หลายคน แล้วตั้งประเภทหรือวัน-เวลาทำงานทีเดียว</span>}
      </div>
      {!c.schedules && c.loaded && <div className="ox-alert ox-alert--warning ox-xs">ยังตั้งวัน-เวลาทำงานรายคนไม่ได้ — รัน supabase/016-mc-work-schedule.sql ใน Supabase ก่อน</div>}

      {hosts.length === 0 ? <p className="ox-muted">ยังไม่มี MC ในระบบ</p> : shown.length === 0 ? <p className="ox-muted ox-xs">ไม่พบ MC ตามที่ค้นหา</p> : (
        <div className="ls-type-list">
          {shown.map((h) => {
            const t = c.typeOf(h.id);
            const sc = c.scheduleOf(h.id);
            return (
              <div key={h.id} className={`ls-type-row${sel.has(h.id) ? " is-sel" : ""}`}>
                <label className="ls-type-row__who">
                  <input type="checkbox" checked={sel.has(h.id)} onChange={() => toggle(h.id)} aria-label={`เลือก ${h.name}`} />
                  <Avatar member={h} /><span>{h.name}</span>
                </label>
                <div className="ls-seg-mini" role="radiogroup" aria-label={`ประเภทของ ${h.name}`}>
                  {MC_TYPES.map((x) => (
                    <button key={x} type="button" role="radio" aria-checked={t === x} disabled={busy} className={`is-${x.toLowerCase()}${t === x ? " is-active" : ""}`} onClick={() => t !== x && void apply([h.id], x)}>{MC_TYPE_LABEL[x]}</button>
                  ))}
                </div>
                {c.schedules && (editing === h.id ? (
                  <ScheduleEditor value={sc} busy={busy} cta="บันทึก" onSave={(x) => void applySchedule([h.id], x)} onCancel={() => setEditing(null)} />
                ) : t === "INTERNAL" ? (
                  <button type="button" className="ls-sched-chip" disabled={busy} onClick={() => setEditing(h.id)} aria-label={`แก้วัน-เวลาทำงานของ ${h.name}`}>
                    <span className="ox-muted">เวลางาน</span> <strong className="ox-num">{schedText(sc)}</strong> <span className="ls-sched-chip__edit">แก้</span>
                  </button>
                ) : (
                  <span className="ls-sched-chip is-na ox-muted">MC นอก · ไม่ใช้เวลางาน</span>
                ))}
              </div>
            );
          })}
        </div>
      )}
      <p className="ox-xs ox-muted">MC ที่ยังไม่ได้ตั้ง = MC ใน · เวลางาน จันทร์–ศุกร์ 08:00–16:00 · ในเวลา = วันทำงานและเริ่มไลฟ์ตั้งแต่เวลาเริ่มงานจนก่อนเวลาเลิกงาน (ไม่รวมวันหยุดนักขัตฤกษ์)</p>
    </div>
  );
}

/* ---------- คำนวณใหม่ ---------- */
function Recalc() {
  const { refreshReports } = useStore();
  const toast = useToast();
  const [from, setFrom] = useState(() => `${todayBangkok().slice(0, 7)}-01`);
  const [busy, setBusy] = useState(false);
  async function run() {
    if (!window.confirm(`คำนวณค่าคอมใหม่ของทุกรอบตั้งแต่ ${from} ด้วยอัตรา ประเภท MC และเวลางานปัจจุบัน? ค่าคอมเดิมของรอบเหล่านั้นจะถูกแทนที่`)) return;
    setBusy(true);
    const r = await backend.recalcCommission(from);
    setBusy(false);
    if (!r.ok) { toast("danger", errorText(r)); return; }
    await refreshReports();
    toast("success", `คำนวณใหม่แล้ว ${(r as { count: number }).count} รอบ`);
  }
  return (
    <div className="ls-comm-admin__block">
      <h3 className="ls-comm-admin__h">คำนวณค่าคอมใหม่</h3>
      <p className="ox-xs ox-muted">ใช้หลังแก้อัตรา ตั้งประเภท MC หรือเวลางาน · คิดใหม่ทุกรอบที่มียอดตั้งแต่วันที่เลือก (ค่าคอมพิเศษที่อนุมัติแล้วยังนับ)</p>
      <div className="ox-row">
        <input type="date" className="ox-control ox-num ls-recalc__date" aria-label="ตั้งแต่วันที่" value={from} max={todayBangkok()} onChange={(e) => setFrom(e.target.value)} />
        <Button variant="secondary" disabled={busy || !from} onClick={() => void run()}>{busy ? "กำลังคำนวณ…" : "คำนวณค่าคอมใหม่"}</Button>
      </div>
    </div>
  );
}

