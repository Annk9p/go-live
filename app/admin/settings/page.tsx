"use client";
// ตั้งค่าระบบ (แอดมิน) — แท็บ 5 หมวด แสดงทีละหมวด
// การซิงก์ข้อมูล · สิทธิ์การมองเห็นของ MC · การแสดงผลตาราง · กติกาไลฟ์ · วันหยุด · ค่าคอมมิชชัน MC
// - ที่เก็บค่าเหมือนเดิมทุกหมวด: Auto Sync / ช่วงเวลาตาราง = ในเบราว์เซอร์ (db.settings) · กติกาไลฟ์ / ค่าคอม = ฐานข้อมูล (gl_settings)
// - แต่ละแท็บมีแถบบันทึกของตัวเอง · มีค่าที่ยังไม่บันทึก → เตือนก่อนเปลี่ยนแท็บ / ออกจากหน้า
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Calendar, CalendarWeek, Check, Cog, Group, Sync, Time, X } from "@/components/icons";
import { useStore } from "@/lib/store";
import { fmtTs } from "@/lib/time";
import { AdminOnly, ViewOnlyNote } from "@/components/AdminOnly";
import { AuditTab } from "@/components/AuditLogView";
import { SETTINGS_TAB_MODULE } from "@/lib/permissions";
import { History } from "@/components/icons";
import { Button, Field, PageHead, Toggle, useAction, useToast } from "@/components/ui";
import { useReportRules } from "@/components/LiveReport";
import { CommissionTab, HolidaysTab } from "@/components/CommissionSettings";
import { useSystemStatus } from "@/components/AppShell";
import { SaveBar, SettingsBox, SettingsPanel, WalletIcon } from "@/components/SettingsKit";
import { backend, errorText, RULE_KEYS } from "@/lib/backend";
import { fmtMin, requiredMinutes, type ReportRules } from "@/lib/live-report";

type TabId = "sync" | "visibility" | "display" | "rules" | "holidays" | "commission" | "history";
const TABS: { id: TabId; label: string; icon: ReactNode }[] = [
  { id: "sync", label: "การซิงก์ข้อมูล", icon: <Sync size={20} /> },
  { id: "visibility", label: "สิทธิ์การมองเห็นของ MC", icon: <Group size={20} /> },
  { id: "display", label: "การแสดงผลตาราง", icon: <Calendar size={20} /> },
  { id: "rules", label: "กติกาไลฟ์", icon: <Time size={20} /> },
  { id: "holidays", label: "วันหยุด", icon: <CalendarWeek size={20} /> },
  { id: "commission", label: "ค่าคอมมิชชัน MC", icon: <WalletIcon size={20} /> },
  { id: "history", label: "ประวัติการแก้ไข", icon: <History size={20} /> },
];
const isTab = (v: string): v is TabId => TABS.some((t) => t.id === v);
const LEAVE_MSG = "มีการแก้ไขที่ยังไม่ได้บันทึก — ออกจากหน้านี้และทิ้งการแก้ไข?";
const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

export default function SettingsPage() {
  return <AdminOnly anyOf={["schedule", "settings", "commission", "audit"]}><Settings /></AdminOnly>;
}

