"use client";
// ประวัติการแก้ไขของแอดมิน (supabase/034 · gl_audit_list) — แท็บในหน้าตั้งค่าระบบ
// อ่านอย่างเดียว: ฐานข้อมูลไม่ยอมให้แก้/ลบประวัติ (แม้แต่แอดมินหลัก) · ไม่มียอดขาย/ค่าคอมของ MC ในประวัติ
import { useCallback, useEffect, useMemo, useState } from "react";
import { History } from "@/components/icons";
import { Button, Field } from "@/components/ui";
import { SettingsPanel } from "@/components/SettingsKit";
import { backend, errorText, type AuditEntry } from "@/lib/backend";
import { ADMIN_MODULES, PERM_LABEL, type AdminModule, type PermLevel } from "@/lib/permissions";
import { fmtTs, todayBangkok } from "@/lib/time";

const ACTION_LABEL: Record<string, string> = {
  "users:save_user": "บันทึกบัญชีพนักงาน", "users:permissions": "ตั้งสิทธิ์แอดมินรอง", "users:mc_color": "เปลี่ยนสีประจำ MC", "users:delete_user": "ลบบัญชี",
  "users:platforms": "ตั้งแพลตฟอร์มของ MC", "users:signup_approved": "อนุมัติคำขอบัญชี", "users:signup_rejected": "ปฏิเสธคำขอบัญชี",
  "schedule:sync_sheet": "ซิงก์ชีต (ตารางเปลี่ยน)", "schedule:publish_plan": "เผยแพร่ตารางที่จัดในแอป", "schedule:discard_draft": "ทิ้งฉบับร่างตาราง",
  "schedule:set_app_month": "ตั้งเดือนแรกที่จัดตารางในแอป", "schedule:set_source": "เลือกแหล่งตาราง (ชีต / ในแอป)", "schedule:note_save": "บันทึกหมายเหตุบนตาราง", "schedule:note_delete": "ลบหมายเหตุบนตาราง",
  "live_reports:report_save": "บันทึกผลไลฟ์", "live_reports:report_clear": "ล้างผลไลฟ์", "live_reports:report_bonus_approve": "อนุมัติโบนัส",
  "live_reports:report_bonus_reject": "ไม่อนุมัติโบนัส", "live_reports:remind": "เตือน MC บันทึกผล",
  "live_reports:slot_no_show": "ระบุขาดไลฟ์", "live_reports:slot_reset": "คืนสถานะรอบ", "live_reports:slot_confirm": "ยืนยันรอบ",
  "live_reports:slot_cancel": "ยกเลิกรอบ", "live_reports:slot_handover": "ส่งต่อรอบ", "live_reports:slot_withdraw": "ถอนการส่งต่อ",
  "live_reports:slot_accept": "รับรอบแทน", "live_reports:slot_decline": "ปฏิเสธรับรอบ", "live_reports:slot_book": "จองรอบว่าง",
  "shops:hide": "ซ่อนร้านจาก MC", "shops:show": "แสดงร้านให้ MC",
  "settings:set": "แก้การตั้งค่า", "settings:set_many": "แก้การตั้งค่า", "settings:holiday_save": "บันทึกวันหยุด", "settings:holiday_delete": "ลบวันหยุด",
  "commission:set_type": "ตั้งประเภท MC", "commission:set_mc": "ตั้งอัตราค่าคอมราย MC", "commission:recalc": "คำนวณค่าคอมใหม่", "commission:work_schedule": "ตั้งเวลาทำงาน MC",
  "announcements:save": "บันทึกประกาศ", "feedback:update": "ตอบ/เปลี่ยนสถานะเรื่องที่แจ้ง",
};
const moduleLabel = (m: string) => ADMIN_MODULES.find((x) => x.id === m)?.label ?? m;
const actionLabel = (e: AuditEntry) => ACTION_LABEL[`${e.module}:${e.action}`] ?? e.action;
const daysAgo = (n: number) => { const d = new Date(`${todayBangkok()}T12:00:00+07:00`); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };

/** สรุปรายละเอียดเป็นข้อความสั้น · สิทธิ์: บอกหมวดที่เปลี่ยน */
function detailText(e: AuditEntry): string {
  const d = e.detail ?? {};
  if (e.module === "users" && e.action === "permissions") {
    const b = (d.before ?? {}) as Record<string, PermLevel>, a = (d.after ?? {}) as Record<string, PermLevel>;
    const ch = ADMIN_MODULES.filter((m) => (b[m.id] ?? "manage") !== (a[m.id] ?? "manage")).map((m) => `${m.label}: ${PERM_LABEL[b[m.id] ?? "manage"]} → ${PERM_LABEL[a[m.id] ?? "manage"]}`);
    return ch.length ? ch.join(" · ") : "ไม่มีการเปลี่ยน";
  }
  if (e.module === "users" && e.action === "save_user")
    return [d.new ? "สร้างบัญชีใหม่" : null, d.role === "ADMIN" ? "สิทธิ์ Admin" : "สิทธิ์ MC", d.active === false ? "ปิดใช้งาน" : null, d.password_reset ? "ตั้งรหัสผ่านใหม่" : null].filter(Boolean).join(" · ");
  if (e.module === "users" && e.action === "delete_user")
    return [d.display_name ? `${d.display_name}` : null, d.role === "ADMIN" ? "บัญชี Admin" : "บัญชี MC", d.host_id ? `MC ${d.host_id}` : null].filter(Boolean).join(" · ");
  if (e.action === "set") return `${d.value ?? ""}`;
  const skip = new Set(["schedule_id", "updated_at", "created_at", "data", "recorded_by", "recorded_by_name"]);
  return Object.entries(d).filter(([k, v]) => !skip.has(k) && v !== null && v !== "" && typeof v !== "object").slice(0, 6).map(([k, v]) => `${k}: ${v}`).join(" · ");
}

