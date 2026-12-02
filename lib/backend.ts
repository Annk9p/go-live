// เชื่อมต่อ Supabase (เรียก REST ตรงด้วย fetch ไม่ต้องติดตั้งไลบรารี)
// ทุกอย่างต้องล็อกอิน: เข้าสู่ระบบด้วยชื่อผู้ใช้ + รหัสผ่าน → ได้ token → ส่ง token ทุกครั้งที่เรียกฟังก์ชัน gl_* (supabase/003-login.sql)
import { fromRow, type LiveReport, type ReportRow } from "./live-report";
import type { PublishedData } from "./published";
import { storage } from "./storage";

/** โปรเจกต์ Supabase "go-live" — คีย์ publishable เปิดเผยได้ (ไม่มีสิทธิ์อ่าน/เขียนตารางตรง)
 *  เปลี่ยนได้ด้วย env NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY · ตั้ง NEXT_PUBLIC_SUPABASE_URL=off เพื่อทดสอบแบบออฟไลน์ */
const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || "https://orkhbtcrlugczsnnsnci.supabase.co").replace(/^off$/, "");
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "sb_publishable_A-ZUGXXeY3bypHpkNfEtkw_B5ENGGsp";

export type BackendMode = "supabase" | "local-dev" | "off";
export const backendMode: BackendMode = SUPABASE_URL && SUPABASE_ANON_KEY ? "supabase" : process.env.NODE_ENV !== "production" ? "local-dev" : "off";

export type ApiError =
  | "BAD_LOGIN" | "LOCKED" | "AUTH" | "FORBIDDEN" | "BAD_OLD" | "WEAK" | "SAME"
  | "BAD_USERNAME" | "BAD_ROLE" | "SELF_LOCKOUT" | "HOST_TAKEN" | "NEED_PASSWORD"
  | "BAD_STATUS" | "NO_SALES" | "NO_NOTE" | "BAD_DATA" | "BAD_IMAGE" | "TOO_MANY" | "NETWORK" | "OFF";
export type FeedbackKind = "BUG" | "IDEA" | "CONTACT";
export type FeedbackStatus = "NEW" | "SEEN" | "DONE";
export type FeedbackItem = {
  id: number; username: string; display_name: string; host_id: string | null;
  kind: FeedbackKind; message: string; page: string; device: string; app_version: string; has_image: boolean;
  status: FeedbackStatus; reply: string; replied_by: string | null; replied_at: string | null; created_at: string;
};
export type FeedbackInput = { kind: FeedbackKind; message: string; page: string; device: string; app_version: string; image: string };
export type AvatarRow = { username: string; key: string; data: string };
export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: ApiError };

export const ERROR_TEXT: Record<ApiError, string> = {
  BAD_LOGIN: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง",
  LOCKED: "ใส่รหัสผิดหลายครั้ง บัญชีถูกล็อก 15 นาที",
  AUTH: "หมดเวลาการเข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่",
  FORBIDDEN: "คุณไม่มีสิทธิ์ทำรายการนี้",
  BAD_OLD: "รหัสผ่านเดิมไม่ถูกต้อง",
  WEAK: "รหัสผ่านต้องยาวอย่างน้อย 6 ตัวอักษร",
  SAME: "รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสเดิม",
  BAD_USERNAME: "ชื่อผู้ใช้ใช้ได้เฉพาะ a–z 0–9 . _ - ยาว 3–32 ตัว",
  BAD_ROLE: "สิทธิ์ไม่ถูกต้อง",
  SELF_LOCKOUT: "ปิดใช้งานหรือลดสิทธิ์บัญชีของตัวเองไม่ได้",
  HOST_TAKEN: "MC คนนี้มีบัญชีอยู่แล้ว",
  NEED_PASSWORD: "บัญชีใหม่ต้องตั้งรหัสผ่าน",
  BAD_STATUS: "สถานะไม่ถูกต้อง",
  BAD_DATA: "ข้อมูลจากชีตไม่ถูกต้อง ระบบยังใช้ข้อมูลเดิม",
  BAD_IMAGE: "ไฟล์รูปไม่ถูกต้องหรือใหญ่เกินไป ลองเลือกรูปอื่น",
  TOO_MANY: "ส่งข้อความถี่เกินไป ลองใหม่อีกครั้งในอีกสักครู่",
  NO_SALES: "กรุณากรอกยอดขาย",
  NO_NOTE: "กรุณาระบุเหตุผล",
  NETWORK: "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง",
  OFF: "ยังไม่ได้เชื่อมต่อฐานข้อมูล",
};
export const errorText = (r: { error: ApiError }) => ERROR_TEXT[r.error] ?? String(r.error);