function Settings() {
  // supabase/034: แสดงเฉพาะแท็บที่มีสิทธิ์ดู · ดูได้อย่างเดียว = ปิดช่องกรอก/ปุ่มบันทึกในแท็บนั้น
  const { can } = useStore();
  const tabs = TABS.filter((t) => can(SETTINGS_TAB_MODULE[t.id], "view"));
  const [tab, setTab] = useState<TabId>(() => tabs[0]?.id ?? "sync");
  const [dirty, setDirty] = useState(false);
  const onDirty = useCallback((d: boolean) => setDirty(d), []);

  // เปิดแท็บตาม #hash (ลิงก์ตรง / รีเฟรชแล้วอยู่แท็บเดิม)
  useEffect(() => {
    const read = () => { const h = window.location.hash.slice(1); if (isTab(h) && tabs.some((t) => t.id === h)) setTab(h); };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [tabs.map((t) => t.id).join()]);   // eslint-disable-line react-hooks/exhaustive-deps

  // มีค่าที่ยังไม่บันทึก: เตือนตอนปิด/รีเฟรชหน้า และตอนกดลิงก์ไปหน้าอื่นในแอป
  useEffect(() => {
    if (!dirty) return;
    const unload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    const click = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.getAttribute("href")?.startsWith("#")) return;
      if (!window.confirm(LEAVE_MSG)) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    return () => { window.removeEventListener("beforeunload", unload); document.removeEventListener("click", click, true); };
  }, [dirty]);

  const go = (id: TabId) => {
    if (id === tab) return;
    if (dirty && !window.confirm("มีการแก้ไขที่ยังไม่ได้บันทึกในแท็บนี้ — เปลี่ยนแท็บและทิ้งการแก้ไข?")) return;
    setDirty(false);
    setTab(id);
    window.history.replaceState(null, "", `#${id}`);
  };

  return (
    <>
      <PageHead icon={<Cog />} title="ตั้งค่าระบบ" desc="การซิงก์ สิทธิ์การมองเห็น การแสดงผล และกติกาการใช้งาน" />
      <nav className="ls-set-tabs" role="tablist" aria-label="หมวดการตั้งค่า">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`ls-set-tab${tab === t.id ? " is-active" : ""}`} onClick={() => go(t.id)}>
            {t.icon}<span>{t.label}</span>
            {dirty && tab === t.id && <span className="ls-set-dot" title="ยังไม่ได้บันทึก" aria-label="ยังไม่ได้บันทึก" />}
          </button>
        ))}
      </nav>
      {tab !== "history" && !can(SETTINGS_TAB_MODULE[tab], "manage") && <ViewOnlyNote module={SETTINGS_TAB_MODULE[tab]} />}
      <fieldset className="ls-perm-scope" disabled={tab !== "history" && !can(SETTINGS_TAB_MODULE[tab], "manage")}>
        {tab === "sync" && <SyncTab onDirty={onDirty} />}
        {tab === "visibility" && <VisibilityTab />}
        {tab === "display" && <DisplayTab onDirty={onDirty} />}
        {tab === "rules" && <RulesTab onDirty={onDirty} />}
        {tab === "holidays" && <HolidaysTab />}
        {tab === "commission" && <CommissionTab onDirty={onDirty} />}
      </fieldset>
      {tab === "history" && <AuditTab />}
      {tab !== "history" && <AuditLog />}
    </>
  );
}

