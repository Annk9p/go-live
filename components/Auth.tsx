"use client";
// ล็อกอินจริงรายคน: ต้องเข้าสู่ระบบก่อนเห็นข้อมูลใด ๆ · บังคับเปลี่ยนรหัสหลังเข้าครั้งแรก / หลังแอดมินรีเซ็ต
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { backend, backendMode, errorText, session, type AuthUser } from "@/lib/backend";
import { disablePush } from "@/lib/push";
import { storage } from "@/lib/storage";
import appIcon from "@/assets/go-live-icon.png";
import { BarChart, Calendar, CheckCircle, Edit, InfoCircle, Shield, User } from "./icons";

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

/** LINE ของแอดมินทีม — ติดต่อขอบัญชี / ลืมรหัสผ่าน (หน้านี้ทุกคนเห็น จึงใช้ลิงก์ LINE แทนเบอร์โทร) */
const ADMIN_LINE = "https://lin.ee/woONUfx";
function LineLink({ children, small }: { children: ReactNode; small?: boolean }) {
  return (
    <a className={`ls-land__line${small ? " is-small" : ""}`} href={ADMIN_LINE} target="_blank" rel="noopener noreferrer">
      <svg viewBox="0 0 24 24" width={small ? 14 : 16} height={small ? 14 : 16} aria-hidden fill="currentColor"><path d="M12 3C6.5 3 2 6.6 2 11c0 3.9 3.5 7.2 8.3 7.9.3.1.8.2.9.5.1.3.1.7 0 1l-.1.9c0 .3-.2 1 .9.5s5.9-3.5 8.1-6C21.3 14.3 22 12.7 22 11c0-4.4-4.5-8-10-8zM8.3 13.4H6.4c-.3 0-.5-.2-.5-.5V9.1c0-.3.2-.5.5-.5s.5.2.5.5v3.3h1.4c.3 0 .5.2.5.5s-.2.5-.5.5zm2-.5c0 .3-.2.5-.5.5s-.5-.2-.5-.5V9.1c0-.3.2-.5.5-.5s.5.2.5.5v3.8zm4.6 0c0 .2-.1.4-.3.5h-.2c-.2 0-.3-.1-.4-.2l-1.9-2.6v2.3c0 .3-.2.5-.5.5s-.5-.2-.5-.5V9.1c0-.2.1-.4.3-.5h.2c.2 0 .3.1.4.2l1.9 2.6V9.1c0-.3.2-.5.5-.5s.5.2.5.5v3.8zm3.1-2.4c.3 0 .5.2.5.5s-.2.5-.5.5h-1.4v.9H18c.3 0 .5.2.5.5s-.2.5-.5.5h-1.9c-.3 0-.5-.2-.5-.5V9.1c0-.3.2-.5.5-.5H18c.3 0 .5.2.5.5s-.2.5-.5.5h-1.4v.9H18z" /></svg>
      {children}
    </a>
  );
}

