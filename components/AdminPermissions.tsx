"use client";
// ตั้งสิทธิ์แอดมินรอง (supabase/034 · gl_admin_perms_set) — เปิดได้เฉพาะแอดมินหลัก
// ตาราง 9 หมวด × 3 ระดับ (ไม่เห็น / ดูได้ / จัดการได้) · บันทึกแล้วมีผลเมื่อแอดมินรองโหลดหน้าใหม่ · มีประวัติทุกครั้ง
import { useState } from "react";
import { Button, Modal, useToast } from "@/components/ui";
import { backend, errorText, type Account } from "@/lib/backend";
import { ADMIN_MODULES, PERM_LABEL, permSummary, type AdminPerms, type PermLevel } from "@/lib/permissions";

const LEVELS: PermLevel[] = ["none", "view", "manage"];

/** ป้ายระดับแอดมินในตารางพนักงาน */
export function AdminLevelBadge({ a }: { a: Pick<Account, "role" | "admin_level" | "admin_perms"> }) {
  if (a.role !== "ADMIN") return null;
  if (a.admin_level === "MASTER") return <span className="ox-badge ox-badge--accent ls-lvl is-master">Admin หลัก</span>;
  if (a.admin_level === "SUB") return <span className="ox-badge ls-lvl is-sub" title={permSummary(a.admin_perms)}>Admin รอง</span>;
  return <span className="ox-badge ox-badge--accent">Admin</span>;
}

export function PermissionsModal({ account, onClose, onSaved }: { account: Account; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const start: AdminPerms = Object.fromEntries(ADMIN_MODULES.map((m) => [m.id, account.admin_perms?.[m.id] ?? "manage"]));
  const [perms, setPerms] = useState<AdminPerms>(start);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dirty = ADMIN_MODULES.some((m) => perms[m.id] !== start[m.id]);
  const setAll = (lv: PermLevel) => setPerms(Object.fromEntries(ADMIN_MODULES.map((m) => [m.id, lv])));
  async function save() {
    setBusy(true); setErr(null);
    const r = await backend.setAdminPerms(account.username, perms);
    setBusy(false);
    if (!r.ok) { setErr(r.error === "NOT_READY" ? "ฐานข้อมูลยังไม่ได้ติดตั้งส่วนนี้ — รัน supabase/034-admin-permissions.sql ก่อน" : errorText(r)); return; }
    toast("success", `บันทึกสิทธิ์ของ ${account.display_name} แล้ว · มีผลเมื่อเขาโหลดหน้าใหม่`);
    onSaved();
  }
  return (
    <Modal title={`สิทธิ์ของ ${account.display_name}`} onClose={onClose} wide
      foot={<><Button onClick={onClose}>ยกเลิก</Button><Button variant="primary" disabled={!dirty || busy} onClick={() => void save()}>{busy ? "กำลังบันทึก…" : "บันทึกสิทธิ์"}</Button></>}>
      <p className="ox-help">แอดมินรอง <span className="ls-mono">@{account.username}</span> · ตรวจสิทธิ์ที่ฐานข้อมูลทุกครั้ง · แก้บัญชีแอดมินคนอื่นและตั้งสิทธิ์ได้เฉพาะแอดมินหลัก</p>
      <div className="ox-row ls-perm-quick">
        <span className="ox-xs ox-muted">ตั้งทุกหมวดเป็น</span>
        {LEVELS.map((lv) => <Button key={lv} size="sm" variant="ghost" onClick={() => setAll(lv)}>{PERM_LABEL[lv]}</Button>)}
      </div>
      <div className="ox-table-wrap">
        <table className="ox-table ls-perm-matrix">
          <thead><tr><th>หมวด</th>{LEVELS.map((lv) => <th key={lv} className="is-c">{PERM_LABEL[lv]}</th>)}</tr></thead>
          <tbody>
            {ADMIN_MODULES.map((m) => (
              <tr key={m.id}>
                <th scope="row"><div>{m.label}</div><div className="ox-xs ox-muted">{m.desc}</div></th>
                {LEVELS.map((lv) => (
                  <td key={lv} className="is-c" data-l={PERM_LABEL[lv]}>
                    <input type="radio" name={`perm-${m.id}`} checked={perms[m.id] === lv} onChange={() => setPerms((p) => ({ ...p, [m.id]: lv }))}
                      aria-label={`${m.label}: ${PERM_LABEL[lv]}`} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ox-xs ox-muted">ไม่เห็น = ไม่มีเมนูและเข้าหน้านั้นไม่ได้ · ดูได้ = เห็นข้อมูลแต่แก้ไม่ได้ · จัดการได้ = เพิ่ม/แก้/ลบได้ · ยอดขายที่ MC กรอกยังเป็นข้อมูลส่วนตัวของ MC ทุกกรณี</p>
      {err && <div className="ox-error" role="alert">{err}</div>}
    </Modal>
  );
}