/* ---------- 1. การซิงก์ข้อมูล ---------- */
function SyncTab({ onDirty }: { onDirty(d: boolean): void }) {
  const { db, saveSettings } = useStore();
  const toast = useToast();
  const s = db.settings;
  const [draft, setDraft] = useState({ on: s.autoSyncEnabled, every: s.autoSyncIntervalMin });
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const dirty = draft.on !== s.autoSyncEnabled || draft.every !== s.autoSyncIntervalMin;
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  const save = () => {
    try {
      saveSettings({ autoSyncEnabled: draft.on, autoSyncIntervalMin: draft.every });
      setError(null);
      setSavedAt(new Date().toISOString());
      toast("success", "บันทึกการตั้งค่าแล้ว");
    } catch (e) { setError(e instanceof Error ? e.message : "ลองใหม่อีกครั้ง"); }
  };
  return (
    <SettingsPanel icon={<Sync size={26} />} title="การซิงก์ข้อมูล" desc="การเชื่อมต่อและความถี่ในการดึงข้อมูลจาก Google Sheets"
      foot={<SaveBar dirty={dirty} busy={false} error={error} savedAt={savedAt} onSave={save} onReset={() => { setError(null); setDraft({ on: s.autoSyncEnabled, every: s.autoSyncIntervalMin }); }} />}>
      <SyncStatusCard />
      <div className="ls-set-grid2">
        <SettingsBox title="Auto Sync ในเบราว์เซอร์นี้">
          <Toggle checked={draft.on} onChange={(v) => setDraft((d) => ({ ...d, on: v }))} label="เปิด Auto Sync จาก Google Sheets" />
          <Field label="รอบการซิงก์" htmlFor="st-int" help={`ใช้กับแหล่งนำเข้าที่เพิ่มในหน้านำเข้าข้อมูล (ตอนนี้ ${db.sources.length} แหล่ง) · ทำงานเฉพาะตอนเปิดแอปค้างไว้ · ค่ามาตรฐาน ทุก 30 นาที`}>
            <select id="st-int" className="ox-control" value={draft.every} disabled={!draft.on} onChange={(e) => setDraft((d) => ({ ...d, every: +e.target.value }))}>
              {[15, 30, 60].map((m) => <option key={m} value={m}>ทุก {m} นาที</option>)}
            </select>
          </Field>
        </SettingsBox>
        <SettingsBox title="ชีตกลางและเวลา">
          <div className="ls-set-kv"><span>ชีตกลาง (ตารางไลฟ์)</span><strong>ซิงก์อัตโนมัติจากเซิร์ฟเวอร์ทุก 30 นาที</strong></div>
          <Field label="Timezone ของระบบ" htmlFor="st-tz" help="ใช้แสดงเวลาทั้งระบบ · ค่าคงที่ เปลี่ยนไม่ได้">
            <select id="st-tz" className="ox-control" disabled value="Asia/Bangkok"><option value="Asia/Bangkok">Asia/Bangkok (GMT+7)</option></select>
          </Field>
        </SettingsBox>
      </div>
    </SettingsPanel>
  );
}

/** สถานะซิงก์ล่าสุด: เขียว = สำเร็จ · แดง = มีแท็บไม่ผ่านการตรวจ / ซิงก์ล่าช้า */
function SyncStatusCard() {
  const { db, hasDemo, clearDemo, resetDemo } = useStore();
  const act = useAction();
  const status = useSystemStatus();
  const pub = db.published;
  if (!pub) {
    return (
      <div className="ls-set-status is-none">
        <div className="ls-set-status__main"><strong>ยังไม่มีข้อมูลจากชีตกลาง</strong>
          <p>{hasDemo ? "ตอนนี้มีข้อมูลตัวอย่าง (ขึ้นต้นด้วย “Demo”) สำหรับทดสอบเท่านั้น ล้างทิ้งก่อนนำเข้าข้อมูลจริง · ร้านค้าจริงจะไม่ถูกลบ" : "ไม่มีข้อมูลตัวอย่างในระบบ"}</p>
          <div className="ox-row">
            <Button variant="danger" size="sm" disabled={!hasDemo} onClick={() => confirm("ล้างข้อมูลตัวอย่างทั้งหมด? (บัญชีที่กำลังใช้งานจะถูกเก็บไว้) การล้างย้อนกลับไม่ได้") && act(clearDemo, "ล้างข้อมูลตัวอย่างแล้ว")}>ล้างข้อมูลตัวอย่าง</Button>
            <Button variant="ghost" size="sm" onClick={() => confirm("รีเซ็ตทั้งระบบกลับเป็นข้อมูลตัวอย่าง? ตารางที่นำเข้า พนักงาน และประวัติทั้งหมดจะหายไป (ร้านค้าจะยังอยู่)") && act(resetDemo, "รีเซ็ตเป็นข้อมูลตัวอย่างแล้ว")}>รีเซ็ตเป็นข้อมูลตัวอย่าง</Button>
          </div>
        </div>
      </div>
    );
  }
  const bad = pub.tabs.filter((t) => t.status === "ERROR_KEPT");
  const late = (Date.now() - Date.parse(pub.generatedAt)) / 60000 > 120;
  const ok = !bad.length && !late;
  return (
    <div className={`ls-set-status ${ok ? "is-ok" : "is-error"}`} role={ok ? undefined : "alert"}>
      <span className="ls-set-status__icon" aria-hidden>{ok ? <Check size={20} /> : <X size={20} />}</span>
      <div className="ls-set-status__main">
        <strong>{ok ? "ซิงก์สำเร็จ" : status.text}</strong>
        <p>ซิงก์ล่าสุด <b className="ox-num">{fmtTs(pub.generatedAt)}</b> · จากชีต “{pub.source.title}” · {pub.tabs.filter((t) => t.status === "OK").length} แท็บปกติ</p>
        {bad.length > 0 && (
          <ul className="ls-set-status__errors">
            {bad.map((t) => <li key={t.name}>แท็บ “{t.name}” ไม่ผ่านการตรวจ{t.errors[0] ? ` — แถว ${t.errors[0].row}: ${t.errors[0].message}` : ""}{t.errors.length > 1 ? ` (และอีก ${t.errors.length - 1} จุด)` : ""} · ระบบคงข้อมูลเดิมของแท็บนี้ไว้</li>)}
          </ul>
        )}
        {late && <p>ไม่ได้ข้อมูลใหม่นานกว่า 2 ชั่วโมง (ปกติทุก 30 นาที) — ตรวจรอบ “Sync &amp; Deploy” ในหน้า GitHub Actions</p>}
        {!ok && <p><Link href="/admin/import">ดูรายละเอียดที่หน้านำเข้าข้อมูล</Link> · แก้ในชีตแล้วรอรอบซิงก์ถัดไป</p>}
      </div>
    </div>
  );
}