function LoginScreen({ notice, onIn }: { notice?: string; onIn: (u: AuthUser) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"login" | "signup" | "sent">("login");
  async function submit() {
    if (!username.trim() || !password) { setErr("กรอกชื่อผู้ใช้และรหัสผ่าน"); return; }
    setBusy(true); setErr(null); setInfo(null);
    const r = await backend.login(username, password);
    if (!r.ok) {
      // เข้าไม่ได้: ถ้าเป็นคนที่ส่งคำขอไว้ (รหัสตรงกับที่ตั้งตอนขอ) บอกสถานะคำขอแทน
      const st = r.error === "BAD_LOGIN" ? await backend.signupStatus(username, password) : null;
      setBusy(false);
      if (st?.ok && st.status === "PENDING") { setInfo("คำขอสร้างบัญชีของคุณรอแอดมินอนุมัติอยู่ อนุมัติแล้วเข้าด้วยชื่อผู้ใช้และรหัสผ่านนี้ได้เลย"); return; }
      if (st?.ok && st.status === "REJECTED") { setErr(`คำขอสร้างบัญชีไม่ได้รับอนุมัติ${st.reason ? ` · ${st.reason}` : ""} · ติดต่อแอดมินทาง LINE ด้านล่าง`); setPassword(""); return; }
      setErr(errorText(r)); setPassword(""); return;
    }
    setBusy(false);
    clearLocalData();
    onIn(r.user);
  }
  return (
    <main className="ls-land">
      {/* ฝั่งแบรนด์: บอกว่าแอปนี้ใช้ทำอะไร (Desktop = แผงซ้าย · มือถือ = แถบหัว) */}
      <section className="ls-land__hero" aria-label="GO LIVE Team Workspace">
        <div className="ls-land__brand">
          <img src={appIcon.src} alt="" width={52} height={52} />
          <div><strong>GO LIVE</strong><small>TEAM WORKSPACE</small></div>
        </div>
        <div className="ls-land__pitch">
          <span className="ls-land__onair"><i aria-hidden />ON AIR</span>
          <h2>ทีมไลฟ์ของเรา<br />จัดการครบในที่เดียว</h2>
          <p>ตารางไลฟ์ Shopee และ TikTok ของทีม ยืนยันพร้อมไลฟ์ บันทึกผล และดูผลงานของตัวเองได้ทุกที่</p>
        </div>
        <ul className="ls-land__features">
          <li><span><Calendar size={20} /></span><div><strong>ตารางไลฟ์ของฉัน</strong><small>เห็นรอบของตัวเองและของทีมแบบเรียลไทม์</small></div></li>
          <li><span><CheckCircle size={20} /></span><div><strong>ยืนยันพร้อมไลฟ์</strong><small>ยืนยัน ยกเลิก หรือหาคนไลฟ์แทนได้ในแอป</small></div></li>
          <li><span><Edit size={20} /></span><div><strong>บันทึกผลการไลฟ์</strong><small>บันทึกเวลาไลฟ์จริงหลังจบรอบ</small></div></li>
          <li><span><BarChart size={20} /></span><div><strong>ผลงานของฉัน</strong><small>สรุปรอบไลฟ์และสถิติรายเดือน</small></div></li>
        </ul>
      </section>

      <section className="ls-land__panel">
        {mode === "login" && (
        <form className="ls-land__card" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
            <div className="ls-land__cardbrand"><img src={appIcon.src} alt="" width={44} height={44} /><span>GO <b>LIVE</b></span></div>
            <h1 className="ls-land__h">เข้าสู่ระบบ</h1>
            <p className="ls-land__sub">สำหรับพนักงานและ MC ของทีม · ใช้ชื่อผู้ใช้และรหัสผ่านของคุณ</p>
            {notice && <div className="ox-alert ox-alert--warning">{notice}</div>}
            {info && <div className="ox-alert ox-alert--info" role="status">{info}</div>}
            <label className="ls-auth__field">
              <span>ชื่อผู้ใช้</span>
              <span className="ls-land__input"><User size={18} aria-hidden />
                <input className="ox-control" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="เช่น ann" value={username} onChange={(e) => { setUsername(e.target.value); setErr(null); }} autoFocus />
              </span>
            </label>
            <label className="ls-auth__field">
              <span>รหัสผ่าน</span>
              <span className="ls-land__input ls-auth__pw"><Shield size={18} aria-hidden />
                <input className="ox-control" type={show ? "text" : "password"} autoComplete="current-password" placeholder="รหัสผ่าน" value={password} onChange={(e) => { setPassword(e.target.value); setErr(null); }} aria-invalid={!!err} />
                <button type="button" onClick={() => setShow((x) => !x)} aria-label={show ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}>{show ? "ซ่อน" : "แสดง"}</button>
              </span>
            </label>
            {err && <div className="ox-error" role="alert">{err}</div>}
            <button type="submit" className="ox-btn ox-btn--primary ls-auth__submit" disabled={busy}>{busy ? "กำลังเข้าสู่ระบบ…" : "เข้าสู่ระบบ"}</button>
            {/* สมัครเองได้ แต่ต้องรอแอดมินอนุมัติก่อนเข้าใช้ (supabase/031) */}
            <div className="ls-land__help">
              <InfoCircle size={18} aria-hidden />
              <div>
                <strong>ยังไม่มีบัญชีผู้ใช้?</strong>
                <p>ส่งคำขอสร้างบัญชี แล้วรอแอดมินอนุมัติ อนุมัติแล้วเข้าใช้ด้วยชื่อผู้ใช้และรหัสผ่านที่ตั้งไว้ได้ทันที</p>
                <div className="ls-land__helpact">
                  <button type="button" className="ls-land__signup" onClick={() => { setMode("signup"); setErr(null); setInfo(null); }}>ขอสร้างบัญชี</button>
                  <LineLink>ติดต่อแอดมินทาง LINE</LineLink>
                </div>
              </div>
            </div>
            <p className="ls-auth__foot">ลืมรหัสผ่าน? <LineLink small>แจ้งแอดมินทาง LINE</LineLink> เพื่อรีเซ็ต{backendMode === "local-dev" ? " · โหมดทดสอบ: รหัส 1234 · ชื่อ admin = แอดมิน" : ""}</p>
          </form>
        )}
        {mode === "signup" && <SignupForm onBack={() => setMode("login")} onSent={(u) => { setUsername(u); setPassword(""); setMode("sent"); }} />}
        {mode === "sent" && (
          <div className="ls-land__card ls-land__sent" role="status">
            <span className="ls-land__senticon" aria-hidden><CheckCircle size={30} /></span>
            <h1 className="ls-land__h">ส่งคำขอแล้ว</h1>
            <p className="ls-land__sub">รอแอดมินอนุมัติบัญชี <b>{username}</b> อนุมัติแล้วเข้าสู่ระบบด้วยชื่อผู้ใช้และรหัสผ่านที่ตั้งไว้ได้เลย ระหว่างรอ ลองเข้าสู่ระบบเพื่อดูสถานะคำขอได้</p>
            <LineLink>แจ้งแอดมินทาง LINE ให้อนุมัติเร็วขึ้น</LineLink>
            <button type="button" className="ox-btn ox-btn--primary ls-auth__submit" onClick={() => setMode("login")}>กลับไปหน้าเข้าสู่ระบบ</button>
          </div>
        )}
        <p className="ls-land__copy">GO LIVE · Team Workspace</p>
      </section>
    </main>
  );
}

/** ขอสร้างบัญชี — ยังเข้าใช้ไม่ได้จนกว่าแอดมินจะอนุมัติ (แอดมินเลือก MC ที่ผูกและสิทธิ์เอง) */
function SignupForm({ onBack, onSent }: { onBack: () => void; onSent: (username: string) => void }) {
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const uname = username.trim().toLowerCase();
  async function submit() {
    if (!/^[a-z0-9._-]{3,32}$/.test(uname)) { setErr("ชื่อผู้ใช้ใช้ได้เฉพาะ a–z 0–9 . _ - ยาว 3–32 ตัว"); return; }
    if (!name.trim()) { setErr("กรอกชื่อของคุณ"); return; }
    if (pw.length < 6) { setErr("รหัสผ่านต้องยาวอย่างน้อย 6 ตัวอักษร"); return; }
    if (pw !== pw2) { setErr("ยืนยันรหัสผ่านไม่ตรงกัน"); return; }
    setBusy(true); setErr(null);
    const r = await backend.signupRequest({ username: uname, display_name: name, password: pw, note });
    setBusy(false);
    if (!r.ok) {
      setErr(r.error === "TOO_MANY" ? "มีคำขอเข้ามามากเกินไป ลองใหม่อีกครั้งในอีกสักครู่" : r.error === "NOT_READY" ? "ระบบขอสร้างบัญชียังไม่เปิดใช้ ติดต่อแอดมินของทีม" : errorText(r));
      return;
    }
    onSent(uname);
  }
  return (
    <form className="ls-land__card" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
      <div className="ls-land__cardbrand"><img src={appIcon.src} alt="" width={44} height={44} /><span>GO <b>LIVE</b></span></div>
      <h1 className="ls-land__h">ขอสร้างบัญชี</h1>
      <p className="ls-land__sub">กรอกข้อมูลแล้วรอแอดมินอนุมัติ แอดมินจะผูกบัญชีกับชื่อ MC ในตารางให้</p>
      <label className="ls-auth__field"><span>ชื่อผู้ใช้ (ใช้ตอนเข้าสู่ระบบ)</span>
        <span className="ls-land__input"><User size={18} aria-hidden />
          <input className="ox-control" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="a–z 0–9 . _ - เช่น ann" maxLength={32} value={username} onChange={(e) => { setUsername(e.target.value); setErr(null); }} autoFocus />
        </span>
      </label>
      <label className="ls-auth__field"><span>ชื่อ-นามสกุล / ชื่อเล่น</span>
        <span className="ls-land__input"><Edit size={18} aria-hidden />
          <input className="ox-control" autoComplete="name" placeholder="เช่น แอน (อัญชลี)" maxLength={60} value={name} onChange={(e) => { setName(e.target.value); setErr(null); }} />
        </span>
      </label>
      <label className="ls-auth__field"><span>ตั้งรหัสผ่าน (อย่างน้อย 6 ตัว)</span>
        <span className="ls-land__input"><Shield size={18} aria-hidden />
          <input className="ox-control" type="password" autoComplete="new-password" value={pw} onChange={(e) => { setPw(e.target.value); setErr(null); }} />
        </span>
      </label>
      <label className="ls-auth__field"><span>ยืนยันรหัสผ่าน</span>
        <span className="ls-land__input"><Shield size={18} aria-hidden />
          <input className="ox-control" type="password" autoComplete="new-password" value={pw2} onChange={(e) => { setPw2(e.target.value); setErr(null); }} />
        </span>
      </label>
      <label className="ls-auth__field"><span>ข้อความถึงแอดมิน (ไม่บังคับ)</span>
        <textarea className="ox-control ls-land__note" rows={2} maxLength={200} placeholder="เช่น ชื่อที่ใช้ในตารางไลฟ์ ทีม หรือ LINE ID" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {err && <div className="ox-error" role="alert">{err}</div>}
      <button type="submit" className="ox-btn ox-btn--primary ls-auth__submit" disabled={busy}>{busy ? "กำลังส่งคำขอ…" : "ส่งคำขอสร้างบัญชี"}</button>
      <button type="button" className="ls-auth__link" onClick={onBack}>มีบัญชีแล้ว? เข้าสู่ระบบ</button>
    </form>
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
