"use client";
// แอดมิน: สร้างบัญชี / รีเซ็ตรหัสผ่าน / ตั้งสิทธิ์ / ปิดใช้งาน
import { useState } from "react";
import { backend, errorText, type Account, type AuthUser } from "@/lib/backend";
import type { Member } from "@/lib/types";
import { Button, Field, Modal, Toggle, useToast } from "./ui";
import { Trash } from "./icons";
import { useStore } from "@/lib/store";
import type { PlatformCode } from "@/lib/types";
import { ALL_PLATFORMS, enabledPlatforms, togglePlatform } from "@/lib/mc-platforms";

/** รหัสผ่านเริ่มต้นแบบสุ่ม อ่านง่าย (ไม่มี 0/O/1/l) — ผู้ใช้ต้องเปลี่ยนเองตอนเข้าครั้งแรก */
export function genPassword(len = 8) {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  const buf = new Uint32Array(len);
  crypto.getRandomValues(buf);
  return [...buf].map((n) => chars[n % chars.length]).join("");
}

/** ชื่อผู้ใช้แนะนำจากชื่อเล่น/ชื่อ (a–z 0–9 . _ -) */
export function suggestUsername(m: Pick<Member, "id" | "name" | "nickname">, taken: Set<string>) {
  const clean = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9._-]+/g, "").replace(/^[._-]+|[._-]+$/g, "");
  let base = clean(m.nickname) || clean(m.name) || clean(m.id.replace(/^host_/, "")) || "host";
  if (base.length < 3) base = `${base}live`.slice(0, 32);
  let u = base.slice(0, 32), i = 2;
  while (taken.has(u)) u = `${base.slice(0, 29)}${i++}`;
  return u;
}

export type Credential = { name: string; username: string; password: string };

/** แสดงชื่อผู้ใช้ + รหัสผ่านเริ่มต้น ให้แอดมินคัดลอกส่งต่อ (แสดงครั้งเดียว) */
export function CredentialsModal({ items, onClose }: { items: Credential[]; onClose: () => void }) {
  const toast = useToast();
  const text = items.map((c) => `${c.name}\nชื่อผู้ใช้: ${c.username}\nรหัสผ่านเริ่มต้น: ${c.password}`).join("\n\n");
  return (
    <Modal title={items.length > 1 ? `บัญชีที่สร้าง ${items.length} บัญชี` : "ข้อมูลเข้าสู่ระบบ"} onClose={onClose} wide
      foot={<><Button variant="secondary" onClick={() => { void navigator.clipboard?.writeText(text).then(() => toast("success", "คัดลอกแล้ว")); }}>คัดลอกทั้งหมด</Button><Button variant="primary" onClick={onClose}>เสร็จแล้ว</Button></>}>
      <div className="ox-alert ox-alert--warning">รหัสผ่านแสดงครั้งเดียว — คัดลอกส่งให้แต่ละคนเป็นการส่วนตัว ทุกคนต้องตั้งรหัสใหม่ตอนเข้าครั้งแรก</div>
      <div className="ls-cred-list">
        {items.map((c) => (
          <div key={c.username} className="ls-cred">
            <strong>{c.name}</strong>
            <span>ชื่อผู้ใช้ <code>{c.username}</code></span>
            <span>รหัสผ่าน <code>{c.password}</code></span>
          </div>
        ))}
      </div>
    </Modal>
  );
}

