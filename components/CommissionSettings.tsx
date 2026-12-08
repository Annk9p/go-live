"use client";
// แอดมิน: ตั้งค่าค่าคอมมิชชัน (supabase/014)
// - เวลาทำงานของบริษัท (ในเวลา / นอกเวลา ใช้เวลาเริ่ม slot ตัดสิน)
// - % เริ่มต้นตามประเภท MC ใน (พนักงาน) / MC นอก (ฟรีแลนซ์)
// - ประเภท + % รายคน (เว้นว่าง = ใช้ค่าเริ่มต้นตามประเภท)
import { useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { backend, errorText } from "@/lib/backend";
import { effectiveRate, fmtClock, fmtRate, MC_TYPE_LABEL, parseClock, validRate, type CommissionDefaults, type McType } from "@/lib/commission";
import { Avatar, Button, Card, Field, SectionTitle, useToast } from "./ui";
import { useCommission } from "./LiveReport";

const RATE_FIELDS: { key: keyof CommissionDefaults; type: McType; when: "in" | "out" }[] = [
  { key: "internalIn", type: "INTERNAL", when: "in" },
  { key: "internalOut", type: "INTERNAL", when: "out" },
  { key: "freelanceIn", type: "FREELANCE", when: "in" },
  { key: "freelanceOut", type: "FREELANCE", when: "out" },
];
const cleanRate = (s: string) => s.replace(/[^\d.]/g, "").replace(/^(\d*\.?\d{0,2}).*$/, "$1").slice(0, 5);
/** "" = ว่าง (ใช้ค่าเริ่มต้น) · NaN = ไม่ถูกต้อง */
const parseRate = (s: string) => (s.trim() === "" ? null : validRate(Number(s)) ? Number(s) : NaN);

export function CommissionCard() {
  const c = useCommission();
  const toast = useToast();
  const d = c.defaults;
  const initDraft = () => ({
    workStart: fmtClock(d.workStart), workEnd: fmtClock(d.workEnd),
    internalIn: String(d.internalIn), internalOut: String(d.internalOut), freelanceIn: String(d.freelanceIn), freelanceOut: String(d.freelanceOut),
  });
  const [draft, setDraft] = useState(initDraft);
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(initDraft()), [d]);

  async function saveDefaults() {
    const next: CommissionDefaults = {
      workStart: parseClock(draft.workStart), workEnd: parseClock(draft.workEnd),
      internalIn: Number(draft.internalIn), internalOut: Number(draft.internalOut), freelanceIn: Number(draft.freelanceIn), freelanceOut: Number(draft.freelanceOut),
    };
    if (!Number.isFinite(next.workStart) || !Number.isFinite(next.workEnd)) { toast("danger", "กรอกเวลาทำงานให้ครบ"); return; }
    for (const f of RATE_FIELDS) if (draft[f.key].trim() === "" || !validRate(next[f.key])) { toast("danger", "% ค่าคอมต้องอยู่ระหว่าง 0–50 (ทศนิยมไม่เกิน 2 ตำแหน่ง)"); return; }
    setBusy(true);
    for (const k of Object.keys(next) as (keyof CommissionDefaults)[]) {
      if (next[k] === d[k]) continue;
      const r = await backend.setCommissionSetting(k, next[k]);
      if (!r.ok) { setBusy(false); toast("danger", errorText(r)); return; }
    }
    await c.reload();
    setBusy(false);
    toast("success", "บันทึกค่าคอมเริ่มต้นแล้ว");
  }

  return (
    <Card className="ls-comm-admin">
      <SectionTitle title="ค่าคอมมิชชัน MC" />
      {c.loaded && !c.installed ? (
        <div className="ox-alert ox-alert--warning">ฐานข้อมูลยังไม่ได้ติดตั้งส่วนนี้ — รัน supabase/014-commission.sql ใน Supabase ก่อน (ต้องรัน 013 ก่อน) · ระหว่างนี้ MC จะยังไม่เห็นค่าคอม</div>
      ) : (
        <>
          <p className="ox-muted ox-xs">ค่าคอม = ยอดขายของรอบ × % · รีไลฟ์ใช้ยอดรวม 2 รอบ · ใช้ <strong>เวลาเริ่ม slot</strong> ตัดสินว่าในเวลาหรือนอกเวลา · MC เห็นเฉพาะของตัวเอง · แก้ % แล้วมีผลกับรอบที่บันทึกหลังจากนี้</p>

          <div className="ls-comm-admin__block">
            <h3 className="ls-comm-admin__h">เวลาทำงานของบริษัท</h3>
            <div className="ls-two-col">
              <Field label="เริ่มงาน" htmlFor="cm-ws"><input id="cm-ws" type="time" className="ox-control ox-num" value={draft.workStart} onChange={(e) => setDraft((x) => ({ ...x, workStart: e.target.value }))} /></Field>
              <Field label="เลิกงาน" htmlFor="cm-we" help="slot ที่เริ่มตั้งแต่เวลาเลิกงานเป็นต้นไป = นอกเวลา"><input id="cm-we" type="time" className="ox-control ox-num" value={draft.workEnd} onChange={(e) => setDraft((x) => ({ ...x, workEnd: e.target.value }))} /></Field>
            </div>
          </div>

          <div className="ls-comm-admin__block">
            <h3 className="ls-comm-admin__h">% เริ่มต้นตามประเภท</h3>
            <div className="ls-comm-grid" role="table" aria-label="% เริ่มต้นตามประเภท">
              <div role="row" className="ls-comm-grid__head"><span role="columnheader">ประเภท</span><span role="columnheader">ในเวลา</span><span role="columnheader">นอกเวลา</span></div>
              {(["INTERNAL", "FREELANCE"] as McType[]).map((t) => (
                <div role="row" key={t}>
                  <span role="rowheader" className="ls-comm-grid__type"><span className={`ls-mctype is-${t.toLowerCase()}`}>{MC_TYPE_LABEL[t]}</span><small className="ox-muted">{t === "INTERNAL" ? "พนักงานบริษัท" : "ฟรีแลนซ์"}</small></span>
                  {RATE_FIELDS.filter((f) => f.type === t).map((f) => (
                    <span role="cell" key={f.key} className="ls-pct">
                      <input aria-label={`${MC_TYPE_LABEL[t]} ${f.when === "in" ? "ในเวลา" : "นอกเวลา"} %`} className="ox-control ox-num" inputMode="decimal" value={draft[f.key]} onChange={(e) => setDraft((x) => ({ ...x, [f.key]: cleanRate(e.target.value) }))} />
                      <span aria-hidden>%</span>
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
          <div className="ox-row"><Button variant="primary" disabled={busy || !c.loaded} onClick={() => void saveDefaults()}>{busy ? "กำลังบันทึก…" : "บันทึกค่าเริ่มต้น"}</Button></div>

          <McRateTable />
        </>
      )}
    </Card>
  );
}

/** ตาราง MC รายคน: ประเภท + % ในเวลา / นอกเวลา (ว่าง = ใช้ค่าเริ่มต้นของประเภท) */
function McRateTable() {
  const { db } = useStore();
  const c = useCommission();
  const toast = useToast();
  const hosts = useMemo(() => db.members.filter((m) => m.isHost && m.active && !m.isDemo).sort((a, b) => a.name.localeCompare(b.name, "th")), [db.members]);
  const saved = useMemo(() => new Map(c.rates.map((r) => [r.hostId, r])), [c.rates]);
  type Row = { type: McType; rateIn: string; rateOut: string };
  const fromSaved = (id: string): Row => { const r = saved.get(id); return { type: r?.type ?? "INTERNAL", rateIn: r?.rateIn == null ? "" : String(r.rateIn), rateOut: r?.rateOut == null ? "" : String(r.rateOut) }; };
  const [edits, setEdits] = useState<Record<string, Row>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [q, setQ] = useState("");

  async function save(id: string) {
    const row = edits[id];
    if (!row) return;
    const ri = parseRate(row.rateIn), ro = parseRate(row.rateOut);
    if (Number.isNaN(ri) || Number.isNaN(ro)) { toast("danger", "% ค่าคอมต้องอยู่ระหว่าง 0–50 (ทศนิยมไม่เกิน 2 ตำแหน่ง) หรือเว้นว่าง"); return; }
    setBusy(id);
    const r = await backend.setMcCommission(id, row.type, ri, ro);
    if (!r.ok) { setBusy(null); toast("danger", errorText(r)); return; }
    await c.reload();
    setEdits((x) => { const n = { ...x }; delete n[id]; return n; });
    setBusy(null);
    toast("success", `บันทึกค่าคอมของ ${hosts.find((h) => h.id === id)?.name ?? id} แล้ว`);
  }

  const shown = hosts.filter((h) => !q.trim() || `${h.name} ${h.nickname}`.toLowerCase().includes(q.trim().toLowerCase()));
  const counts = hosts.reduce((a, h) => { a[(edits[h.id] ?? fromSaved(h.id)).type]++; return a; }, { INTERNAL: 0, FREELANCE: 0 } as Record<McType, number>);

  return (
    <div className="ls-comm-admin__block">
      <div className="ls-comm-admin__bar">
        <h3 className="ls-comm-admin__h">MC รายคน <small className="ox-muted">· MC ใน {counts.INTERNAL} · MC นอก {counts.FREELANCE}</small></h3>
        <input className="ox-control ls-comm-admin__search" type="search" placeholder="ค้นหา MC" aria-label="ค้นหา MC" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {hosts.length === 0 ? <p className="ox-muted">ยังไม่มี MC ในระบบ</p> : (
        <div className="ls-comm-list">
          {shown.map((h) => {
            const row = edits[h.id] ?? fromSaved(h.id);
            const dirty = !!edits[h.id];
            const eff = effectiveRate({ type: row.type, rateIn: null, rateOut: null }, c.defaults);
            const set = (patch: Partial<Row>) => setEdits((x) => ({ ...x, [h.id]: { ...row, ...patch } }));
            return (
              <div key={h.id} className={`ls-comm-row${dirty ? " is-dirty" : ""}`}>
                <div className="ls-comm-row__who"><Avatar member={h} /><span>{h.name}</span></div>
                <div className="ls-seg-mini" role="radiogroup" aria-label={`ประเภทของ ${h.name}`}>
                  {(["INTERNAL", "FREELANCE"] as McType[]).map((t) => (
                    <button key={t} type="button" role="radio" aria-checked={row.type === t} className={`is-${t.toLowerCase()}${row.type === t ? " is-active" : ""}`} onClick={() => set({ type: t })}>{MC_TYPE_LABEL[t]}</button>
                  ))}
                </div>
                <label className="ls-pct ls-comm-row__pct"><small>ในเวลา</small><input className="ox-control ox-num" inputMode="decimal" placeholder={String(eff.rateIn)} value={row.rateIn} onChange={(e) => set({ rateIn: cleanRate(e.target.value) })} aria-label={`${h.name} ในเวลา %`} /><span aria-hidden>%</span></label>
                <label className="ls-pct ls-comm-row__pct"><small>นอกเวลา</small><input className="ox-control ox-num" inputMode="decimal" placeholder={String(eff.rateOut)} value={row.rateOut} onChange={(e) => set({ rateOut: cleanRate(e.target.value) })} aria-label={`${h.name} นอกเวลา %`} /><span aria-hidden>%</span></label>
                <div className="ls-comm-row__act">
                  {dirty ? <>
                    <Button size="sm" variant="ghost" disabled={busy === h.id} onClick={() => setEdits((x) => { const n = { ...x }; delete n[h.id]; return n; })}>ยกเลิก</Button>
                    <Button size="sm" variant="primary" disabled={busy === h.id} onClick={() => void save(h.id)}>{busy === h.id ? "…" : "บันทึก"}</Button>
                  </> : <span className="ox-xs ox-muted">ใช้ {fmtRate(row.rateIn === "" ? eff.rateIn : Number(row.rateIn))} / {fmtRate(row.rateOut === "" ? eff.rateOut : Number(row.rateOut))}</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      <p className="ox-xs ox-muted">เว้นช่อง % ว่าง = ใช้ค่าเริ่มต้นของประเภท (ตัวเลขจาง ๆ ในช่อง)</p>
    </div>
  );
}