export interface AuthUser { username: string; display_name: string; host_id: string | null; role: "ADMIN" | "EMPLOYEE"; active: boolean; must_change: boolean }
export interface Account extends AuthUser { locked: boolean; last_seen: string | null }

/* ---------- token ของการล็อกอิน (เก็บในเครื่อง) ---------- */
const TOKEN_KEY = "live-schedule:session";
let token: string | null = storage.get<string>(TOKEN_KEY);
let onAuthLost: (() => void) | null = null;
export const session = {
  get: () => token,
  set(t: string | null) { token = t; if (t) storage.set(TOKEN_KEY, t); else storage.remove(TOKEN_KEY); },
  /** เรียกเมื่อเซิร์ฟเวอร์ตอบว่า token หมดอายุ → AuthProvider พากลับหน้าล็อกอิน */
  onLost(f: (() => void) | null) { onAuthLost = f; },
};

/* ---------- Supabase ---------- */
// รองรับทั้งคีย์แบบเก่า (anon JWT "eyJ…") และแบบใหม่ (publishable "sb_publishable_…" ซึ่งไม่ใช่ JWT จึงส่งเฉพาะ apikey)
const headers = (): Record<string, string> => ({
  apikey: SUPABASE_ANON_KEY,
  ...(SUPABASE_ANON_KEY.startsWith("eyJ") ? { Authorization: `Bearer ${SUPABASE_ANON_KEY}` } : {}),
  "Content-Type": "application/json",
});

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<Result<T>> {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: "POST", headers: headers(), body: JSON.stringify(args), cache: "no-store" });
    if (!r.ok) return { ok: false, error: "NETWORK" };
    const j = (await r.json()) as Result<T>;
    if (!j.ok && j.error === "AUTH") { session.set(null); onAuthLost?.(); }
    return j;
  } catch {
    return { ok: false, error: "NETWORK" };
  }
}

/* ---------- โหมดทดสอบในเครื่อง (dev เท่านั้น · รหัสทุกบัญชี = 1234 · ชื่อผู้ใช้ admin = แอดมิน · ชื่ออื่น = MC "host_<ชื่อ>") ---------- */
const DEV_REPORTS = "live-schedule:dev-reports";
const DEV_USERS = "live-schedule:dev-users";
const DEV_HIDDEN = "live-schedule:dev-hidden-shops";
const DEV_PUBLISHED = "live-schedule:dev-published";
const DEV_AVATARS = "live-schedule:dev-avatars";
const DEV_FEEDBACK = "live-schedule:dev-feedback";
const DEV_STARTS = "live-schedule:dev-starts";
type DevFeedback = FeedbackItem & { image: string };
const devUsers = () => storage.get<Record<string, AuthUser>>(DEV_USERS) ?? {};
const devMe = (): AuthUser | null => { const u = token?.startsWith("dev:") ? token.slice(4) : null; return u ? devUsers()[u] ?? null : null; };
const devReports = () => storage.get<Record<string, ReportRow>>(DEV_REPORTS) ?? {};

