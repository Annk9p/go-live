"use client";
// ล็อกอินจริงรายคน: ต้องเข้าสู่ระบบก่อนเห็นข้อมูลใด ๆ · บังคับเปลี่ยนรหัสหลังเข้าครั้งแรก / หลังแอดมินรีเซ็ต
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { backend, backendMode, errorText, session, type AuthUser } from "@/lib/backend";
import { disablePush } from "@/lib/push";
import { storage } from "@/lib/storage";
import appIcon from "@/assets/go-live-icon.png";

interface AuthCtx { user: AuthUser; logout(): Promise<void>; refresh(): Promise<void> }
const Ctx = createContext<AuthCtx | null>(null);
export const useAuth = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth ต้องอยู่ใต้ AuthProvider");
  return c;
};

/** ข้อมูลในเครื่องที่ต้องล้างเมื่อออกจากระบบ (ตาราง/การตั้งค่าที่ดึงมาจากเซิร์ฟเวอร์) */
function clearLocalData() {
  storage.remove("live-schedule:db");
}

export function AuthProvider({ children }: { children: (user: AuthUser) => ReactNode }) {
  const [state, setState] = useState<{ status: "loading" } | { status: "out"; reason?: string } | { status: "in"; user: AuthUser }>({ status: "loading" });

  const refresh = useCallback(async () => {
    const r = await backend.me();
    if (r.ok) setState({ status: "in", user: r.user });
    else setState({ status: "out", reason: session.get() && r.error === "NETWORK" ? errorText(r) : undefined });
  }, []);

  useEffect(() => {
    session.onLost(() => { clearLocalData(); setState({ status: "out", reason: "หมดเวลาการเข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่" }); });
    void refresh();
    return () => session.onLost(null);
  }, [refresh]);

  const logout = useCallback(async () => {
    await disablePush().catch(() => undefined);   // เครื่องนี้เลิกรับแจ้งเตือนของบัญชีที่ออก
    await backend.logout();
    clearLocalData();
    setState({ status: "out" });
  }, []);

  if (state.status === "loading") return <div className="ls-auth"><div className="ls-auth__card"><div className="ox-skeleton" style={{ height: 220 }} /></div></div>;
  if (state.status === "out") return <LoginScreen notice={state.reason} onIn={(user) => setState({ status: "in", user })} />;
  if (state.user.must_change) return <ChangePasswordScreen user={state.user} onDone={() => setState({ status: "in", user: { ...state.user, must_change: false } })} onLogout={logout} />;
  return <Ctx.Provider value={{ user: state.user, logout, refresh }}>{children(state.user)}</Ctx.Provider>;
}

function Brand() {
  return (
    <div className="ls-auth__brand">
      <img src={appIcon.src} alt="" width={56} height={56} />
      <div><strong>GO <span>LIVE</span></strong><small>TEAM WORKSPACE</small></div>
    </div>
  );
}

function LoginScreen({ notice, onIn }: { notice?: string; onIn: (u: AuthUser) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (!username.trim() || !password) { setErr("กรอกชื่อผู้ใช้และรหัสผ่าน"); return; }
    setBusy(true); setErr(null);
    const r = await backend.login(username, password);
    setBusy(false);
    if (!r.ok) { setErr(errorText(r)); setPassword(""); return; }
    clearLocalData();
    onIn(r.user);
  }
  return (
    <main className="ls-auth">
      <form className="ls-auth__card" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
        <Brand />
        <h1 className="ls-auth__h">เข้าสู่ระบบ</h1>
        <p className="ls-auth__sub">ใช้ชื่อผู้ใช้และรหัสผ่านที่ได้รับจากผู้ดูแลระบบ</p>
        {notice && <div className="ox-alert ox-alert--warning">{notice}</div>}
        <label className="ls-auth__field">
          <span>ชื่อผู้ใช้</span>
          <input className="ox-control" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={username} onChange={(e) => { setUsername(e.target.value); setErr(null); }} autoFocus />
        </label>
        <label className="ls-auth__field">
          <span>รหัสผ่าน</span>
          <span className="ls-auth__pw">
            <input className="ox-control" type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => { setPassword(e.target.value); setErr(null); }} aria-invalid={!!err} />
            <button type="button" onClick={() => setShow((x) => !x)} aria-label={show ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}>{show ? "ซ่อน" : "แสดง"}</button>
          </span>
        </label>
        {err && <div className="ox-error" role="alert">{err}</div>}
        <button type="submit" className="ox-btn ox-btn--primary ls-auth__submit" disabled={busy}>{busy ? "กำลังเข้าสู่ระบบ…" : "เข้าสู่ระบบ"}</button>
        <p className="ls-auth__foot">ลืมรหัสผ่าน? ติดต่อผู้ดูแลระบบเพื่อรีเซ็ต{backendMode === "local-dev" ? " · โหมดทดสอบ: รหัส 1234 · ชื่อ admin = แอดมิน" : ""}</p>
      </form>
    </main>
  );
}

/** ฟอร์มเปลี่ยนรหัสผ่าน (ใช้ทั้งหน้าบังคับเปลี่ยน และเมนูโปรไฟล์) */
export function ChangePasswordForm({ onDone, onCancel, submitLabel = "บันทึกรหัสผ่านใหม่" }: { onDone: () => void; onCancel?: () => void; submitLabel?: string }) {
  const [oldPw, setOldPw] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (pw.length < 6) { setErr("รหัสผ่านใหม่ต้องยาวอย่างน้อย 6 ตัวอักษร"); return; }
    if (pw !== pw2) { setErr("ยืนยันรหัสผ่านไม่ตรงกัน"); return; }
    setBusy(true); setErr(null);
    const r = await backend.changePassword(oldPw, pw);
    setBusy(false);
    if (!r.ok) { setErr(errorText(r)); return; }
    onDone();
  }
  return (
    <form className="ls-auth__form" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
      <label className="ls-auth__field"><span>รหัสผ่านปัจจุบัน</span><input className="ox-control" type="password" autoComplete="current-password" value={oldPw} onChange={(e) => setOldPw(e.target.value)} autoFocus /></label>
      <label className="ls-auth__field"><span>รหัสผ่านใหม่ (อย่างน้อย 6 ตัว)</span><input className="ox-control" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
      <label className="ls-auth__field"><span>ยืนยันรหัสผ่านใหม่</span><input className="ox-control" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
      {err && <div className="ox-error" role="alert">{err}</div>}
      <div className="ls-auth__actions">
        {onCancel && <button type="button" className="ox-btn ox-btn--secondary" onClick={onCancel}>ยกเลิก</button>}
        <button type="submit" className="ox-btn ox-btn--primary ls-auth__submit" disabled={busy}>{busy ? "กำลังบันทึก…" : submitLabel}</button>
      </div>
    </form>
  );
}

function ChangePasswordScreen({ user, onDone, onLogout }: { user: AuthUser; onDone: () => void; onLogout: () => void }) {
  return (
    <main className="ls-auth">
      <div className="ls-auth__card">
        <Brand />
        <h1 className="ls-auth__h">ตั้งรหัสผ่านใหม่</h1>
        <p className="ls-auth__sub">สวัสดี {user.display_name} — เข้าใช้ครั้งแรก (หรือรหัสถูกรีเซ็ต) กรุณาตั้งรหัสผ่านของคุณเองก่อนใช้งาน</p>
        <ChangePasswordForm onDone={onDone} submitLabel="ตั้งรหัสผ่านและเข้าใช้งาน" />
        <button type="button" className="ls-auth__link" onClick={onLogout}>ออกจากระบบ</button>
      </div>
    </main>
  );
}