export function AuditTab() {
  const [from, setFrom] = useState(() => daysAgo(6));
  const [to, setTo] = useState(() => todayBangkok());
  const [module, setModule] = useState<AdminModule | "">("");
  const [actor, setActor] = useState("");
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notReady, setNotReady] = useState(false);
  const load = useCallback(async () => {
    setRows(null); setErr(null);
    const r = await backend.auditList({ from, to, module, actor, limit: 500 });
    if (r.ok) { setRows(r.rows); setNotReady(false); }
    else if (r.error === "NOT_READY") { setNotReady(true); setRows([]); }
    else { setErr(errorText(r)); setRows([]); }
  }, [from, to, module, actor]);
  useEffect(() => { void load(); }, [load]);
  const actors = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows ?? []) m.set(r.actor, r.actor_name || r.actor);
    if (actor && !m.has(actor)) m.set(actor, actor);
    return [...m].sort((a, b) => a[1].localeCompare(b[1], "th"));
  }, [rows, actor]);
  const bad = from > to;

  return (
    <SettingsPanel icon={<History size={26} />} title="ประวัติการแก้ไข" desc="ใครแก้อะไร เมื่อไหร่ · บันทึกโดยระบบ แก้หรือลบไม่ได้ · ไม่มียอดขายของ MC">
      {notReady ? (
        <div className="ox-alert ox-alert--warning">ฐานข้อมูลยังไม่ได้ติดตั้งส่วนนี้ — รัน supabase/034-admin-permissions.sql ใน Supabase ก่อน</div>
      ) : (
        <>
          <div className="ox-filter-bar ls-audit-filter" role="search">
            <Field label="ตั้งแต่" htmlFor="au-from"><input id="au-from" type="date" className="ox-control" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></Field>
            <Field label="ถึง" htmlFor="au-to"><input id="au-to" type="date" className="ox-control" value={to} min={from} max={todayBangkok()} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field>
            <Field label="หมวด" htmlFor="au-mod">
              <select id="au-mod" className="ox-control" value={module} onChange={(e) => setModule(e.target.value as AdminModule | "")}>
                <option value="">ทุกหมวด</option>
                {ADMIN_MODULES.filter((m) => m.id !== "audit").map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </Field>
            <Field label="ผู้แก้ไข" htmlFor="au-actor">
              <select id="au-actor" className="ox-control" value={actor} onChange={(e) => setActor(e.target.value)}>
                <option value="">ทุกคน</option>
                {actors.map(([u, n]) => <option key={u} value={u}>{n} (@{u})</option>)}
              </select>
            </Field>
            <span className="ox-filter-bar__spacer" />
            <Button size="sm" variant="secondary" onClick={() => void load()} disabled={bad}>โหลดใหม่</Button>
          </div>
          {err && <div className="ox-alert ox-alert--danger" role="alert">โหลดประวัติไม่สำเร็จ: {err}</div>}
          {rows === null ? <div className="ox-skeleton" style={{ height: 160 }} /> : rows.length === 0 && !err ? (
            <p className="ox-muted ls-audit-empty">ไม่มีประวัติการแก้ไขในช่วงที่เลือก</p>
          ) : rows.length > 0 && (
            <>
              <p className="ox-xs ox-muted ox-num">{rows.length >= 500 ? "แสดง 500 รายการล่าสุด — เลือกช่วงวันที่ให้แคบลงเพื่อดูเพิ่ม" : `${rows.length} รายการ`}</p>
              <div className="ox-table-wrap ls-scroll ls-audit">
                <table className="ox-table ox-table--data">
                  <thead><tr><th>เวลา</th><th>ผู้แก้ไข</th><th>หมวด</th><th>การกระทำ</th><th>รายการ</th><th>รายละเอียด</th></tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td className="ox-xs ox-num" data-l="เวลา">{fmtTs(r.at)}</td>
                        <td data-l="ผู้แก้ไข">{r.actor_name || r.actor}<div className="ox-xs ox-muted ls-mono">@{r.actor}</div></td>
                        <td data-l="หมวด"><span className="ox-badge">{moduleLabel(r.module)}</span></td>
                        <td data-l="การกระทำ">{actionLabel(r)}</td>
                        <td className="ls-mono ox-xs" data-l="รายการ">{r.target || "—"}</td>
                        <td className="ox-xs" data-l="รายละเอียด">{detailText(r) || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </SettingsPanel>
  );
}