export const backend = {
  async login(username: string, password: string): Promise<Result<{ user: AuthUser }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const u = username.trim().toLowerCase();
      if (password !== "1234" || !/^[a-z0-9._-]{3,32}$/.test(u)) return { ok: false, error: "BAD_LOGIN" };
      const all = devUsers();
      all[u] ??= { username: u, display_name: u, host_id: u === "admin" ? null : `host_${u}`, role: u === "admin" ? "ADMIN" : "EMPLOYEE", active: true, must_change: false };
      storage.set(DEV_USERS, all);
      const starts = storage.get<Record<string, string>>(DEV_STARTS) ?? {};
      starts[u] ??= new Date().toISOString();
      storage.set(DEV_STARTS, starts);
      session.set(`dev:${u}`);
      return { ok: true, user: all[u] };
    }
    const r = await rpc<{ token: string; user: AuthUser }>("gl_login", { p_username: username, p_password: password });
    if (r.ok) session.set((r as { token: string }).token);
    return r.ok ? { ok: true, user: (r as { user: AuthUser }).user } : r;
  },

  async me(): Promise<Result<{ user: AuthUser }>> {
    if (!token) return { ok: false, error: "AUTH" };
    if (backendMode === "local-dev") { const u = devMe(); return u ? { ok: true, user: u } : { ok: false, error: "AUTH" }; }
    return rpc("gl_me", { p_token: token });
  },

  async logout() {
    if (token && backendMode === "supabase") await rpc("gl_logout", { p_token: token });
    session.set(null);
  },

  async changePassword(oldPw: string, newPw: string): Promise<Result> {
    if (backendMode === "local-dev") return newPw.length < 6 ? { ok: false, error: "WEAK" } : { ok: true };
    return rpc("gl_change_password", { p_token: token, p_old: oldPw, p_new: newPw });
  },

  async listUsers(): Promise<Result<{ users: Account[] }>> {
    if (backendMode === "local-dev") return { ok: true, users: Object.values(devUsers()).map((u) => ({ ...u, locked: false, last_seen: null })) };
    return rpc("gl_list_users", { p_token: token });
  },

  async saveUser(u: { username: string; display_name: string; host_id: string | null; role: "ADMIN" | "EMPLOYEE"; active: boolean; password?: string | null }): Promise<Result<{ user: AuthUser }>> {
    if (backendMode === "local-dev") {
      const all = devUsers();
      all[u.username] = { ...(all[u.username] ?? { must_change: true }), username: u.username, display_name: u.display_name, host_id: u.host_id, role: u.role, active: u.active } as AuthUser;
      storage.set(DEV_USERS, all);
      return { ok: true, user: all[u.username] };
    }
    return rpc("gl_save_user", { p_token: token, p_username: u.username, p_display_name: u.display_name, p_host_id: u.host_id, p_role: u.role, p_active: u.active, p_password: u.password ?? null });
  },

  /** ตารางไลฟ์จากชีต (ต้องล็อกอิน) · พนักงานได้เฉพาะร้านที่ไม่ถูกซ่อน (+ รอบของตัวเอง) · ได้รายชื่อร้านที่ซ่อนด้วย */
  async getSchedule(): Promise<{ data: PublishedData | null; hiddenShops: string[] }> {
    const valid = (d: PublishedData | null) => (d && d.version === 1 && Array.isArray(d.schedules) ? d : null);
    if (backendMode === "local-dev") {
      let d: PublishedData | null = null;
      d = storage.get<PublishedData>(DEV_PUBLISHED);
      if (!d) { try { const r = await fetch(`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/data/schedule.json`, { cache: "no-store" }); d = r.ok ? ((await r.json()) as PublishedData) : null; } catch { d = null; } }
      const hidden = storage.get<string[]>(DEV_HIDDEN) ?? [];
      const me = devMe();
      if (!d || me?.role === "ADMIN" || !hidden.length) return { data: valid(d), hiddenShops: hidden };
      const schedules = d.schedules.filter((x) => !hidden.includes(x.shopId) || x.hostId === me?.host_id);
      return { data: valid({ ...d, schedules, shops: d.shops.filter((x) => !hidden.includes(x.id) || schedules.some((y) => y.shopId === x.id)) }), hiddenShops: hidden };
    }
    const r = await rpc<{ data: PublishedData | null; hidden_shops: string[] }>("gl_get_schedule", { p_token: token });
    if (!r.ok) return { data: null, hiddenShops: [] };
    const x = r as { data: PublishedData | null; hidden_shops?: string[] };
    return { data: valid(x.data), hiddenShops: x.hidden_shops ?? [] };
  },

  /** รูปโปรไฟล์ของทุกคน (เฉพาะที่เปลี่ยนหลัง since) · key = รหัส MC หรือ user:<ชื่อผู้ใช้> · data ว่าง = ลบรูปแล้ว */
  async listAvatars(since: string | null): Promise<Result<{ now: string; avatars: AvatarRow[] }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const all = storage.get<Record<string, { data: string; at: string }>>(DEV_AVATARS) ?? {};
      const users = devUsers();
      const avatars = Object.entries(all).filter(([, v]) => !since || v.at > since)
        .map(([username, v]) => ({ username, key: users[username]?.host_id ?? `user:${username}`, data: v.data }));
      return { ok: true, now: new Date().toISOString(), avatars };
    }
    return rpc("gl_avatars", { p_token: token, p_since: since });
  },

  /** เวลาที่ MC แต่ละคนเริ่มใช้แอปครั้งแรก — รอบที่จบก่อนหน้านั้นไม่ต้องบันทึกผล */
  async mcStarts(): Promise<Result<{ starts: { host_id: string; started_at: string }[] }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const users = devUsers();
      const starts = Object.entries(storage.get<Record<string, string>>(DEV_STARTS) ?? {})
        .flatMap(([u, at]) => (users[u]?.host_id ? [{ host_id: users[u].host_id!, started_at: at }] : []));
      return { ok: true, starts };
    }
    return rpc("gl_mc_starts", { p_token: token });
  },

  /** ตั้ง/ลบรูปโปรไฟล์ของตัวเอง (dataUrl ว่าง = ลบ) */
  async setAvatar(dataUrl: string): Promise<Result> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me) return { ok: false, error: "AUTH" };
      const all = storage.get<Record<string, { data: string; at: string }>>(DEV_AVATARS) ?? {};
      all[me.username] = { data: dataUrl, at: new Date().toISOString() };
      storage.set(DEV_AVATARS, all);
      return { ok: true };
    }
    return rpc("gl_set_avatar", { p_token: token, p_data: dataUrl });
  },

  /** แจ้งปัญหา / เสนอแนะ / ติดต่อผู้พัฒนา */
  async sendFeedback(f: FeedbackInput): Promise<Result<{ id: number }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me) return { ok: false, error: "AUTH" };
      const all = storage.get<DevFeedback[]>(DEV_FEEDBACK) ?? [];
      const id = (all[0]?.id ?? 0) + 1;
      all.unshift({ ...f, id, username: me.username, display_name: me.display_name, host_id: me.host_id, has_image: !!f.image, status: "NEW", reply: "", replied_by: null, replied_at: null, created_at: new Date().toISOString() });
      storage.set(DEV_FEEDBACK, all);
      return { ok: true, id };
    }
    return rpc("gl_feedback_send", { p_token: token, p_kind: f.kind, p_message: f.message, p_page: f.page, p_device: f.device, p_app_version: f.app_version, p_image: f.image });
  },

  /** ข้อความแจ้งปัญหา: แอดมินได้ทั้งหมด · คนอื่นได้ของตัวเอง */
  async listFeedback(): Promise<Result<{ items: FeedbackItem[] }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me) return { ok: false, error: "AUTH" };
      const all = storage.get<DevFeedback[]>(DEV_FEEDBACK) ?? [];
      return { ok: true, items: all.filter((x) => me.role === "ADMIN" || x.username === me.username).map(({ image: _i, ...x }) => x) };
    }
    return rpc("gl_feedback_list", { p_token: token });
  },

  async feedbackImage(id: number): Promise<Result<{ image: string }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") return { ok: true, image: (storage.get<DevFeedback[]>(DEV_FEEDBACK) ?? []).find((x) => x.id === id)?.image ?? "" };
    return rpc("gl_feedback_image", { p_token: token, p_id: id });
  },

  /** แอดมิน: เปลี่ยนสถานะ / ตอบกลับ (reply = null คือไม่แก้คำตอบ) */
  async updateFeedback(id: number, status: FeedbackStatus, reply: string | null): Promise<Result> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (me?.role !== "ADMIN") return { ok: false, error: "FORBIDDEN" };
      const all = (storage.get<DevFeedback[]>(DEV_FEEDBACK) ?? []).map((x) => x.id !== id ? x : { ...x, status, ...(reply === null ? {} : { reply, replied_by: me.username, replied_at: new Date().toISOString() }) });
      storage.set(DEV_FEEDBACK, all);
      return { ok: true };
    }
    return rpc("gl_feedback_update", { p_token: token, p_id: id, p_status: status, p_reply: reply });
  },

  /** แอดมิน: ส่งข้อมูลที่อ่านจากชีตเข้าระบบทันที (ซิงก์ทันที) */
  async adminPublish(data: PublishedData): Promise<Result<{ changed: boolean }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      if (devMe()?.role !== "ADMIN") return { ok: false, error: "FORBIDDEN" };
      const prev = storage.get<PublishedData>(DEV_PUBLISHED);
      storage.set(DEV_PUBLISHED, data);
      return { ok: true, changed: prev?.hash !== data.hash };
    }
    return rpc("gl_admin_publish", { p_token: token, p_data: data });
  },

  /** แอดมิน: ซ่อน/แสดงตารางของร้านให้พนักงาน */
  async setShopHidden(shopId: string, hidden: boolean): Promise<Result> {
    if (backendMode === "local-dev") {
      const cur = new Set(storage.get<string[]>(DEV_HIDDEN) ?? []);
      if (hidden) cur.add(shopId); else cur.delete(shopId);
      storage.set(DEV_HIDDEN, [...cur]);
      return { ok: true };
    }
    return rpc("gl_set_shop_hidden", { p_token: token, p_shop_id: shopId, p_hidden: hidden });
  },

  /** บันทึกผลรอบไลฟ์ · ยอดขายมาเฉพาะรอบที่ผู้ใช้มีสิทธิ์เห็น (ของตัวเอง / แอดมินเห็นทั้งหมด) */
  async listReports(fromDate: string): Promise<LiveReport[] | null> {
    if (backendMode === "off") return null;
    if (backendMode === "local-dev") {
      const me = devMe();
      return Object.values(devReports()).filter((r) => r.date >= fromDate).map((r) => fromRow(me?.role === "ADMIN" || r.live_host_id === me?.host_id ? r : { ...r, sales: null }));
    }
    const r = await rpc<{ rows: ReportRow[] }>("gl_reports", { p_token: token, p_from: fromDate });
    return r.ok ? (r as { rows: ReportRow[] }).rows.map(fromRow) : null;
  },

  async saveReport(payload: Record<string, unknown>): Promise<Result<{ report: LiveReport }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me) return { ok: false, error: "AUTH" };
      const all = devReports();
      const ex = all[payload.schedule_id as string];
      const owner = ex?.host_id ?? (payload.host_id as string);
      if (!(me.role === "ADMIN" || me.host_id === owner || (ex && me.host_id === ex.live_host_id))) return { ok: false, error: "FORBIDDEN" };
      const live = (payload.live_host_id as string) || ex?.live_host_id || owner;
      const row = { ...(payload as unknown as ReportRow), host_id: owner, host_name: ex?.host_name ?? (payload.host_name as string), live_host_id: live, live_host_name: (payload.live_host_name as string) || live, recorded_by: me.host_id ?? me.username, recorded_by_name: me.display_name, updated_at: new Date().toISOString() };
      storage.set(DEV_REPORTS, { ...all, [row.schedule_id]: row });
      return { ok: true, report: fromRow(row) };
    }
    const r = await rpc<{ report: ReportRow }>("gl_report_save", { p_token: token, p_report: payload });
    return r.ok ? { ok: true, report: fromRow((r as { report: ReportRow }).report) } : r;
  },

  async clearReport(scheduleId: string): Promise<Result> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const all = devReports();
      delete all[scheduleId];
      storage.set(DEV_REPORTS, all);
      return { ok: true };
    }
    return rpc("gl_report_clear", { p_token: token, p_schedule_id: scheduleId });
  },
};