/* ---------- 2. สิทธิ์การมองเห็นของ MC ---------- */
function VisibilityTab() {
  const yes = (t: ReactNode) => <li className="is-yes"><Check size={16} />{t}</li>;
  const no = (t: ReactNode) => <li className="is-no"><X size={16} />{t}</li>;
  return (
    <SettingsPanel icon={<Group size={26} />} title="สิทธิ์การมองเห็นของ MC" desc="ขอบเขตข้อมูลที่ MC เห็นได้ · ตามบทบาทและสิทธิ์เดิมของระบบ">
      <div className="ls-set-grid2">
        <SettingsBox title="ตารางที่เห็น">
          <Field label="รูปแบบตารางที่ MC เห็น" htmlFor="st-vis">
            <select id="st-vis" className="ox-control" disabled value="ALL">
              <option value="ALL">เห็นตารางของทั้งทีม</option>
              <option value="OWN_SHOPS">เห็นเฉพาะร้านที่ตัวเองมีตารางไลฟ์</option>
            </select>
          </Field>
          <div className="ox-alert ox-alert--warning">ยังเลือกไม่ได้ — เดิมค่านี้เก็บไว้ในเบราว์เซอร์ของแอดมินเท่านั้น จึงไม่มีผลกับ MC · ตอนนี้ MC ทุกคนเห็นตารางของทั้งทีม · ต้องเพิ่มที่เก็บในฐานข้อมูลก่อนจึงจะเปิดให้เลือก</div>
          <p className="ox-help">ปรับสิ่งที่ MC เห็นได้ตอนนี้: ซ่อนร้านที่ <Link href="/admin/shops">จัดการร้าน</Link> · เปิด/ปิดแพลตฟอร์มราย MC ที่ <Link href="/admin/members">จัดการ MC</Link></p>
        </SettingsBox>
        <SettingsBox title="สิทธิ์ที่ MC ได้รับตอนนี้">
          <h4 className="ls-set-perm__h">ตารางไลฟ์</h4>
          <ul className="ls-set-perm">
            {yes("ดูตารางของตัวเอง และของสมาชิกในทีม")}
            {yes("ดูตามแพลตฟอร์ม (Shopee / TikTok) ที่เปิดให้ MC คนนั้น · รอบของตัวเองเห็นเสมอ")}
            {yes("ดูสถานะรอบและหมายเหตุของทุกคน")}
            {no("แก้ไขหรือลบตาราง (อ่านอย่างเดียว)")}
            {no("ร้านที่แอดมินซ่อนไว้")}
          </ul>
          <h4 className="ls-set-perm__h">ยอดขายและค่าคอม</h4>
          <ul className="ls-set-perm">
            {yes("ยอดขายและค่าคอมของรอบที่ตัวเองไลฟ์")}
            {no("ยอดขายและค่าคอมของคนอื่น (เห็นเฉพาะแอดมิน)")}
          </ul>
        </SettingsBox>
      </div>
    </SettingsPanel>
  );
}

