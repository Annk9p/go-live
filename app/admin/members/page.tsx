"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import type { Member, Role } from "@/lib/types";
import { AdminOnly } from "@/components/AdminOnly";
import { Avatar, Button, Field, Modal, PageHead, Toggle, useAction, useToast } from "@/components/ui";
import { Edit, Plus, Search, Shield, Trash } from "@/components/icons";
import { durationMinutes, fmtHours, fmtMonthName, roundsOf, todayBangkok } from "@/lib/time";
import { backend, errorText, type Account } from "@/lib/backend";
import { AccountModal, CredentialsModal, genPassword, suggestUsername, type Credential } from "@/components/Accounts";
import { useCommission } from "@/components/LiveReport";
import { MC_TYPE_LABEL } from "@/lib/commission";
import { mcColors } from "@/lib/schedule-export";
import { SignupRequestsPanel } from "@/components/SignupRequests";
import { AdminLevelBadge, PermissionsModal } from "@/components/AdminPermissions";
import { permSummary } from "@/lib/permissions";

// สีประจำตัว MC (เก็บเป็นข้อมูล) — ชุดที่แยกจากสีแพลตฟอร์ม Shopee ส้ม / TikTok ดำ
const HOST_COLORS = ["#0e9f8f", "#db2777", "#2563eb", "#d97706", "#7c3aed", "#0891b2", "#65a30d", "#e11d48", "#4f46e5", "#0d9488", "#c026d3", "#475569"];
/** ชุดสีให้เลือกในหน้าต่าง "สีประจำ MC" (ตั้งเองได้ด้วยตัวเลือกสี) */
const PICK_COLORS = ["#E11D48", "#DB2777", "#C026D3", "#9333EA", "#7C3AED", "#4F46E5", "#2563EB", "#0284C7", "#0891B2", "#0D9488", "#059669", "#16A34A",
  "#65A30D", "#CA8A04", "#D97706", "#EA580C", "#DC2626", "#B45309", "#78716C", "#475569", "#F472B6", "#A78BFA", "#60A5FA", "#34D399"];

export default function MembersPage() {
  return <AdminOnly module="users"><MembersInner /></AdminOnly>;
}

