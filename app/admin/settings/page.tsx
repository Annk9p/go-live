"use client";
import { Cog } from "@/components/icons";
import { useStore } from "@/lib/store";
import { fmtTs } from "@/lib/time";
import { AdminOnly } from "@/components/AdminOnly";
import { useEffect, useState } from "react";
import { Button, Card, Field, PageHead, SectionTitle, Toggle, useAction, useToast } from "@/components/ui";
import { useReportRules } from "@/components/LiveReport";
import { CommissionCard } from "@/components/CommissionSettings";
import { backend, errorText, RULE_KEYS } from "@/lib/backend";
import { fmtMin, type ReportRules } from "@/lib/live-report";

export default function SettingsPage() {
  return <AdminOnly><Settings /></AdminOnly>;
}

function Settings() {
  const { db, saveSettings, clearDemo, resetDemo, hasDemo } = useStore();
  const act = useAction();
  const s = db.settings;
  const hours = Array.from({ length: 25 }, (_, i) => i);
  return (
    <>
      <PageHead icon={<Cog />} title="ตั้งค่าระบบ" desc="การซิงก์ สิทธิ์การมองเห็น การแสดงผล และบันทึกการใช้งาน (Audit Log)" />
      <div className="ls-two-col">
        <Card>
          <SectionTitle title="การซิงก์ข้อมูล" />
          <Toggle checked={s.autoSyncEnabled} onChange={(v) => act(() => saveSettings({ autoSyncEnabled: v }), "บันทึกการตั้งค่าแล้ว")} label="เปิด Auto Sync จาก Google Sheets" />
          <Field label="รอบการซิงก์" htmlFor="st-int" help="ค่ามาตรฐานตามข้อกำหนด: ทุก 30 นาที">
            <select id="st-int" className="ox-control" value={s.autoSyncIntervalMin} onChange={(e) => act(() => saveSettings({ autoSyncIntervalMin: +e.target.value }), "บันทึกการตั้งค่าแล้ว")}>
              {[15, 30, 60].map((m) => <option key={m} value={m}>ทุก {m} นาที</option>)}
            </select>
          </Field>
          <p className="ox-xs ox-muted">Timezone ของระบบ: <strong>Asia/Bangkok</strong> (คงที่)</p>
        </Card>
        <Card>
          <SectionTitle title="สิทธิ์การมองเห็นของ Employee" />
          <Field label="ตารางไลฟ์ทีม" htmlFor="st-vis" help="Employee อ่านได้อย่างเดียวเสมอ แก้ไขหรือลบตารางไม่ได้">
            <select id="st-vis" className="ox-control" value={s.employeeTeamView} onChange={(e) => act(() => saveSettings({ employeeTeamView: e.target.value as "ALL" | "OWN_SHOPS" }), "บันทึกการตั้งค่าแล้ว")}>
              <option value="ALL">เห็นตารางของทั้งทีม</option>
              <option value="OWN_SHOPS">เห็นเฉพาะร้านที่ตัวเองมีตารางไลฟ์</option>
            </select>
          </Field>
          <SectionTitle title="การแสดงผลตาราง" />
          <div className="ls-two-col">
            <Field label="เริ่มแสดงตั้งแต่" htmlFor="st-start">
              <select id="st-start" className="ox-control" value={s.dayStartHour} onChange={(e) => act(() => saveSettings({ dayStartHour: Math.min(+e.target.value, s.dayEndHour - 1) }), "บันทึกการตั้งค่าแล้ว")}>
                {hours.slice(0, 24).map((h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
              </select>
            </Field>
            <Field label="แสดงถึง" htmlFor="st-end">
              <select id="st-end" className="ox-control" value={s.dayEndHour} onChange={(e) => act(() => saveSettings({ dayEndHour: Math.max(+e.target.value, s.dayStartHour + 1) }), "บันทึกการตั้งค่าแล้ว")}>
                {hours.slice(1).map((h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
              </select>
            </Field>
          </div>
        </Card>
      </div>

      <ReportRulesCard />

      <CommissionCard />

      <Card>
        <SectionTitle title="ข้อมูลตัวอย่าง (Mock Data)" />
        {db.published ? (
          <div className="ox-alert ox-alert--success">ตอนนี้ใช้ข้อมูลจริงจาก Google Sheets “{db.published.source.title}” (ซิงก์ล่าสุด {fmtTs(db.published.generatedAt)}) — ไม่มีข้อมูลตัวอย่าง</div>
        ) : hasDemo ? (
          <div className="ox-alert ox-alert--warning">ขณะนี้มีข้อมูลตัวอย่างสำหรับทดสอบ UI (พนักงานและตารางไลฟ์ที่ขึ้นต้นด้วย “Demo”) — ห้ามใช้เป็นข้อมูลจริง ล้างทิ้งก่อนเริ่มนำเข้าข้อมูลจริง · ร้านค้า (EloopTH, MoovTH, EloopPB) เป็นร้านจริงและจะไม่ถูกลบ</div>
        ) : <p className="ox-muted">ไม่มีข้อมูลตัวอย่างในระบบ</p>}
        {!db.published && <div className="ox-row">
          <Button variant="danger" disabled={!hasDemo} onClick={() => confirm("ล้างข้อมูลตัวอย่างทั้งหมด? (บัญชีที่กำลังใช้งานจะถูกเก็บไว้) การล้างย้อนกลับไม่ได้") && act(clearDemo, "ล้างข้อมูลตัวอย่างแล้ว")}>ล้างข้อมูลตัวอย่าง</Button>
          <Button variant="ghost" onClick={() => confirm("รีเซ็ตทั้งระบบกลับเป็นข้อมูลตัวอย่าง? ตารางที่นำเข้า พนักงาน และประวัติทั้งหมดจะหายไป (ร้านค้าจะยังอยู่)") && act(resetDemo, "รีเซ็ตเป็นข้อมูลตัวอย่างแล้ว")}>รีเซ็ตเป็นข้อมูลตัวอย่าง</Button>
        </div>}
      </Card>

      <section className="ox-stack">
        <SectionTitle title={`บันทึกการใช้งาน (Audit Log) · ${db.audit.length} รายการล่าสุด`} />
        <div className="ox-table-wrap ls-scroll">
          <table className="ox-table ox-table--data">
            <thead><tr><th>เวลา</th><th>ผู้ทำ</th><th>การกระทำ</th><th>รายละเอียด</th></tr></thead>
            <tbody>{db.audit.slice(0, 200).map((a) => <tr key={a.id}><td className="ox-xs">{fmtTs(a.at)}</td><td>{a.actor}</td><td className="ls-mono">{a.action}</td><td className="ox-xs">{a.detail}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
    </>
  );
}

/** กติกาเวลาบันทึกหลังจบไลฟ์ — เก็บที่ฐานข้อมูล (gl_settings) มีผลกับทุกคนทันที */
function ReportRulesCard() {
  const { rules, installed, loaded, reload } = useReportRules();
  const toast = useToast();
  const [draft, setDraft] = useState({ minPer2h: String(rules.minPer2h), graceMin: String(rules.graceMin) });
  const [busy, setBusy] = useState(false);
  useEffect(() => { setDraft({ minPer2h: String(rules.minPer2h), graceMin: String(rules.graceMin) }); }, [rules.minPer2h, rules.graceMin]);
  const save = async () => {
    setBusy(true);
    for (const name of ["minPer2h", "graceMin"] as (keyof ReportRules)[]) {
      const value = Number(draft[name]);
      if (value === rules[name]) continue;
      const r = await backend.setReportRule(name, value);
      if (!r.ok) {
        setBusy(false);
        toast("danger", r.error === "BAD_DATA" ? `ค่าต้องเป็นจำนวนเต็ม ${RULE_KEYS[name].min}–${RULE_KEYS[name].max} นาที` : errorText(r));
        return;
      }
    }
    await reload();
    setBusy(false);
    toast("success", "บันทึกกติกาเวลาแล้ว");
  };
  const min = Number(draft.minPer2h) || 0;
  return (
    <Card>
      <SectionTitle title="กติกาเวลาบันทึกหลังจบไลฟ์" />
      {loaded && !installed ? (
        <div className="ox-alert ox-alert--warning">ฐานข้อมูลยังไม่ได้ติดตั้งส่วนนี้ — รัน supabase/013-live-report-relive.sql ใน Supabase ก่อน (ระหว่างนี้ใช้ค่าเริ่มต้น 1 ชม. 50 นาที ต่อ 2 ชม. · ก่อน/เลทได้ 10 นาที)</div>
      ) : (
        <>
          <div className="ls-two-col">
            <Field label="เวลาขั้นต่ำต่อทุก 2 ชม. ของ slot (นาที)" htmlFor="rr-min" help={`ตอนนี้ ${fmtMin(min)} · slot 4 ชม. ต้องไลฟ์อย่างน้อย ${fmtMin(Math.ceil(min * 2))}`}>
              <input id="rr-min" className="ox-control ox-num" inputMode="numeric" value={draft.minPer2h} onChange={(e) => setDraft((d) => ({ ...d, minPer2h: e.target.value.replace(/\D/g, "").slice(0, 3) }))} />
            </Field>
            <Field label="ขึ้นไลฟ์ก่อนเวลา / ลงเลทได้ไม่เกิน (นาที)" htmlFor="rr-grace" help="นับเวลาส่วนนี้รวมเป็นเวลาไลฟ์ด้วย">
              <input id="rr-grace" className="ox-control ox-num" inputMode="numeric" value={draft.graceMin} onChange={(e) => setDraft((d) => ({ ...d, graceMin: e.target.value.replace(/\D/g, "").slice(0, 2) }))} />
            </Field>
          </div>
          <div className="ox-row"><Button variant="primary" disabled={busy || !loaded} onClick={() => void save()}>{busy ? "กำลังบันทึก…" : "บันทึกกติกาเวลา"}</Button></div>
        </>
      )}
    </Card>
  );
}
