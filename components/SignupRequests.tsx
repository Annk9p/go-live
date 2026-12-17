"use client";
// คำขอสร้างบัญชี (supabase/031) — คนที่ยังไม่มีบัญชีขอจากหน้าเข้าสู่ระบบ แอดมินอนุมัติ (ผูก MC + สิทธิ์) หรือปฏิเสธ
// อนุมัติแล้วเท่านั้นจึงมีบัญชีจริง · ผู้ขอเข้าด้วยรหัสที่ตั้งเองตอนขอ
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useStore } from "@/lib/store";
import type { Member } from "@/lib/types";
import { backend, errorText, type SignupRequest } from "@/lib/backend";
import { fmtTs } from "@/lib/time";
import { Button, Field, Modal, useToast } from "./ui";
import { CheckCircle, User } from "./icons";

const norm = (s: string) => s.trim().toLowerCase();

/** ส่วน "คำขอสร้างบัญชี" ในหน้าจัดการพนักงาน · freeHosts = MC ที่ยังไม่มีบัญชี */
export function SignupRequestsPanel({ freeHosts, onChanged }: { freeHosts: Member[]; onChanged: () => void }) {
  const canManage = useStore().can("users", "manage");   // supabase/034: ดูได้อย่างเดียว = ไม่มีปุ่มอนุมัติ/ปฏิเสธ
  const [list, setList] = useState<SignupRequest[] | null>(null);
  const [state, setState] = useState<"ok" | "not-ready" | "error">("ok");
  const [approve, setApprove] = useState<SignupRequest | null>(null);
  const [reject, setReject] = useState<SignupRequest | null>(null);
  const load = useCallback(async () => {
    const r = await backend.signupList();
    if (r.ok) { setList(r.requests); setState("ok"); } else setState(r.error === "NOT_READY" ? "not-ready" : "error");
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (state === "not-ready") return <div className="ox-alert ox-alert--info ls-signup-off">ระบบ "ขอสร้างบัญชีเอง" ยังไม่เปิด — รัน <code>supabase/031-signup-requests.sql</code> ใน Supabase SQL Editor ก่อน</div>;
  if (state === "error" || !list) return null;
  const pending = list.filter((r) => r.status === "PENDING");
  const done = list.filter((r) => r.status !== "PENDING");
  if (!list.length) return null;
  const after = () => { void load(); onChanged(); };
  return (
    <section className="ox-card ls-signup" aria-label="คำขอสร้างบัญชี">
      <div className="ls-signup__head">
        <span className="ls-signup__icon" aria-hidden><User size={18} /></span>
        <div>
          <strong>คำขอสร้างบัญชี</strong>
          <p className="ox-xs ox-muted">คนที่ขอจากหน้าเข้าสู่ระบบ · อนุมัติแล้วเข้าใช้ด้วยรหัสที่ตั้งเองได้ทันที</p>
        </div>
        {pending.length > 0 && <span className="ox-badge ox-badge--danger ox-num">รออนุมัติ {pending.length}</span>}
      </div>
      {pending.length === 0 && <p className="ox-muted ox-xs">ไม่มีคำขอที่รออนุมัติ</p>}
      <ul className="ls-signup__list">
        {pending.map((r) => (
          <li key={r.id}>
            <div className="ls-signup__who">
              <strong>{r.display_name}</strong> <span className="ls-mono ox-xs">@{r.username}</span>
              {r.note && <p className="ls-signup__note">“{r.note}”</p>}
              <small className="ox-muted ox-num">ขอเมื่อ {fmtTs(r.created_at)}{r.username_taken ? " · ชื่อผู้ใช้นี้มีบัญชีแล้ว" : ""}</small>
            </div>
            {canManage && <div className="ls-signup__act">
              <Button size="sm" variant="primary" disabled={r.username_taken} onClick={() => setApprove(r)}>อนุมัติ</Button>
              <Button size="sm" onClick={() => setReject(r)}>ปฏิเสธ</Button>
            </div>}
          </li>
        ))}
      </ul>
      {done.length > 0 && (
        <details className="ls-signup__done">
          <summary>ที่ตัดสินแล้ว ({done.length})</summary>
          <ul>
            {done.map((r) => (
              <li key={r.id}>
                <span className={`ox-badge ${r.status === "APPROVED" ? "ox-badge--success" : ""}`}>{r.status === "APPROVED" ? "อนุมัติ" : "ปฏิเสธ"}</span>
                <span>{r.display_name} <span className="ls-mono ox-xs">@{r.username}</span></span>
                <small className="ox-muted ox-num">{fmtTs(r.decided_at)} · โดย {r.decided_by ?? "—"}{r.reason ? ` · ${r.reason}` : ""}</small>
              </li>
            ))}
          </ul>
        </details>
      )}
      {approve && <ApproveModal r={approve} freeHosts={freeHosts} onClose={() => setApprove(null)} onDone={() => { setApprove(null); after(); }} />}
      {reject && <RejectModal r={reject} onClose={() => setReject(null)} onDone={() => { setReject(null); after(); }} />}
    </section>
  );
}

function ApproveModal({ r, freeHosts, onClose, onDone }: { r: SignupRequest; freeHosts: Member[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { isMaster } = useStore();   // supabase/034: อนุมัติเป็นแอดมินได้เฉพาะแอดมินหลัก
  // เดา MC จากชื่อที่กรอก (ชื่อเล่น/ชื่อจริงตรงกัน) — แอดมินเปลี่ยนได้
  const guess = useMemo(() => {
    const words = [r.display_name, r.username, r.note].join(" ").toLowerCase();
    return freeHosts.find((m) => [m.nickname, m.name].some((n) => n && norm(n).length >= 2 && words.includes(norm(n))))?.id ?? "";
  }, [r, freeHosts]);
  const [host, setHost] = useState(guess);
  const [role, setRole] = useState<"EMPLOYEE" | "ADMIN">("EMPLOYEE");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    if (role === "EMPLOYEE" && !host) { setErr("เลือก MC ในตารางที่จะผูกกับบัญชีนี้"); return; }
    setBusy(true); setErr(null);
    const x = await backend.signupDecide(r.id, true, { host_id: host || null, role });
    setBusy(false);
    if (!x.ok) { setErr(errorText(x)); return; }
    toast("success", `อนุมัติ @${r.username} แล้ว — เข้าสู่ระบบได้ทันที`);
    onDone();
  }
  return (
    <Modal title="อนุมัติคำขอสร้างบัญชี" onClose={onClose}
      foot={<><Button onClick={onClose}>ยกเลิก</Button><Button variant="primary" disabled={busy} onClick={() => void go()}><CheckCircle size={16} />{busy ? "กำลังอนุมัติ…" : "อนุมัติและสร้างบัญชี"}</Button></>}>
      <div className="ls-signup__summary">
        <strong>{r.display_name}</strong> <span className="ls-mono ox-xs">@{r.username}</span>
        {r.note && <p className="ls-signup__note">“{r.note}”</p>}
      </div>
      <Field label="สิทธิ์" htmlFor="su-role">
        <select id="su-role" className="ox-control" value={role} onChange={(e) => { setRole(e.target.value as "EMPLOYEE" | "ADMIN"); setErr(null); }}>
          <option value="EMPLOYEE">MC (พนักงาน)</option>
          <option value="ADMIN" disabled={!isMaster}>Admin{isMaster ? "" : " (เฉพาะแอดมินหลัก)"}</option>
        </select>
      </Field>
      <Field label={role === "EMPLOYEE" ? "ผูกกับ MC ในตาราง" : "ผูกกับ MC ในตาราง (ไม่บังคับ)"} required={role === "EMPLOYEE"} htmlFor="su-host"
        help={freeHosts.length ? "แสดงเฉพาะ MC ที่ยังไม่มีบัญชี" : "MC ทุกคนมีบัญชีแล้ว — เพิ่ม MC ในหน้านี้ก่อน หรืออนุมัติเป็น Admin"}>
        <select id="su-host" className="ox-control" value={host} onChange={(e) => { setHost(e.target.value); setErr(null); }}>
          <option value="">— {role === "EMPLOYEE" ? "เลือก MC" : "ไม่ผูก MC"} —</option>
          {freeHosts.map((m) => <option key={m.id} value={m.id}>{m.nickname && norm(m.nickname) !== norm(m.name) ? `${m.nickname} · ${m.name}` : m.name}</option>)}
        </select>
      </Field>
      {err && <div className="ox-error" role="alert">{err}</div>}
    </Modal>
  );
}

function RejectModal({ r, onClose, onDone }: { r: SignupRequest; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    setBusy(true); setErr(null);
    const x = await backend.signupDecide(r.id, false, { reason });
    setBusy(false);
    if (!x.ok) { setErr(errorText(x)); return; }
    toast("success", `ปฏิเสธคำขอ @${r.username} แล้ว`);
    onDone();
  }
  return (
    <Modal title="ปฏิเสธคำขอสร้างบัญชี" onClose={onClose}
      foot={<><Button onClick={onClose}>ยกเลิก</Button><Button variant="danger" disabled={busy} onClick={() => void go()}>{busy ? "กำลังบันทึก…" : "ปฏิเสธคำขอ"}</Button></>}>
      <p><strong>{r.display_name}</strong> <span className="ls-mono ox-xs">@{r.username}</span></p>
      <Field label="เหตุผล (ไม่บังคับ · ผู้ขอเห็นเมื่อพยายามเข้าสู่ระบบ)" htmlFor="su-reason">
        <textarea id="su-reason" className="ox-control" rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="เช่น ไม่ใช่สมาชิกทีม" />
      </Field>
      {err && <div className="ox-error" role="alert">{err}</div>}
    </Modal>
  );
}

const NOTICE_KEY = "live-schedule:signup-notice";
/** แจ้งแอดมินเมื่อเปิดแอปแล้วมีคำขอรออนุมัติ (ครั้งเดียวต่อแท็บ ต่อจำนวนที่ค้าง) */
export function SignupNotice() {
  const { isAdmin: isAdminMode, can } = useStore();
  const isAdmin = isAdminMode && can("users", "manage");   // แจ้งเฉพาะคนที่อนุมัติได้
  const onMembers = (usePathname() ?? "").replace(/\/$/, "").endsWith("/admin/members");   // หน้าที่มีรายการคำขออยู่แล้ว
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!isAdmin) return;
    let alive = true;
    void backend.signupList().then((r) => {
      if (!alive || !r.ok) return;
      const c = r.requests.filter((x) => x.status === "PENDING").length;
      let seen = "";
      try { seen = sessionStorage.getItem(NOTICE_KEY) ?? ""; } catch { /* ไม่มี sessionStorage */ }
      if (c > 0 && seen !== String(c)) setN(c);
    });
    return () => { alive = false; };
  }, [isAdmin]);
  useEffect(() => {   // เปิดหน้าจัดการพนักงานแล้ว = เห็นรายการแล้ว ไม่ต้องเตือนซ้ำ
    if (!onMembers || !n) return;
    try { sessionStorage.setItem(NOTICE_KEY, String(n)); } catch { /* ไม่มี sessionStorage */ }
    setN(0);
  }, [onMembers, n]);
  if (!n || onMembers) return null;
  const close = () => { try { sessionStorage.setItem(NOTICE_KEY, String(n)); } catch { /* ไม่มี sessionStorage */ } setN(0); };
  return (
    <div className="ls-signup-notice" role="status">
      <span className="ls-signup__icon" aria-hidden><User size={18} /></span>
      <span>มีคำขอสร้างบัญชีรออนุมัติ <b className="ox-num">{n}</b> รายการ</span>
      <Link href="/admin/members" className="ox-btn ox-btn--primary ox-btn--sm" onClick={close}>ไปอนุมัติ</Link>
      <button type="button" className="ox-btn ox-btn--ghost ox-btn--sm" onClick={close} aria-label="ปิดการแจ้งเตือน">ปิด</button>
    </div>
  );
}