function MembersInner() {
  const { db, saveMember, deleteMember, me, customColors, customColorsState } = useStore();
  const [colorFor, setColorFor] = useState<Member | null>(null);
  const act = useAction();
  const [edit, setEdit] = useState<Partial<Member> | null>(null);
  // ---------- บัญชีเข้าสู่ระบบ (เก็บที่ Supabase) ----------
  const { user, can, isMaster } = useStore();
  // supabase/034: ดูได้อย่างเดียว = ซ่อนปุ่มแก้ไข · บัญชีแอดมินคนอื่นแก้ได้เฉพาะแอดมินหลัก (ฐานข้อมูลตรวจซ้ำ)
  const canManage = can("users", "manage");
  const canOpenAcc = (a: Account | undefined) => canManage && (!a || a.role !== "ADMIN" || a.username === user.username || isMaster);
  const [permFor, setPermFor] = useState<Account | null>(null);
  const toast = useToast();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [accErr, setAccErr] = useState<string | null>(null);
  const [accFor, setAccFor] = useState<Member | null>(null);
  const [creds, setCreds] = useState<Credential[] | null>(null);
  // สร้างบัญชีแอดมินรอง (ไม่ผูก MC · เฉพาะแอดมินหลัก) → แสดงรหัส → เปิดตั้งสิทธิ์ต่อ
  const [newSub, setNewSub] = useState(false);
  const [permAfterCreds, setPermAfterCreds] = useState<Account | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const loadAccounts = useCallback(async () => {
    const r = await backend.listUsers();
    if (r.ok) { setAccounts(r.users); setAccErr(null); } else setAccErr(errorText(r));
  }, []);
  useEffect(() => { void loadAccounts(); }, [loadAccounts]);
  // บัญชี ↔ สมาชิก: MC ผูกด้วย host_id · แอดมินที่ไม่ใช่ MC = แถว "ผู้ดูแลระบบ" (mem_admin)
  const { accOf, otherAdmins } = useMemo(() => {
    const accOf = new Map<string, Account>();
    const noHost = (accounts ?? []).filter((a) => !a.host_id);
    for (const a of accounts ?? []) if (a.host_id) accOf.set(a.host_id, a);
    const main = noHost.find((a) => a.username === user.username) ?? noHost[0];
    if (main) accOf.set("mem_admin", main);
    return { accOf, otherAdmins: noHost.filter((a) => a !== main) };
  }, [accounts, user.username]);
  const taken = useMemo(() => new Set((accounts ?? []).map((a) => a.username)), [accounts]);
  const missing = db.members.filter((m) => m.isHost && m.active && !m.isDemo && !accOf.has(m.id));
  const comm = useCommission();   // ประเภท MC ใน / MC นอก (supabase/015) · ตั้งได้ที่ ตั้งค่าระบบ → ค่าคอมมิชชัน MC
  async function createAll() {
    if (!window.confirm(`สร้างบัญชีให้ MC ที่ยังไม่มีบัญชี ${missing.length} คน (ชื่อผู้ใช้จากชื่อเล่น · รหัสผ่านสุ่ม)?`)) return;
    setBatchBusy(true);
    const used = new Set(taken), out: Credential[] = [], failed: string[] = [];
    for (const m of missing) {
      const username = suggestUsername(m, used), password = genPassword();
      used.add(username);
      const r = await backend.saveUser({ username, display_name: m.nickname || m.name, host_id: m.id, role: "EMPLOYEE", active: true, password });
      if (r.ok) out.push({ name: m.name, username, password }); else failed.push(`${m.name}: ${errorText(r)}`);
    }
    setBatchBusy(false);
    await loadAccounts();
    if (failed.length) toast("danger", `สร้างไม่สำเร็จ ${failed.length} คน — ${failed[0]}`);
    if (out.length) setCreds(out);
  }
  const accountCell = (m: Member) => {
    if (!m.isHost && m.id !== "mem_admin") return <span className="ox-muted">—</span>;
    if (!accounts) return accErr ? <span className="ox-xs ox-muted">โหลดไม่ได้</span> : <span className="ox-skeleton" style={{ display: "inline-block", width: 80, height: 18 }} />;
    const a = accOf.get(m.id);
    if (!a) return canManage ? <Button size="sm" variant="secondary" onClick={() => setAccFor(m)}><Plus size={14} />สร้างบัญชี</Button> : <span className="ox-xs ox-muted">ยังไม่มีบัญชี</span>;
    const inner = (
      <>
        <span className="ls-mono">@{a.username}</span>
        {!a.active ? <span className="ox-badge">ปิดใช้งาน</span> : a.locked ? <span className="ox-badge ox-badge--danger">ล็อก</span> : a.must_change ? <span className="ox-badge ox-badge--warning">รอตั้งรหัส</span> : <span className="ox-badge ox-badge--success">ใช้งาน</span>}
      </>
    );
    return canOpenAcc(a)
      ? <button type="button" className="ls-acc" onClick={() => setAccFor(m)} aria-label={`จัดการบัญชี ${a.username}`}>{inner}</button>
      : <span className="ls-acc is-static" title={canManage ? "บัญชีแอดมินคนอื่นแก้ได้เฉพาะแอดมินหลัก" : undefined}>{inner}</span>;
  };
  const roleOf = (m: Member): Role | null => accOf.get(m.id)?.role ?? null;
  /** สิทธิ์: Admin หลัก/รอง + ปุ่มตั้งสิทธิ์ (เฉพาะแอดมินหลัก เปิดให้แอดมินรอง) */
  const roleCell = (a: Account | undefined) => {
    if (!a) return <span className="ox-muted">—</span>;
    if (a.role !== "ADMIN") return <span className="ox-badge">MC</span>;
    return (
      <div className="ls-role-cell">
        <AdminLevelBadge a={a} />
        {a.admin_level === "SUB" && <span className="ox-xs ox-muted">{permSummary(a.admin_perms)}</span>}
        {isMaster && a.admin_level === "SUB" && <Button size="sm" variant="ghost" onClick={() => setPermFor(a)} aria-label={`ตั้งสิทธิ์ของ ${a.display_name}`}><Shield size={14} />สิทธิ์</Button>}
      </div>
    );
  };
  const [q, setQ] = useState("");
  const [role, setRole] = useState<"ALL" | Role>("ALL");
  const month = todayBangkok().slice(0, 7);
  const counts = useMemo(() => {
    const m = new Map<string, { total: number; minutes: number }>();
    for (const s of db.schedules) {
      const x = m.get(s.hostId) ?? { total: 0, minutes: 0 };
      x.total += roundsOf(s);
      if (s.date.startsWith(month) && s.status !== "CANCELLED") x.minutes += durationMinutes(s);
      m.set(s.hostId, x);
    }
    return m;
  }, [db.schedules, month]);
  const list = db.members.filter((m) => (role === "ALL" || roleOf(m) === role) && (!q.trim() || `${m.name} ${m.nickname} ${m.email}`.toLowerCase().includes(q.trim().toLowerCase())));
  const nextColor = HOST_COLORS.find((c) => !db.members.some((m) => m.color === c)) ?? HOST_COLORS[0];

  return (
    <>
      <PageHead icon={<Shield />} title="จัดการพนักงาน" desc="บัญชีเข้าสู่ระบบ สิทธิ์ Admin / MC และสีประจำตัว MC">
        {canManage && accounts && missing.length > 0 && <Button variant="primary" disabled={batchBusy} onClick={() => void createAll()}>{batchBusy ? "กำลังสร้างบัญชี…" : `สร้างบัญชีให้ MC ที่ยังไม่มี (${missing.length})`}</Button>}
        {isMaster && accounts && <Button variant="secondary" onClick={() => setNewSub(true)}><Shield size={16} />สร้างบัญชีแอดมินรอง</Button>}
        {canManage && <Button variant="secondary" onClick={() => setEdit({ name: "", nickname: "", email: "", role: "EMPLOYEE", isHost: true, color: nextColor, active: true })}><Plus size={16} />เพิ่มพนักงาน</Button>}
      </PageHead>
      <SignupRequestsPanel freeHosts={missing} onChanged={() => void loadAccounts()} />
      <div className="ox-filter-bar" role="search">
        <label className="ls-search"><Search size={16} /><input className="ox-control" type="search" placeholder="ค้นหาชื่อ ชื่อเล่น หรืออีเมล" value={q} onChange={(e) => setQ(e.target.value)} aria-label="ค้นหาพนักงาน" /></label>
        <label className="ls-filter-field"><span className="ox-label">สิทธิ์</span>
          <select className="ox-control" value={role} onChange={(e) => setRole(e.target.value as "ALL" | Role)}><option value="ALL">ทั้งหมด</option><option value="ADMIN">Admin</option><option value="EMPLOYEE">MC</option></select>
        </label>
        <span className="ox-filter-bar__spacer" />
        <span className="ox-filter-bar__meta ox-num">{list.length} จาก {db.members.length} คน · ชั่วโมงไลฟ์นับเฉพาะ {fmtMonthName(month)}</span>
      </div>
      <div className="ox-table-wrap">
        <table className="ox-table ox-table--data">
          <thead><tr><th>พนักงาน</th><th className="ls-hide-sm">อีเมล</th><th>บัญชีเข้าสู่ระบบ</th><th>สิทธิ์</th><th>ประเภท MC</th><th>สี</th><th className="is-num">ตารางไลฟ์</th><th className="is-num">ชั่วโมงเดือนนี้</th><th style={{ width: 1 }} /></tr></thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={9} className="ox-muted">ไม่พบพนักงานที่ตรงกับคำค้นหา</td></tr>}
            {list.map((m) => (
              <tr key={m.id}>
                <td>
                  <div className="ox-row" style={{ flexWrap: "nowrap" }}>
                    <Avatar member={m} />
                    <div style={{ minWidth: 0 }}>
                      <div>{m.name}{m.id === me.id && <span className="ox-badge ox-badge--accent" style={{ marginLeft: 6 }}>คุณ</span>}</div>
                      <div className="ox-xs ox-muted ls-mono">{m.id}</div>
                    </div>
                  </div>
                </td>
                <td className="ls-hide-sm">{m.email || "—"}</td>
                <td>{accountCell(m)}</td>
                <td>{roleCell(accOf.get(m.id))}</td>
                <td>{!m.isHost ? <span className="ox-muted">—</span>
                  : comm.loaded && comm.installed ? <span className={`ls-mctype is-${comm.typeOf(m.id).toLowerCase()}`}>{MC_TYPE_LABEL[comm.typeOf(m.id)]}</span>
                  : <span className="ox-badge" style={{ ["--c" as string]: m.color }}>MC</span>}</td>
                <td>{!m.isHost ? <span className="ox-muted">—</span> : (
                  <button type="button" className="ls-mccolor-btn" onClick={() => setColorFor(m)} disabled={customColorsState !== "ready" || !canManage}
                    title={customColorsState === "off" ? "ยังบันทึกสีไม่ได้ — รัน supabase/030-mc-colors.sql ก่อน" : `เปลี่ยนสีของ ${m.name}`} aria-label={`สีประจำ ${m.name} · กดเพื่อเปลี่ยน`}>
                    <span className="ls-mccolor-chip" style={{ ["--c" as string]: m.color, ["--bg" as string]: mcColors(m.color).bg, ["--fg" as string]: mcColors(m.color).fg }}>{(m.nickname || m.name).toUpperCase().slice(0, 8)}</span>
                    <span className="ox-xs ox-muted">{customColors[m.id] ? "กำหนดเอง" : "อัตโนมัติ"}</span>
                  </button>
                )}</td>
                <td className="is-num">{counts.get(m.id)?.total ?? 0}</td>
                <td className="is-num">{m.isHost ? fmtHours(counts.get(m.id)?.minutes ?? 0) : "—"}</td>
                <td>{canManage && <Button size="sm" variant="ghost" icon aria-label={`แก้ไข ${m.name}`} onClick={() => setEdit(m)}><Edit size={16} /></Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {otherAdmins.length > 0 && (
        <div className="ox-card ls-other-acc">
          <strong>บัญชีแอดมินอื่น (ไม่ผูกกับ MC)</strong>
          <div className="ox-row">{otherAdmins.map((a) => (
            <span key={a.username} className="ls-other-acc__item">
              {canOpenAcc(a)
                ? <button type="button" className="ls-acc" onClick={() => setAccFor({ id: `acc:${a.username}`, name: a.display_name, nickname: a.display_name, email: "", role: "ADMIN", isHost: false, color: "#5b5bd6", active: true })}><span className="ls-mono">@{a.username}</span></button>
                : <span className="ls-acc is-static"><span className="ls-mono">@{a.username}</span></span>}
              {!a.active && <span className="ox-badge">ปิดใช้งาน</span>}
              {roleCell(a)}
            </span>
          ))}</div>
        </div>
      )}
      {accFor && (
        <AccountModal member={accFor.id.startsWith("acc:") ? { ...accFor, id: "mem_admin" } : accFor}
          account={accFor.id.startsWith("acc:") ? otherAdmins.find((a) => `acc:${a.username}` === accFor.id) ?? null : accOf.get(accFor.id) ?? null}
          taken={taken} selfUsername={user.username} onClose={() => setAccFor(null)}
          onSaved={(c) => { setAccFor(null); void loadAccounts(); if (c) setCreds([c]); }}
          onDeleted={() => { setAccFor(null); void loadAccounts(); }} />
      )}
      {newSub && (
        <AccountModal subAdmin member={{ id: "mem_admin", name: "แอดมินรอง", nickname: "", email: "", role: "ADMIN", isHost: false, color: "#5b5bd6", active: true }}
          account={null} taken={taken} selfUsername={user.username} onClose={() => setNewSub(false)}
          onSaved={(c, u) => { setNewSub(false); void loadAccounts(); if (c) setCreds([c]); setPermAfterCreds({ ...u, locked: false, last_seen: null }); }} />
      )}
      {permFor && <PermissionsModal account={permFor} onClose={() => setPermFor(null)} onSaved={() => { setPermFor(null); void loadAccounts(); }} />}
      {creds && <CredentialsModal items={creds} onClose={() => { setCreds(null); if (permAfterCreds) { setPermFor(permAfterCreds); setPermAfterCreds(null); } }} />}
      {colorFor && <ColorModal m={colorFor} custom={!!customColors[colorFor.id]} others={db.members.filter((x) => x.isHost && x.id !== colorFor.id)} onClose={() => setColorFor(null)} />}
      {edit && <MemberModal m={edit} onClose={() => setEdit(null)} onSave={(v) => { if (act(() => saveMember(v), `บันทึก ${v.name} แล้ว`)) setEdit(null); }}
        onDelete={edit.id && edit.id.startsWith("mem_") && edit.id !== me.id && accounts && !accOf.has(edit.id) && !db.schedules.some((s) => s.hostId === edit.id)
          ? () => { const id = edit.id!, name = edit.name ?? ""; if (act(() => { deleteMember(id); return true; }, `ลบ ${name} แล้ว`)) setEdit(null); } : undefined}
        account={edit.id && (edit.isHost || edit.id === "mem_admin") ? (accounts ? accOf.get(edit.id) ?? null : undefined) : undefined}
        onAccount={() => { const m = db.members.find((x) => x.id === edit.id); if (m) { setEdit(null); setAccFor(m); } }} />}
    </>
  );
}

// account: บัญชีที่ผูกกับพนักงานคนนี้ (null = ยังไม่มีบัญชี · undefined = ไม่แสดงส่วนนี้) — สิทธิ์ Admin/MC ตั้งที่หน้าต่างบัญชี ไม่ได้เก็บกับพนักงาน
// onDelete: ส่งมาเฉพาะแถวที่เพิ่มเองในแอป ไม่มีบัญชีเข้าสู่ระบบ และไม่มีตารางไลฟ์
function MemberModal({ m, onClose, onSave, account, onAccount, onDelete }: { m: Partial<Member>; onClose: () => void; onSave: (v: Omit<Member, "id"> & { id?: string }) => void; account?: Account | null; onAccount?: () => void; onDelete?: () => void }) {
  const [confirmDel, setConfirmDel] = useState(false);
  const [v, setV] = useState({ name: "", nickname: "", email: "", role: "EMPLOYEE" as Role, isHost: true, color: HOST_COLORS[0], active: true, ...m });
  const [touched, setTouched] = useState(false);
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((x) => ({ ...x, [k]: val }));
  const err = touched && !v.name.trim() ? "กรุณาระบุชื่อ" : null;
  const submit = () => { setTouched(true); if (v.name.trim()) onSave(v as Omit<Member, "id"> & { id?: string }); };
  const dirty = (["name", "nickname", "email", "isHost", "color", "active"] as const).some((k) => v[k] !== { name: "", nickname: "", email: "", isHost: true, color: HOST_COLORS[0], active: true, ...m }[k]);
  const openAccount = () => { if (!dirty || window.confirm("ข้อมูลพนักงานที่แก้ไว้ยังไม่ได้บันทึก — ไปหน้าบัญชีโดยไม่บันทึก?")) onAccount?.(); };
  return (
    <Modal title={m.id ? "แก้ไขพนักงาน" : "เพิ่มพนักงาน"} onClose={onClose} foot={<><Button variant="secondary" onClick={onClose}>ยกเลิก</Button><Button variant="primary" onClick={submit}>บันทึกพนักงาน</Button></>}>
      <Field label="ชื่อ (ใช้จับคู่กับคอลัมน์ host_name ในชีต)" required htmlFor="m-name" error={err}>
        <input id="m-name" className="ox-control" value={v.name} aria-invalid={!!err} onChange={(e) => set("name", e.target.value)} autoFocus />
      </Field>
      <div className="ls-two-col">
        <Field label="ชื่อเล่น" htmlFor="m-nick" help="ใช้จับคู่ host_name ได้เช่นกัน"><input id="m-nick" className="ox-control" value={v.nickname} onChange={(e) => set("nickname", e.target.value)} /></Field>
        <Field label="อีเมล (ใช้ Login ใน Phase ถัดไป)" htmlFor="m-email"><input id="m-email" type="email" className="ox-control" value={v.email} onChange={(e) => set("email", e.target.value)} /></Field>
      </div>
      <Toggle checked={v.isHost} onChange={(x) => set("isHost", x)} label="เป็น MC (แสดงเป็นคอลัมน์ในตาราง)" />
      {v.isHost && m.id && <p className="ox-xs ox-muted">สีประจำ MC ตั้งได้ที่คอลัมน์ “สี” ในตารางพนักงาน</p>}
      {v.isHost && !m.id && (
        <Field label="สีประจำตัว MC">
          <div className="ls-swatches" role="radiogroup" aria-label="สีประจำตัว">
            {HOST_COLORS.map((c) => <button key={c} type="button" role="radio" aria-checked={v.color === c} aria-label={c} className="ls-swatch" style={{ ["--c" as string]: c }} onClick={() => set("color", c)} />)}
          </div>
        </Field>
      )}
      <Toggle checked={v.active} onChange={(x) => set("active", x)} label="เปิดใช้งานบัญชี" />
      {account !== undefined && onAccount && (
        <div className="ls-member-acc">
          <div className="ls-member-acc__info">
            <strong>บัญชีเข้าสู่ระบบ · สิทธิ์</strong>
            {account
              ? <span className="ox-row" style={{ gap: 6 }}><span className="ls-mono">@{account.username}</span>{account.role === "ADMIN" ? <span className="ox-badge ox-badge--accent">Admin</span> : <span className="ox-badge">MC</span>}</span>
              : <span className="ox-xs ox-muted">ยังไม่มีบัญชีเข้าสู่ระบบ</span>}
            <span className="ox-xs ox-muted">ตั้งเป็น Admin ได้ที่หน้าต่างบัญชี · MC ที่เป็น Admin สลับมุมมอง MC / Admin ได้ในหน้าโปรไฟล์</span>
          </div>
          <Button size="sm" variant="secondary" onClick={openAccount}>{account ? <><Shield size={14} />เปลี่ยนสิทธิ์ / จัดการบัญชี</> : <><Plus size={14} />สร้างบัญชี</>}</Button>
        </div>
      )}
      {onDelete && (
        <div className="ls-acc-delete">
          {confirmDel ? (
            <div className="ox-alert ox-alert--danger" role="alert">
              <strong>ลบ {m.name} ออกจากรายชื่อพนักงาน?</strong>
              <span>แถวนี้ไม่มีบัญชีเข้าสู่ระบบและไม่มีตารางไลฟ์ · ลบแล้วกู้คืนไม่ได้</span>
              <div className="ox-row">
                <Button variant="danger" size="sm" onClick={onDelete}>ยืนยันลบพนักงาน</Button>
                <Button variant="secondary" size="sm" onClick={() => setConfirmDel(false)}>ไม่ลบ</Button>
              </div>
            </div>
          ) : (
            <Button variant="ghost" size="sm" className="ls-acc-delete__btn" onClick={() => setConfirmDel(true)}><Trash size={14} />ลบพนักงานนี้</Button>
          )}
        </div>
      )}
    </Modal>
  );
}

/** สีประจำ MC (supabase/030): บันทึกที่เซิร์ฟเวอร์ ใช้แทนสีอัตโนมัติจากการซิงก์ชีต ทุกหน้าและไฟล์ที่ส่งออก */
function ColorModal({ m, custom, others, onClose }: { m: Member; custom: boolean; others: Member[]; onClose: () => void }) {
  const { setMcColor } = useStore();
  const toast = useToast();
  const [c, setC] = useState(m.color.toUpperCase());
  const [busy, setBusy] = useState(false);
  const valid = /^#[0-9A-F]{6}$/.test(c);
  const same = valid ? others.filter((o) => o.color.toUpperCase() === c) : [];
  const save = async (color: string | null) => {
    setBusy(true);
    const err = await setMcColor(m.id, color);
    setBusy(false);
    if (err) { toast("danger", err); return; }
    toast("success", color ? `เปลี่ยนสีของ ${m.name} แล้ว` : `${m.name} กลับไปใช้สีอัตโนมัติแล้ว`);
    onClose();
  };
  const tone = valid ? mcColors(c) : { bg: "#F1F3F6", fg: "#1F2937" };
  return (
    <Modal title={`สีประจำ MC · ${m.name}`} onClose={onClose}
      foot={<>
        {custom && <Button variant="ghost" disabled={busy} onClick={() => void save(null)}>ใช้สีอัตโนมัติ</Button>}
        <span className="ls-plan-bar__spacer" />
        <Button variant="secondary" onClick={onClose}>ยกเลิก</Button>
        <Button variant="primary" disabled={busy || !valid || c === m.color.toUpperCase()} onClick={() => void save(c)}>{busy ? "กำลังบันทึก…" : "บันทึกสี"}</Button>
      </>}>
      <div className="ls-mccolor-preview">
        <span className="ls-mccolor-chip is-lg" style={{ ["--c" as string]: c, ["--bg" as string]: tone.bg, ["--fg" as string]: tone.fg }}>{(m.nickname || m.name).toUpperCase().slice(0, 8)}</span>
        <span className="ox-xs ox-muted">ตัวอย่างช่องในตารางไลฟ์ · ใช้กับทุกตาราง จุดสีหน้าชื่อ และไฟล์ Excel ที่ส่งออก</span>
      </div>
      <Field label="เลือกสี">
        <div className="ls-swatches" role="radiogroup" aria-label="ชุดสี">
          {PICK_COLORS.map((x) => <button key={x} type="button" role="radio" aria-checked={c === x} aria-label={x} className="ls-swatch" style={{ ["--c" as string]: x }} onClick={() => setC(x)} />)}
        </div>
      </Field>
      <Field label="หรือกำหนดเอง" htmlFor="mc-color">
        <div className="ox-row" style={{ gap: 8, flexWrap: "nowrap" }}>
          <input id="mc-color" type="color" className="ls-mccolor-input" value={valid ? c.toLowerCase() : "#000000"} onChange={(e) => setC(e.target.value.toUpperCase())} aria-label="ตัวเลือกสี" />
          <input className="ox-control ls-mono" value={c} maxLength={7} onChange={(e) => setC(e.target.value.trim().toUpperCase())} aria-label="รหัสสี" aria-invalid={!valid} style={{ maxWidth: 120 }} />
        </div>
      </Field>
      {!valid && <p className="ox-error">ใส่รหัสสีแบบ #RRGGBB เช่น #2563EB</p>}
      {same.length > 0 && <div className="ox-alert ox-alert--warning">สีนี้ซ้ำกับ {same.map((o) => o.name).join(", ")} — ในตารางจะแยกกันยาก</div>}
    </Modal>
  );
}