/* ---------- 3. การแสดงผลตาราง ---------- */
function DisplayTab({ onDirty }: { onDirty(d: boolean): void }) {
  const { db, saveSettings } = useStore();
  const toast = useToast();
  const s = db.settings;
  const [draft, setDraft] = useState({ start: s.dayStartHour, end: s.dayEndHour });
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const dirty = draft.start !== s.dayStartHour || draft.end !== s.dayEndHour;
  const invalid = draft.end <= draft.start;
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  const save = () => {
    if (invalid) return;
    try {
      saveSettings({ dayStartHour: draft.start, dayEndHour: draft.end });
      setError(null);
      setSavedAt(new Date().toISOString());
      toast("success", "บันทึกการตั้งค่าแล้ว");
    } catch (e) { setError(e instanceof Error ? e.message : "ลองใหม่อีกครั้ง"); }
  };
  const hours = Array.from({ length: 25 }, (_, i) => i);
  const left = (draft.start / 24) * 100, width = (Math.max(0, draft.end - draft.start) / 24) * 100;
  return (
    <SettingsPanel icon={<Calendar size={26} />} title="การแสดงผลตาราง" desc="ช่วงเวลาที่ตารางไลฟ์แบบไทม์ไลน์จะแสดง"
      foot={<SaveBar dirty={dirty} busy={false} disabled={invalid} error={error} savedAt={savedAt} onSave={save} onReset={() => { setError(null); setDraft({ start: s.dayStartHour, end: s.dayEndHour }); }} />}>
      <div className="ls-set-grid2">
        <Field label="เริ่มแสดงตั้งแต่" htmlFor="st-start">
          <select id="st-start" className="ox-control" value={draft.start} onChange={(e) => setDraft((d) => ({ ...d, start: +e.target.value }))}>
            {hours.slice(0, 24).map((h) => <option key={h} value={h}>{hh(h)}</option>)}
          </select>
        </Field>
        <Field label="แสดงถึง" htmlFor="st-end" error={invalid ? "เวลาสิ้นสุดต้องหลังเวลาเริ่ม" : null}>
          <select id="st-end" className={`ox-control${invalid ? " is-invalid" : ""}`} value={draft.end} onChange={(e) => setDraft((d) => ({ ...d, end: +e.target.value }))}>
            {hours.slice(1).map((h) => <option key={h} value={h}>{hh(h)}</option>)}
          </select>
        </Field>
      </div>
      <SettingsBox title="ตัวอย่างการแสดงผล">
        <div className="ls-set-timeline" aria-hidden>
          <div className="ls-set-timeline__track">
            {!invalid && <span className="ls-set-timeline__range" style={{ left: `${left}%`, width: `${width}%` }} />}
          </div>
          <div className="ls-set-timeline__ticks">{[0, 6, 12, 18, 24].map((h) => <span key={h} style={{ left: `${(h / 24) * 100}%` }}>{hh(h)}</span>)}</div>
        </div>
        <p className="ls-set-timeline__cap">{invalid ? "ช่วงเวลาไม่ถูกต้อง" : <>ตารางจะแสดงในช่วงเวลา <b className="ox-num">{hh(draft.start)} – {hh(draft.end)}</b></>}</p>
      </SettingsBox>
      <ul className="ls-set-rules">
        <li>มีผลกับตารางแบบไทม์ไลน์ (รายวัน/สัปดาห์) ในหน้าตารางไลฟ์ · ไม่เปลี่ยนเวลาของรอบไลฟ์</li>
        <li>ถ้ามีรอบที่อยู่นอกช่วงนี้ ตารางจะขยายให้เห็นรอบนั้นอัตโนมัติ</li>
        <li>บันทึกไว้ในเบราว์เซอร์นี้ (เครื่องอื่นและ MC ใช้ค่าเริ่มต้น 08:00 – 24:00)</li>
      </ul>
    </SettingsPanel>
  );
}