/** สร้าง/แก้บัญชีของ 1 คน · subAdmin = สร้างบัญชีแอดมินรองที่ไม่ผูก MC (เฉพาะแอดมินหลัก) */
export function AccountModal({ member, account, taken, selfUsername, onClose, onSaved, onDeleted, subAdmin = false }: {
  member: Member; account: Account | null; taken: Set<string>; selfUsername: string;
  onClose: () => void; onSaved: (cred: Credential | null, user: AuthUser) => void;
  /** supabase/036: ลบบัญชีที่ปิดใช้งานแล้ว · ไม่ส่ง = ไม่แสดงปุ่มลบ */
  onDeleted?: (username: string) => void;
  subAdmin?: boolean;
}) {
  const toast = useToast();
  const isNew = !account;
  const [username, setUsername] = useState(account?.username ?? (subAdmin ? "" : suggestUsername(member, taken)));
  const [displayName, setDisplayName] = useState(account?.display_name ?? (subAdmin ? "" : (member.nickname || member.name)));
  const [role, setRole] = useState<"ADMIN" | "EMPLOYEE">(account?.role ?? (member.id === "mem_admin" ? "ADMIN" : "EMPLOYEE"));
  const [active, setActive] = useState(account?.active ?? true);
  const [reset, setReset] = useState(isNew);
  const [password, setPassword] = useState(genPassword());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const self = account?.username === selfUsername;
  const { isMaster } = useStore();   // supabase/034: ตั้ง/ถอดสิทธิ์ Admin ได้เฉพาะแอดมินหลัก (ฐานข้อมูลตรวจซ้ำ)
  const roleLocked = self || !isMaster;
  // แพลตฟอร์มที่ไลฟ์ (supabase/023) · ค่าเริ่มต้นที่แอดมินตั้ง · MC เปลี่ยนเองได้ภายหลังที่หน้าโปรไฟล์
  const isHostAcc = member.id !== "mem_admin" && member.isHost;
  const startPf = enabledPlatforms(account?.platforms);
  const [platforms, setPlatforms] = useState<PlatformCode[]>(startPf);
  // ลบบัญชี (supabase/036): เฉพาะบัญชีที่ปิดใช้งานแล้ว · ไม่ใช่ของตัวเอง / แอดมินหลัก · บัญชีแอดมินลบได้เฉพาะแอดมินหลัก (ฐานข้อมูลตรวจซ้ำ)
  const deletable = !!account && !!onDeleted && !self && account.admin_level !== "MASTER" && (account.role !== "ADMIN" || isMaster);
  const [confirmDel, setConfirmDel] = useState(false);
  const subNameMissing = subAdmin && !displayName.trim();
  const userTaken = isNew && taken.has(username.trim().toLowerCase());

  async function remove() {
    if (!account) return;
    setBusy(true); setErr(null);
    const r = await backend.deleteUser(account.username);
    setBusy(false);
    if (!r.ok) { setErr(r.error === "NOT_READY" ? "ยังลบบัญชีไม่ได้ — รันไฟล์ supabase/036-delete-user.sql ใน Supabase ก่อน" : errorText(r)); setConfirmDel(false); return; }
    toast("success", `ลบบัญชี @${account.username} แล้ว`);
    onDeleted?.(account.username);
  }

  async function save() {
    if (subNameMissing) { setErr("กรอกชื่อที่แสดง"); return; }
    if (userTaken) { setErr(errorText({ error: "USERNAME_TAKEN" })); return; }
    setBusy(true); setErr(null);
    const r = await backend.saveUser({
      username: username.trim().toLowerCase(), display_name: displayName.trim(),
      host_id: member.id === "mem_admin" ? null : member.id, role, active, password: reset ? password : null,
    });
    if (!r.ok) { setBusy(false); setErr(errorText(r)); return; }
    if (isHostAcc && platforms.join() !== startPf.join()) {
      const p = await backend.setUserPlatforms(r.user.username, platforms);
      if (!p.ok) { setBusy(false); setErr(p.error === "NOT_READY" ? "บันทึกบัญชีแล้ว แต่ยังตั้งแพลตฟอร์มไม่ได้ — รันไฟล์ supabase/023-mc-platforms.sql ใน Supabase ก่อน" : `บันทึกบัญชีแล้ว แต่ตั้งแพลตฟอร์มไม่สำเร็จ: ${errorText(p)}`); return; }
    }
    setBusy(false);
    toast("success", isNew ? `สร้างบัญชี ${username} แล้ว` : `บันทึกบัญชี ${username} แล้ว`);
    onSaved(reset ? { name: displayName, username: r.user.username, password } : null, r.user);
  }

  return (
    <Modal title={subAdmin ? "สร้างบัญชีแอดมินรอง" : isNew ? `สร้างบัญชีให้ ${member.name}` : `บัญชีของ ${member.name}`} onClose={onClose}
      foot={<><Button variant="secondary" onClick={onClose}>ยกเลิก</Button><Button variant="primary" disabled={busy || confirmDel} onClick={() => void save()}>{busy ? "กำลังบันทึก…" : subAdmin ? "สร้างบัญชีแอดมินรอง" : isNew ? "สร้างบัญชี" : "บันทึกบัญชี"}</Button></>}>
      {subAdmin && <div className="ox-alert ox-alert--info">บัญชีนี้เป็นแอดมินรอง ไม่ผูกกับ MC · สร้างเสร็จแล้วตั้งสิทธิ์รายหมวดต่อได้ทันที</div>}
      <Field label="ชื่อผู้ใช้ (ใช้เข้าสู่ระบบ)" required htmlFor="a-user" help={isNew ? "a–z 0–9 . _ - ยาว 3–32 ตัว · เปลี่ยนภายหลังไม่ได้" : "เปลี่ยนไม่ได้"}>
        <input id="a-user" className="ox-control" value={username} disabled={!isNew} autoCapitalize="none" spellCheck={false} onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ""))} />
      </Field>
      <Field label="ชื่อที่แสดง" htmlFor="a-name" required={subAdmin}><input id="a-name" className="ox-control" value={displayName} placeholder={subAdmin ? "เช่น พี่เอ ฝ่ายแอดมิน" : undefined} onChange={(e) => setDisplayName(e.target.value)} /></Field>
      {!subAdmin && <Field label="สิทธิ์" htmlFor="a-role" help={self ? "ลดสิทธิ์บัญชีของตัวเองไม่ได้" : !isMaster ? "ตั้งหรือถอดสิทธิ์ Admin ได้เฉพาะแอดมินหลัก" : "Admin = จัดการระบบ (แอดมินรองตั้งสิทธิ์รายหมวดได้ที่ปุ่ม “สิทธิ์”) · MC = ดูตาราง บันทึก/ดูยอดของตัวเอง"}>
        <select id="a-role" className="ox-control" value={role} disabled={roleLocked} onChange={(e) => setRole(e.target.value as "ADMIN" | "EMPLOYEE")}>
          <option value="EMPLOYEE">MC</option><option value="ADMIN">Admin</option>
        </select>
      </Field>}
      {isHostAcc && <fieldset className="ls-acc-pf"><legend className="ox-label">แพลตฟอร์มที่ไลฟ์ (ค่าเริ่มต้น · MC เปลี่ยนเองได้ที่โปรไฟล์)</legend>
        {ALL_PLATFORMS.map((p) => <label key={p} className="ox-check"><input type="checkbox" checked={platforms.includes(p)}
          onChange={() => { const n = togglePlatform(platforms, p); if (n) setPlatforms(n); }} />{p === "SHOPEE" ? "Shopee" : "TikTok"}</label>)}
      </fieldset>}
      {!subAdmin && <Toggle checked={active} disabled={self} onChange={setActive} label="เปิดใช้งานบัญชี (ปิด = เข้าสู่ระบบไม่ได้)" />}
      {!isNew && <Toggle checked={reset} onChange={setReset} label="รีเซ็ตรหัสผ่าน (ออกจากระบบทุกเครื่อง)" />}
      {reset && (
        <Field label={isNew ? "รหัสผ่านเริ่มต้น" : "รหัสผ่านใหม่"} htmlFor="a-pw" help="ผู้ใช้ต้องตั้งรหัสใหม่เองตอนเข้าสู่ระบบครั้งถัดไป">
          <div className="ls-pw-row">
            <input id="a-pw" className="ox-control ox-num" value={password} onChange={(e) => setPassword(e.target.value)} />
            <Button type="button" variant="secondary" onClick={() => setPassword(genPassword())}>สุ่มใหม่</Button>
          </div>
        </Field>
      )}
      {err && <div className="ox-error" role="alert">{err}</div>}
      {deletable && account && (
        <div className="ls-acc-delete">
          {!account.active ? (confirmDel ? (
            <div className="ox-alert ox-alert--danger" role="alert">
              <strong>ลบบัญชี @{account.username} ถาวร?</strong>
              <span>เข้าสู่ระบบด้วยบัญชีนี้ไม่ได้อีก รูปโปรไฟล์ การรับแจ้งเตือนมือถือ และการรับทราบประกาศจะหายไป · ตารางไลฟ์และผลไลฟ์ของ MC ยังอยู่ครบ · กู้คืนไม่ได้</span>
              <div className="ox-row">
                <Button variant="danger" size="sm" disabled={busy} onClick={() => void remove()}>{busy ? "กำลังลบ…" : "ยืนยันลบบัญชี"}</Button>
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => setConfirmDel(false)}>ไม่ลบ</Button>
              </div>
            </div>
          ) : (
            <Button variant="ghost" size="sm" className="ls-acc-delete__btn" disabled={busy} onClick={() => { setErr(null); setConfirmDel(true); }}><Trash size={14} />ลบบัญชีนี้</Button>
          )) : (
            <span className="ox-xs ox-muted">ลบบัญชีได้เมื่อปิดใช้งานแล้ว (ปิดใช้งาน → บันทึกบัญชี → เปิดหน้านี้อีกครั้ง)</span>
          )}
        </div>
      )}
    </Modal>
  );
}