/* ---------- 4. กติกาไลฟ์ (gl_settings · มีผลกับทุกคนทันที) ---------- */
const RULE_FIELDS: { k: keyof ReportRules; title: string; label: string; digits: number }[] = [
  { k: "minPer2h", title: "เวลาไลฟ์ขั้นต่ำ", label: "ต่อทุก 2 ชม. ของ slot", digits: 3 },
  { k: "graceStart", title: "ขึ้นไลฟ์ก่อนเวลา", label: "ขึ้นก่อนเวลาเริ่มได้ไม่เกิน", digits: 2 },
  { k: "graceEnd", title: "ลงไลฟ์ช้ากว่าเวลา", label: "ลงหลังเวลาจบได้ไม่เกิน", digits: 2 },
];
function RulesTab({ onDirty }: { onDirty(d: boolean): void }) {
  const { rules, installed, loaded, split, reload } = useReportRules();
  const toast = useToast();
  const toDraft = useCallback(() => ({ minPer2h: String(rules.minPer2h), graceStart: String(rules.graceStart), graceEnd: String(rules.graceEnd) }), [rules.minPer2h, rules.graceStart, rules.graceEnd]);
  const [draft, setDraft] = useState<Record<keyof ReportRules, string>>(toDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  useEffect(() => { setDraft(toDraft()); }, [toDraft]);
  const keys = RULE_FIELDS.map((f) => f.k);
  const locked = (k: keyof ReportRules) => k !== "minPer2h" && !split;   // ยังไม่ได้รัน supabase/028
  const errOf = (k: keyof ReportRules) => {
    const raw = draft[k];
    const v = Number(raw);
    return raw === "" || !Number.isInteger(v) || v < RULE_KEYS[k].min || v > RULE_KEYS[k].max ? `กรอกจำนวนเต็ม ${RULE_KEYS[k].min}–${RULE_KEYS[k].max} นาที` : null;
  };
  const dirty = keys.some((k) => draft[k] !== String(rules[k]));
  const invalid = keys.some((k) => errOf(k));
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  const save = async () => {
    if (invalid) return;
    setBusy(true);
    setError(null);
    for (const k of keys) {
      const value = Number(draft[k]);
      if (value === rules[k] || locked(k)) continue;
      const r = await backend.setReportRule(k, value);
      if (!r.ok) {
        setBusy(false);
        const msg = r.error === "BAD_DATA" ? `ค่าต้องเป็นจำนวนเต็ม ${RULE_KEYS[k].min}–${RULE_KEYS[k].max} นาที` : errorText(r);
        setError(msg);
        toast("danger", msg);
        return;
      }
    }
    await reload();
    setBusy(false);
    setSavedAt(new Date().toISOString());
    toast("success", "บันทึกกติกาไลฟ์แล้ว");
  };
  const n = (k: keyof ReportRules) => Number(draft[k]) || 0;
  const r: ReportRules = { minPer2h: n("minPer2h"), graceStart: n("graceStart"), graceEnd: n("graceEnd") };
  const help: Record<keyof ReportRules, ReactNode> = {
    minPer2h: <>= {fmtMin(r.minPer2h)} · ตัวอย่าง: slot 2 ชม. ต้องไลฟ์อย่างน้อย <b>{fmtMin(requiredMinutes(120, r))}</b> · slot 4 ชม. ต้องไลฟ์อย่างน้อย <b>{fmtMin(requiredMinutes(240, r))}</b> · น้อยกว่านี้ = ไลฟ์ไม่ครบเวลา</>,
    graceStart: <>นับเวลาส่วนนี้รวมเป็นเวลาไลฟ์ · ตัวอย่าง slot 14:00–16:00: ขึ้นไลฟ์ได้เร็วสุด <b className="ox-num">{fmtClockMin(14 * 60 - r.graceStart)}</b></>,
    graceEnd: <>นับเวลาส่วนนี้รวมเป็นเวลาไลฟ์ · ตัวอย่าง slot 14:00–16:00: ลงไลฟ์ได้ช้าสุด <b className="ox-num">{fmtClockMin(16 * 60 + r.graceEnd)}</b></>,
  };
  return (
    <SettingsPanel icon={<Time size={26} />} title="กติกาเวลาบันทึกหลังไลฟ์" desc="เวลาไลฟ์ขั้นต่ำ เวลาที่ขึ้นไลฟ์ก่อนได้ และเวลาที่ลงไลฟ์ช้าได้ · มีผลกับทุกคนทันที"
      foot={installed || !loaded ? <SaveBar dirty={dirty} busy={busy} disabled={!loaded || invalid} error={error} savedAt={savedAt} onSave={() => void save()} onReset={() => { setError(null); setDraft(toDraft()); }} /> : undefined}>
      {loaded && !installed ? (
        <div className="ox-alert ox-alert--warning">ฐานข้อมูลยังไม่ได้ติดตั้งส่วนนี้ — รัน supabase/013-live-report-relive.sql ใน Supabase ก่อน (ระหว่างนี้ใช้ค่าเริ่มต้น 1 ชม. 50 นาที ต่อ 2 ชม. · ก่อน/เลทได้ 10 นาที)</div>
      ) : (
        <>
          {loaded && !split && <div className="ox-alert ox-alert--warning">ยังแยกเวลาขึ้นไลฟ์กับลงไลฟ์ไม่ได้ — รัน supabase/028-grace-split.sql ใน Supabase ก่อน · ตอนนี้ทั้งสองใช้ค่าเดียวกัน {rules.graceStart} นาที</div>}
          <div className="ls-set-grid3">
            {RULE_FIELDS.map((f) => {
              const err = errOf(f.k);
              return (
                <SettingsBox key={f.k} title={f.title}>
                  <Field label={`${f.label} (นาที)`} htmlFor={`rr-${f.k}`} error={err}>
                    <span className="ls-unit"><input id={`rr-${f.k}`} className={`ox-control ox-num${err ? " is-invalid" : ""}`} inputMode="numeric" disabled={locked(f.k)} value={draft[f.k]} onChange={(e) => { const v = e.target.value.replace(/\D/g, "").slice(0, f.digits); setDraft((d) => ({ ...d, [f.k]: v })); }} /><span aria-hidden>นาที</span></span>
                  </Field>
                  {!err && <p className="ox-help">{help[f.k]}</p>}
                </SettingsBox>
              );
            })}
          </div>
        </>
      )}
    </SettingsPanel>
  );
}
const fmtClockMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/* ---------- บันทึกการใช้งานในเบราว์เซอร์นี้ (พับไว้) ---------- */
function AuditLog() {
  const { db } = useStore();
  return (
    <details className="ls-set-audit">
      <summary>บันทึกการใช้งาน (Audit Log) · {db.audit.length} รายการล่าสุดในเบราว์เซอร์นี้</summary>
      <div className="ox-table-wrap ls-scroll">
        <table className="ox-table ox-table--data">
          <thead><tr><th>เวลา</th><th>ผู้ทำ</th><th>การกระทำ</th><th>รายละเอียด</th></tr></thead>
          <tbody>{db.audit.slice(0, 200).map((a) => <tr key={a.id}><td className="ox-xs">{fmtTs(a.at)}</td><td>{a.actor}</td><td className="ls-mono">{a.action}</td><td className="ox-xs">{a.detail}</td></tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}
