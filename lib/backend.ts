// เชื่อมต่อ Supabase (เรียก REST ตรงด้วย fetch ไม่ต้องติดตั้งไลบรารี)
// ทุกอย่างต้องล็อกอิน: เข้าสู่ระบบด้วยชื่อผู้ใช้ + รหัสผ่าน → ได้ token → ส่ง token ทุกครั้งที่เรียกฟังก์ชัน gl_* (supabase/003-login.sql)
import { countedMinutes, DEFAULT_RULES, fromRow, startAbs, type LiveReport, type ReportRow, type ReportRules } from "./live-report";
import { actionFromRow, cancelLeadOf, type SlotAction, type SlotActionRow } from "./slot-actions";
import { absInterval } from "./time";
import type { PlatformCode, Schedule } from "./types";
import type { PublishedData } from "./published";
import { storage } from "./storage";
import { bonusEligible, commissionFor, DEFAULT_SCHEDULE, GLOBAL_KEYS, toConfig, validSchedule, validValue, type CommissionConfig, type McType, type WorkDays, type WorkSchedule } from "./commission";
import { holidayDates, holidayFromRow, validHoliday, type Holiday, type HolidayRow } from "./holidays";
import { devAck, devArchive, devList, devRead, devSave, emptyDevStore, type Announcement, type AnnouncementInput, type DevAnnouncementStore } from "./announcements";
import { isAppScope, sourceKey, type PlanSource } from "./plan-source";
import { checkPublish, DEFAULT_APP_FROM, type PlanRow } from "./app-schedule";
import { noteFromRow, validNote, type NoteRow, type ScheduleNote } from "./schedule-notes";
import { dayIndex, nowBangkokMinutes, todayBangkok } from "./time";
import { canDo, cleanPerms, isMasterUser, type AdminLevel, type AdminModule, type AdminPerms } from "./permissions";

/** โปรเจกต์ Supabase "go-live" — คีย์ publishable เปิดเผยได้ (ไม่มีสิทธิ์อ่าน/เขียนตารางตรง)
 *  เปลี่ยนได้ด้วย env NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY · ตั้ง NEXT_PUBLIC_SUPABASE_URL=off เพื่อทดสอบแบบออฟไลน์ */
const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || "https://orkhbtcrlugczsnnsnci.supabase.co").replace(/^off$/, "");
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "sb_publishable_A-ZUGXXeY3bypHpkNfEtkw_B5ENGGsp";

export type BackendMode = "supabase" | "local-dev" | "off";
export const backendMode: BackendMode = SUPABASE_URL && SUPABASE_ANON_KEY ? "supabase" : process.env.NODE_ENV !== "production" ? "local-dev" : "off";

export type ApiError =
  | "BAD_LOGIN" | "LOCKED" | "AUTH" | "FORBIDDEN" | "BAD_OLD" | "WEAK" | "SAME"
  | "BAD_USERNAME" | "BAD_ROLE" | "SELF_LOCKOUT" | "HOST_TAKEN" | "NEED_PASSWORD"
  | "BAD_STATUS" | "TOO_LATE" | "TAKEN" | "CLASH" | "NO_SALES" | "NO_NOTE" | "BAD_DATA" | "BAD_IMAGE" | "TOO_MANY" | "NETWORK" | "OFF" | "NOT_FOUND" | "NOT_READY"
  | "NOT_APP_MONTH" | "LOCKED_ROUNDS" | "PAST_ROUNDS" | "HOST_CLASH"
  | "USERNAME_TAKEN" | "PENDING_EXISTS" | "BAD_NAME" | "NO_DEVICE"
  | "SELF_DELETE" | "STILL_ACTIVE" | "HAS_HISTORY";
/** การเตือน MC ให้บันทึกผลไลฟ์ (supabase/033) — ประวัติแก้/ลบไม่ได้ */
export interface ReportNudge { id: number; scheduleId: string; slotDate: string; hostId: string; hostName: string; sentBy: string; sentByName: string; createdAt: string }
type NudgeRow = { id: number; schedule_id: string; slot_date: string; host_id: string; host_name: string; sent_by: string; sent_by_name: string; created_at: string };
const nudgeFromRow = (r: NudgeRow): ReportNudge => ({ id: r.id, scheduleId: r.schedule_id, slotDate: r.slot_date, hostId: r.host_id, hostName: r.host_name, sentBy: r.sent_by, sentByName: r.sent_by_name, createdAt: r.created_at });
/** คำขอสร้างบัญชี (supabase/031) — แอดมินอนุมัติแล้วจึงเป็นบัญชีจริง */
export type SignupStatus = "PENDING" | "APPROVED" | "REJECTED";
export type SignupRequest = {
  id: number; username: string; display_name: string; note: string; status: SignupStatus;
  host_id: string | null; role: "ADMIN" | "EMPLOYEE" | null; reason: string; decided_by: string | null; decided_at: string | null;
  created_at: string; username_taken: boolean;
};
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
  TOO_LATE: "เลยเวลาที่ทำรายการนี้ได้แล้ว (ยืนยันได้จนจบรอบ · ยกเลิก/แจ้งคนแทนต้องทำก่อนรอบเริ่ม)",
  TAKEN: "มีคนจองรอบนี้ไปแล้ว",
  CLASH: "เวลาชนกับรอบไลฟ์ของคุณ จองไม่ได้",
  BAD_DATA: "ข้อมูลจากชีตไม่ถูกต้อง ระบบยังใช้ข้อมูลเดิม",
  BAD_IMAGE: "ไฟล์รูปไม่ถูกต้องหรือใหญ่เกินไป ลองเลือกรูปอื่น",
  TOO_MANY: "ส่งข้อความถี่เกินไป ลองใหม่อีกครั้งในอีกสักครู่",
  NO_DEVICE: "MC คนนี้ยังไม่ได้เปิดรับแจ้งเตือนในเครื่องใดเลย — แจ้งทางอื่นแทน",
  NO_SALES: "กรุณากรอกยอดขาย",
  NO_NOTE: "กรุณาระบุเหตุผล",
  NETWORK: "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง",
  OFF: "ยังไม่ได้เชื่อมต่อฐานข้อมูล",
  NOT_FOUND: "ไม่พบรายการนี้ อาจถูกลบไปแล้ว",
  NOT_READY: "ฐานข้อมูลยังไม่ได้ติดตั้งฟีเจอร์นี้",
  NOT_APP_MONTH: "เดือนนี้ใช้ตารางจากชีต — เปลี่ยนเป็น “ทำในแอป” ที่หน้านำเข้าข้อมูลก่อน",
  LOCKED_ROUNDS: "มีรอบที่ยกเลิก/ส่งต่อ/จอง หรือบันทึกผลแล้ว ถูกลบหรือเปลี่ยน — คืนสถานะรอบนั้นก่อน",
  PAST_ROUNDS: "แก้รอบที่เริ่มไปแล้วไม่ได้",
  HOST_CLASH: "มี MC ที่เวลาไลฟ์ชนกัน",
  USERNAME_TAKEN: "ชื่อผู้ใช้นี้มีคนใช้แล้ว ลองชื่ออื่น",
  PENDING_EXISTS: "ชื่อผู้ใช้นี้มีคำขอรออนุมัติอยู่แล้ว",
  BAD_NAME: "กรอกชื่อ (ไม่เกิน 60 ตัว) และหมายเหตุไม่เกิน 200 ตัว",
  SELF_DELETE: "ลบบัญชีของตัวเองไม่ได้",
  STILL_ACTIVE: "ปิดใช้งานบัญชีนี้ก่อน จึงจะลบได้",
  HAS_HISTORY: "บัญชีนี้เคยสร้างประกาศหรือแจ้งเรื่องถึงแอดมิน ลบไม่ได้ — ปิดใช้งานไว้แทน",
};
export const errorText = (r: { error: ApiError }) => ERROR_TEXT[r.error] ?? String(r.error);

export interface AuthUser { username: string; display_name: string; host_id: string | null; role: "ADMIN" | "EMPLOYEE"; active: boolean; must_change: boolean;
  /** แพลตฟอร์มที่ไลฟ์ (supabase/023) · null/ไม่มี = ทั้ง 2 แพลตฟอร์ม */
  platforms?: PlatformCode[] | null;
  /** supabase/034: แอดมินหลัก (MASTER) / แอดมินรอง (SUB) · null = พนักงาน · ไม่มี = ยังไม่ได้รัน 034 (แอดมินทุกคนได้ทุกหมวด) */
  admin_level?: AdminLevel | null;
  /** สิทธิ์รายหมวดของแอดมินรอง · ไม่ได้ระบุหมวด = จัดการได้ */
  admin_perms?: AdminPerms | null }
/** ประวัติการแก้ไข (supabase/034 gl_audit_list) · รวมประวัติเดิมของผลไลฟ์/สถานะรอบ/จัดตาราง/อนุมัติบัญชี/เตือน MC */
export interface AuditEntry { id: string; at: string; actor: string; actor_name: string; module: AdminModule; action: string; target: string; detail: Record<string, unknown> }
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
    if (r.status === 404) return { ok: false, error: "NOT_READY" }; // ยังไม่ได้รัน SQL ของฟีเจอร์นี้ (ไม่มีฟังก์ชันในฐานข้อมูล)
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
const DEV_ANNOUNCEMENTS = "live-schedule:dev-announcements";
const DEV_SETTINGS = "live-schedule:dev-settings";
const DEV_COMMISSION = "live-schedule:dev-commission";
const DEV_SLOT_ACTIONS = "live-schedule:dev-slot-actions";
const DEV_SIGNUPS = "live-schedule:dev-signups";
const DEV_NUDGES = "live-schedule:dev-nudges";
/** โหมดทดสอบเท่านั้น: เก็บในเครื่อง (pw = รหัสทดสอบ ไม่ใช่ของจริง) */
type DevSignup = SignupRequest & { pw: string };
const devSignups = () => storage.get<DevSignup[]>(DEV_SIGNUPS) ?? [];
const DEV_HOLIDAYS = "live-schedule:dev-holidays";
const DEV_PLAN = "live-schedule:dev-plan-drafts";
const DEV_NOTES = "live-schedule:dev-schedule-notes";
/** ฉบับร่างตารางที่แอดมินทำในแอป (supabase/020) */
export interface PlanDraft { rows: PlanRow[]; shops: { id: string; platform: string; name: string }[]; members: { id: string; name: string; color: string }[]; updatedBy: string; updatedAt: string }
type DraftRow = { rows: PlanRow[]; shops: PlanDraft["shops"]; members: PlanDraft["members"]; updated_by: string; updated_at: string };
const devPlans = () => storage.get<Record<string, PlanDraft>>(DEV_PLAN) ?? {};
async function devPublishedData(): Promise<PublishedData | null> {
  const d = storage.get<PublishedData>(DEV_PUBLISHED);
  if (d) return d;
  try { const r = await fetch(`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/data/schedule.json`, { cache: "no-store" }); return r.ok ? ((await r.json()) as PublishedData) : null; } catch { return null; }
}
const devHolidays = () => storage.get<Holiday[]>(DEV_HOLIDAYS) ?? [];
/** แนบวันหยุดพิเศษของ MC แต่ละคนเข้ากับวัน-เวลาทำงาน (supabase/019) */
const withHolidays = (profiles: Record<string, McProfile>, list: Holiday[]): Record<string, McProfile> =>
  list.length ? Object.fromEntries(Object.entries(profiles).map(([h, p]) => [h, { ...p, schedule: { ...p.schedule, off: holidayDates(list, h) } }])) : profiles;
const devSlotActions = () => storage.get<Record<string, SlotActionRow>>(DEV_SLOT_ACTIONS) ?? {};
const DEV_SLOT_DISMISS = "live-schedule:dev-slot-dismiss";
const devDismissed = () => storage.get<Record<string, string[]>>(DEV_SLOT_DISMISS) ?? {};
type TypeRow = { host_id: string; mc_type: McType; work_days?: WorkDays; work_start?: number; work_end?: number };
/** ประเภท + วัน-เวลาทำงานของ MC หนึ่งคน */
export type McProfile = { type: McType; schedule: WorkSchedule };
const toProfile = (x: TypeRow | undefined): McProfile => {
  const s = { days: x?.work_days ?? DEFAULT_SCHEDULE.days, start: Number(x?.work_start ?? DEFAULT_SCHEDULE.start), end: Number(x?.work_end ?? DEFAULT_SCHEDULE.end) };
  return { type: x?.mc_type === "FREELANCE" ? "FREELANCE" : "INTERNAL", schedule: validSchedule(s) ? s : DEFAULT_SCHEDULE };
};
const numOrNull = (v: unknown) => (v == null || v === "" ? null : Number(v));
const devSettings = () => storage.get<Record<string, unknown>>(DEV_SETTINGS) ?? {};
const devPlanSource = () => ({ appFrom: String(devSettings()["schedule.app_from"] ?? DEFAULT_APP_FROM), sources: (devSettings()["schedule.sources"] ?? {}) as Record<string, PlanSource> });
const devTypes = () => storage.get<Record<string, TypeRow>>(DEV_COMMISSION) ?? {};
const devProfile = (hostId: string): McProfile => { const p = toProfile(devTypes()[hostId]); return { ...p, schedule: { ...p.schedule, off: holidayDates(devHolidays(), hostId) } }; };
const devConfig = () => toConfig(Object.fromEntries(Object.entries(devSettings()).filter(([k]) => k.startsWith("commission."))));
/** เหมือน trigger _gl_report_commission ใน supabase/016 */
function devWithCommission(row: ReportRow, old: ReportRow | undefined, force = false): ReportRow {
  if (!force && old && old.commission != null && String(row.sales) === String(old.sales) && row.live_host_id === old.live_host_id && row.date === old.date && row.start_time === old.start_time
      && row.end_time === old.end_time && row.platform === old.platform && row.status === old.status && (row.bonus_status ?? null) === (old.bonus_status ?? null)
      && row.shop_id === old.shop_id && (row.actual_start ?? null) === (old.actual_start ?? null) && (row.actual_end ?? null) === (old.actual_end ?? null)
      && (row.relive_min1 ?? null) === (old.relive_min1 ?? null) && (row.relive_min2 ?? null) === (old.relive_min2 ?? null)) {
    return { ...row, commission: old.commission, commission_rate: old.commission_rate, commission_in_hours: old.commission_in_hours, commission_bonus: old.commission_bonus, commission_mc_type: old.commission_mc_type };
  }
  const { type, schedule } = devProfile(row.live_host_id);
  const slot = { platform: row.platform, date: row.date, startTime: row.start_time, endTime: row.end_time };
  const c = ["DONE", "PARTIAL", "RELIVE"].includes(row.status) ? commissionFor(slot, numOrNull(row.sales), type, devConfig(), schedule, row.bonus_status === "APPROVED",
    { shopId: row.shop_id, minutes: countedMinutes(slot, { status: row.status, actualStart: row.actual_start, actualEnd: row.actual_end, reliveMin1: row.relive_min1, reliveMin2: row.relive_min2 }) }) : null;
  return { ...row, commission: c?.amount ?? null, commission_rate: c?.rate ?? null, commission_in_hours: c?.inHours ?? null, commission_bonus: c?.bonus ?? null, commission_mc_type: c ? type : null };
}
/** คีย์ใน gl_settings ↔ ค่าใน ReportRules พร้อมช่วงที่ยอมรับ (ตรงกับ supabase/013) */
export const RULE_KEYS = {
  minPer2h: { key: "report.min_per_2h", min: 30, max: 120 },
  graceStart: { key: "report.grace_start_min", min: 0, max: 30 },
  graceEnd: { key: "report.grace_end_min", min: 0, max: 30 },
} as const;
/** คีย์เดิมก่อน supabase/028 (ขึ้นก่อน/ลงช้า ใช้ค่าเดียวกัน) */
const LEGACY_GRACE = "report.grace_min";
const toRules = (raw: Record<string, unknown>): ReportRules => {
  const num = (k: string) => { const v = raw[k] == null ? NaN : Number(raw[k]); return Number.isFinite(v) ? v : null; };
  const legacy = num(LEGACY_GRACE);
  const n = (k: keyof ReportRules) => num(RULE_KEYS[k].key) ?? (k === "minPer2h" ? null : legacy) ?? DEFAULT_RULES[k];
  return { minPer2h: n("minPer2h"), graceStart: n("graceStart"), graceEnd: n("graceEnd") };
};
/** ฐานข้อมูลแยกค่า ขึ้นก่อน / ลงช้า แล้วหรือยัง (supabase/028) */
const hasSplitGrace = (raw: Record<string, unknown>) => raw[RULE_KEYS.graceStart.key] != null;
const devAnn = () => storage.get<DevAnnouncementStore>(DEV_ANNOUNCEMENTS) ?? emptyDevStore();
const devNames = () => Object.fromEntries(Object.values(devUsers()).map((u) => [u.username, u.display_name]));
type DevFeedback = FeedbackItem & { image: string };
const devUsers = () => storage.get<Record<string, AuthUser>>(DEV_USERS) ?? {};
const devMe = (): AuthUser | null => { const u = token?.startsWith("dev:") ? token.slice(4) : null; return u ? devUsers()[u] ?? null : null; };
const DEV_AUDIT = "live-schedule:dev-audit";
/** เหมือน _gl_audit (supabase/034): ประวัติเพิ่มได้อย่างเดียว */
function devAudit(module: AdminModule, action: string, target: string, detail: Record<string, unknown> = {}) {
  const me = devMe(); if (!me) return;
  const all = storage.get<AuditEntry[]>(DEV_AUDIT) ?? [];
  all.push({ id: `a${Date.now()}${all.length}`, at: new Date().toISOString(), actor: me.username, actor_name: me.display_name, module, action, target, detail });
  storage.set(DEV_AUDIT, all.slice(-500));
}
const devReports = () => storage.get<Record<string, ReportRow>>(DEV_REPORTS) ?? {};
/** เหมือน _gl_report_view ใน supabase/032: ยอด/ค่าคอมเห็นเฉพาะคนที่ไลฟ์รอบนั้น · แอดมินไม่เห็นยอดที่ MC กรอก (ยังเห็นอัตรา/ในเวลา) */
const devReportView = (r: ReportRow, me: AuthUser | null): ReportRow =>
  me?.host_id && r.live_host_id === me.host_id ? r
  : me?.role === "ADMIN" ? { ...r, sales: null, relive_sales1: null, relive_sales2: null, commission: null }
  : { ...r, sales: null, relive_sales1: null, relive_sales2: null, commission: null, commission_rate: null, commission_in_hours: null, commission_bonus: null, commission_mc_type: null };

export const backend = {
  async login(username: string, password: string): Promise<Result<{ user: AuthUser }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const u = username.trim().toLowerCase();
      if (password !== "1234" || !/^[a-z0-9._-]{3,32}$/.test(u)) return { ok: false, error: "BAD_LOGIN" };
      const all = devUsers();
      all[u] ??= { username: u, display_name: u, host_id: u === "admin" ? null : `host_${u}`, role: u === "admin" ? "ADMIN" : "EMPLOYEE", active: true, must_change: false, admin_level: u === "admin" ? "MASTER" : null, admin_perms: {} };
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

  /* ---------- ขอสร้างบัญชีเอง → รอแอดมินอนุมัติ (supabase/031) ---------- */
  async signupRequest(x: { username: string; display_name: string; password: string; note: string }): Promise<Result> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const u = x.username.trim().toLowerCase(), name = x.display_name.trim(), note = x.note.trim();
      if (!/^[a-z0-9._-]{3,32}$/.test(u)) return { ok: false, error: "BAD_USERNAME" };
      if (!name || name.length > 60 || note.length > 200) return { ok: false, error: "BAD_NAME" };
      if (x.password.length < 6) return { ok: false, error: "WEAK" };
      if (devUsers()[u]) return { ok: false, error: "USERNAME_TAKEN" };
      const all = devSignups();
      if (all.some((r) => r.username === u && r.status === "PENDING")) return { ok: false, error: "PENDING_EXISTS" };
      all.push({ id: Date.now(), username: u, display_name: name, note, status: "PENDING", host_id: null, role: null, reason: "", decided_by: null, decided_at: null, created_at: new Date().toISOString(), username_taken: false, pw: x.password });
      storage.set(DEV_SIGNUPS, all);
      return { ok: true };
    }
    return rpc("gl_signup_request", { p_username: x.username, p_display_name: x.display_name, p_password: x.password, p_note: x.note });
  },

  /** สถานะคำขอของตัวเอง (ใส่รหัสที่ตั้งตอนขอ) · NONE = ไม่มีคำขอ/รหัสไม่ตรง */
  async signupStatus(username: string, password: string): Promise<Result<{ status: SignupStatus | "NONE"; reason?: string }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const u = username.trim().toLowerCase();
      const r = devSignups().filter((x) => x.username === u && x.status !== "APPROVED").at(-1);
      return { ok: true, status: r && r.pw === password ? r.status : "NONE", reason: r?.reason };
    }
    return rpc("gl_signup_status", { p_username: username, p_password: password });
  },

  async signupList(): Promise<Result<{ requests: SignupRequest[] }>> {
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "users", "view")) return { ok: false, error: "FORBIDDEN" };
      const users = devUsers();
      return { ok: true, requests: devSignups().map(({ pw: _pw, ...r }) => ({ ...r, username_taken: !!users[r.username] }))
        .sort((a, b) => Number(b.status === "PENDING") - Number(a.status === "PENDING") || (b.decided_at ?? b.created_at).localeCompare(a.decided_at ?? a.created_at)) };
    }
    return rpc("gl_signup_list", { p_token: token });
  },

  async signupDecide(id: number, approve: boolean, o: { host_id?: string | null; role?: "ADMIN" | "EMPLOYEE"; reason?: string } = {}): Promise<Result<{ status: SignupStatus }>> {
    if (backendMode === "local-dev") {
      const all = devSignups(), r = all.find((x) => x.id === id);
      if (!canDo(devMe(), "users", "manage") || (approve && o.role === "ADMIN" && !isMasterUser(devMe()))) return { ok: false, error: "FORBIDDEN" };
      if (!r) return { ok: false, error: "NOT_FOUND" };
      if (r.status !== "PENDING") return { ok: false, error: "BAD_STATUS" };
      const users = devUsers(), at = new Date().toISOString(), me = devMe()?.username ?? "admin";
      if (approve) {
        if (users[r.username]) return { ok: false, error: "USERNAME_TAKEN" };
        if (o.host_id && Object.values(users).some((u) => u.host_id === o.host_id)) return { ok: false, error: "HOST_TAKEN" };
        users[r.username] = { username: r.username, display_name: r.display_name, host_id: o.host_id ?? null, role: o.role ?? "EMPLOYEE", active: true, must_change: false, admin_level: o.role === "ADMIN" ? "SUB" : null, admin_perms: {} } as AuthUser;
        storage.set(DEV_USERS, users);
        Object.assign(r, { status: "APPROVED", host_id: o.host_id ?? null, role: o.role ?? "EMPLOYEE", decided_by: me, decided_at: at });
      } else Object.assign(r, { status: "REJECTED", reason: (o.reason ?? "").trim().slice(0, 200), decided_by: me, decided_at: at });
      storage.set(DEV_SIGNUPS, all);
      return { ok: true, status: r.status };
    }
    return rpc("gl_signup_decide", { p_token: token, p_id: id, p_approve: approve, p_host_id: o.host_id ?? null, p_role: o.role ?? "EMPLOYEE", p_reason: o.reason ?? "" });
  },

  async listUsers(): Promise<Result<{ users: Account[] }>> {
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "users", "view")) return { ok: false, error: "FORBIDDEN" };
      return { ok: true, users: Object.values(devUsers()).map((u) => ({ ...u, locked: false, last_seen: null })) };
    }
    return rpc("gl_list_users", { p_token: token });
  },

  async saveUser(u: { username: string; display_name: string; host_id: string | null; role: "ADMIN" | "EMPLOYEE"; active: boolean; password?: string | null }): Promise<Result<{ user: AuthUser }>> {
    if (backendMode === "local-dev") {
      const all = devUsers(), me = devMe(), ex = all[u.username];
      // เหมือน gl_save_user (supabase/034): แก้บัญชีแอดมินคนอื่น / ตั้งหรือถอดแอดมิน ได้เฉพาะ Master
      if (!me || !canDo(me, "users", "manage")) return { ok: false, error: "FORBIDDEN" };
      if (ex?.role === "ADMIN" && ex.username !== me?.username && !isMasterUser(me)) return { ok: false, error: "FORBIDDEN" };
      if ((u.role === "ADMIN") !== (ex?.role === "ADMIN") && !isMasterUser(me)) return { ok: false, error: "FORBIDDEN" };
      if (u.username === me?.username && (u.role !== "ADMIN" || !u.active)) return { ok: false, error: "SELF_LOCKOUT" };
      all[u.username] = { ...(ex ?? { must_change: true }), username: u.username, display_name: u.display_name, host_id: u.host_id, role: u.role, active: u.active,
        admin_level: u.role === "ADMIN" ? (ex?.admin_level ?? "SUB") : null, admin_perms: u.role === "ADMIN" ? (ex?.admin_perms ?? {}) : {} } as AuthUser;
      storage.set(DEV_USERS, all);
      devAudit("users", "save_user", u.username, { new: !ex, display_name: u.display_name, host_id: u.host_id, role: u.role, active: u.active, password_reset: !!u.password });
      return { ok: true, user: all[u.username] };
    }
    return rpc("gl_save_user", { p_token: token, p_username: u.username, p_display_name: u.display_name, p_host_id: u.host_id, p_role: u.role, p_active: u.active, p_password: u.password ?? null });
  },

  /** ลบบัญชีที่ปิดใช้งานแล้ว (supabase/036) · บัญชีแอดมินลบได้เฉพาะ Master · NOT_READY = ยังไม่ได้รัน 036 */
  async deleteUser(username: string): Promise<Result> {
    if (backendMode === "local-dev") {
      const all = devUsers(), me = devMe(), ex = all[username];
      if (!me || !canDo(me, "users", "manage")) return { ok: false, error: "FORBIDDEN" };
      if (!ex) return { ok: false, error: "NOT_FOUND" };
      if (ex.username === me.username) return { ok: false, error: "SELF_DELETE" };
      if (ex.admin_level === "MASTER" || (ex.role === "ADMIN" && !isMasterUser(me))) return { ok: false, error: "FORBIDDEN" };
      if (ex.active) return { ok: false, error: "STILL_ACTIVE" };
      delete all[username];
      storage.set(DEV_USERS, all);
      devAudit("users", "delete_user", username, { display_name: ex.display_name, host_id: ex.host_id, role: ex.role, admin_level: ex.admin_level ?? null });
      return { ok: true };
    }
    return rpc("gl_delete_user", { p_token: token, p_username: username });
  },

  /** ตั้งแพลตฟอร์มที่ไลฟ์ (supabase/023) · username ว่าง = ของตัวเอง · แอดมินตั้งให้คนอื่นได้ · ทั้ง 2 = เก็บเป็น null */
  async setUserPlatforms(username: string | null, platforms: PlatformCode[]): Promise<Result<{ user: AuthUser }>> {
    const uniq = [...new Set(platforms)].filter((p) => p === "SHOPEE" || p === "TIKTOK").sort();
    if (!uniq.length) return { ok: false, error: "BAD_DATA" };
    if (backendMode === "local-dev") {
      const all = devUsers();
      const name = username ?? devMe()?.username;
      if (name !== devMe()?.username && !canDo(devMe(), "users", "manage")) return { ok: false, error: "FORBIDDEN" };
      if (!name || !all[name]) return { ok: false, error: "NOT_FOUND" };
      all[name] = { ...all[name], platforms: uniq.length === 2 ? null : uniq };
      storage.set(DEV_USERS, all);
      return { ok: true, user: all[name] };
    }
    return rpc("gl_user_platforms_set", { p_token: token, p_username: username, p_platforms: uniq });
  },

  /* ---------- สิทธิ์แอดมินรอง + ประวัติการแก้ไข (supabase/034) ---------- */
  /** Master ตั้งสิทธิ์รายหมวดให้แอดมินรอง · NOT_READY = ยังไม่ได้รัน 034 */
  async setAdminPerms(username: string, perms: AdminPerms): Promise<Result<{ user: AuthUser }>> {
    const clean = cleanPerms(perms);
    if (backendMode === "local-dev") {
      if (!isMasterUser(devMe())) return { ok: false, error: "FORBIDDEN" };
      const all = devUsers(), t = all[username];
      if (!t) return { ok: false, error: "NOT_FOUND" };
      if (t.role !== "ADMIN" || t.admin_level !== "SUB") return { ok: false, error: "BAD_ROLE" };
      devAudit("users", "permissions", username, { before: t.admin_perms ?? {}, after: clean });
      all[username] = { ...t, admin_perms: clean };
      storage.set(DEV_USERS, all);
      return { ok: true, user: all[username] };
    }
    return rpc("gl_admin_perms_set", { p_token: token, p_username: username, p_perms: clean });
  },

  /** ประวัติการแก้ไขของแอดมิน (วันที่แบบ YYYY-MM-DD ตามเวลาไทย) · NOT_READY = ยังไม่ได้รัน 034 */
  async auditList(o: { from: string; to: string; module?: AdminModule | ""; actor?: string; limit?: number }): Promise<Result<{ rows: AuditEntry[] }>> {
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "audit", "view")) return { ok: false, error: "FORBIDDEN" };
      const from = Date.parse(`${o.from}T00:00:00+07:00`), to = Date.parse(`${o.to}T00:00:00+07:00`) + 86400000;
      const rows = (storage.get<AuditEntry[]>(DEV_AUDIT) ?? [])
        .filter((x) => { const t = Date.parse(x.at); return t >= from && t < to && (!o.module || x.module === o.module) && (!o.actor || x.actor === o.actor); })
        .sort((a, b) => b.at.localeCompare(a.at)).slice(0, o.limit ?? 300);
      return { ok: true, rows };
    }
    return rpc("gl_audit_list", { p_token: token, p_from: o.from, p_to: o.to, p_module: o.module || null, p_actor: o.actor || null, p_limit: o.limit ?? 300 });
  },

  /* ---------- แจ้งเตือนเข้ามือถือ (supabase/025 + Edge Function gl-notify) ---------- */
  /** กุญแจสาธารณะ VAPID จากตัวส่ง · NOT_READY = ยังไม่ได้ Deploy ฟังก์ชัน/ตั้งกุญแจ */
  async pushKey(): Promise<Result<{ key: string }>> {
    if (backendMode !== "supabase") return { ok: false, error: "NOT_READY" };
    try {
      const r = await fetch(`${SUPABASE_URL}/functions/v1/gl-notify/key`, { headers: { apikey: SUPABASE_ANON_KEY }, cache: "no-store" });
      if (!r.ok) return { ok: false, error: "NOT_READY" };
      const j = (await r.json()) as { key?: string };
      return j.key ? { ok: true, key: j.key } : { ok: false, error: "NOT_READY" };
    } catch {
      return { ok: false, error: "NETWORK" };
    }
  },
  async pushSubscribe(sub: { endpoint: string; p256dh: string; auth: string }): Promise<Result> {
    if (backendMode !== "supabase") return { ok: false, error: "NOT_READY" };
    return rpc("gl_push_subscribe", { p_token: token, p_endpoint: sub.endpoint, p_p256dh: sub.p256dh, p_auth: sub.auth, p_ua: navigator.userAgent.slice(0, 300) });
  },
  /** ส่งแจ้งเตือนทดสอบผ่านระบบจริงถึงเครื่องของตัวเอง (supabase/027) · ถึงภายใน 1 นาที */
  async pushTest(): Promise<Result<{ devices: number }>> {
    if (backendMode !== "supabase") return { ok: false, error: "NOT_READY" };
    return rpc("gl_push_test", { p_token: token });
  },
  /** แอดมิน: เตือน MC ของรอบที่เริ่มแล้วแต่ยังไม่มีบันทึกผล (ส่งแจ้งเตือนเข้ามือถือ · supabase/033) */
  async remindReport(slot: Pick<Schedule, "id" | "date" | "startTime" | "endTime" | "status" | "report"> & { hostId: string; hostName: string }): Promise<Result<{ devices: number; nudge: ReportNudge }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me) return { ok: false, error: "AUTH" };
      if (!me || !canDo(me, "live_reports", "manage")) return { ok: false, error: "FORBIDDEN" };
      if (slot.report || slot.status === "CANCELLED" || absInterval(slot)[0] > startAbs(new Date().toISOString())) return { ok: false, error: "BAD_STATUS" };
      const all = storage.get<NudgeRow[]>(DEV_NUDGES) ?? [];
      if (all.some((n) => n.schedule_id === slot.id && Date.now() - Date.parse(n.created_at) < 30 * 60000)) return { ok: false, error: "TOO_MANY" };
      const row: NudgeRow = { id: all.length + 1, schedule_id: slot.id, slot_date: slot.date, host_id: slot.hostId, host_name: slot.hostName, sent_by: me.username, sent_by_name: me.display_name, created_at: new Date().toISOString() };
      storage.set(DEV_NUDGES, [...all, row]);
      return { ok: true, devices: 1, nudge: nudgeFromRow(row) };
    }
    const r = await rpc<{ devices: number; row: NudgeRow }>("gl_report_remind", { p_token: token, p_schedule_id: slot.id });
    return r.ok ? { ok: true, devices: (r as { devices: number }).devices, nudge: nudgeFromRow((r as { row: NudgeRow }).row) } : r;
  },
  /** แอดมิน: ประวัติการเตือนของรอบตั้งแต่วันที่ */
  async reportNudges(fromDate: string): Promise<Result<{ rows: ReportNudge[] }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "live_reports", "view")) return { ok: false, error: "FORBIDDEN" };
      return { ok: true, rows: (storage.get<NudgeRow[]>(DEV_NUDGES) ?? []).filter((n) => n.slot_date >= fromDate).map(nudgeFromRow) };
    }
    const r = await rpc<{ rows: NudgeRow[] }>("gl_report_nudges_list", { p_token: token, p_from: fromDate });
    return r.ok ? { ok: true, rows: (r as { rows: NudgeRow[] }).rows.map(nudgeFromRow) } : r;
  },
  async pushUnsubscribe(endpoint: string): Promise<Result> {
    if (backendMode !== "supabase") return { ok: true };
    return rpc("gl_push_unsubscribe", { p_token: token, p_endpoint: endpoint });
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
      if (!d || canDo(me, "schedule", "view") || !hidden.length) return { data: valid(d), hiddenShops: hidden };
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
      return { ok: true, items: all.filter((x) => canDo(me, "feedback", "view") || x.username === me.username).map(({ image: _i, ...x }) => x) };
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
      if (!me || !canDo(me, "feedback", "manage")) return { ok: false, error: "FORBIDDEN" };
      const all = (storage.get<DevFeedback[]>(DEV_FEEDBACK) ?? []).map((x) => x.id !== id ? x : { ...x, status, ...(reply === null ? {} : { reply, replied_by: me.username, replied_at: new Date().toISOString() }) });
      storage.set(DEV_FEEDBACK, all);
      return { ok: true };
    }
    return rpc("gl_feedback_update", { p_token: token, p_id: id, p_status: status, p_reply: reply });
  },

  /** กติกาเวลาบันทึกไลฟ์ที่แอดมินกำหนด (ทุกคนอ่านได้) */
  async reportRules(): Promise<Result<{ rules: ReportRules; split: boolean }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") return { ok: true, rules: toRules(storage.get<Record<string, unknown>>(DEV_SETTINGS) ?? {}), split: true };
    const r = await rpc<{ settings: Record<string, unknown> }>("gl_settings_get", { p_token: token });
    if (!r.ok) return r;
    const raw = (r as { settings: Record<string, unknown> }).settings;
    return { ok: true, rules: toRules(raw), split: hasSplitGrace(raw) };
  },

  /** สีประจำ MC ที่แอดมินกำหนดเอง { hostId: "#RRGGBB" } (supabase/030) · installed = false ถ้ายังไม่ได้รัน 030 */
  async mcColors(): Promise<Result<{ colors: Record<string, string>; installed: boolean }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    const raw = backendMode === "local-dev" ? devSettings() : await (async () => {
      const r = await rpc<{ settings: Record<string, unknown> }>("gl_settings_get", { p_token: token });
      return r.ok ? (r as { settings: Record<string, unknown> }).settings : null;
    })();
    if (!raw) return { ok: false, error: "NETWORK" };
    const v = raw["mc.colors"];
    const colors: Record<string, string> = {};
    if (v && typeof v === "object") for (const [k, c] of Object.entries(v as Record<string, unknown>)) if (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c)) colors[k] = c.toUpperCase();
    return { ok: true, colors, installed: backendMode === "local-dev" || v !== undefined };
  },

  /** แอดมิน: ตั้งสีของ MC 1 คน · color = null → กลับไปใช้สีอัตโนมัติ */
  async setMcColor(hostId: string, color: string | null): Promise<Result<{ colors: Record<string, string> }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (color && !/^#[0-9a-f]{6}$/i.test(color)) return { ok: false, error: "BAD_DATA" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "users", "manage")) return { ok: false, error: "FORBIDDEN" };
      const cur = { ...((devSettings()["mc.colors"] as Record<string, string>) ?? {}) };
      if (color) cur[hostId] = color.toUpperCase(); else delete cur[hostId];
      storage.set(DEV_SETTINGS, { ...devSettings(), "mc.colors": cur });
      devAudit("users", "mc_color", hostId, { color });
      return { ok: true, colors: cur };
    }
    const r = await rpc<{ colors: Record<string, string> }>("gl_mc_color_set", { p_token: token, p_host_id: hostId, p_color: color ?? "" });
    if (!r.ok) return r;
    return { ok: true, colors: (r as { colors: Record<string, string> }).colors ?? {} };
  },

  /** แอดมิน: แก้กติกาเวลาบันทึกไลฟ์ */
  async setReportRule(name: keyof ReportRules, value: number): Promise<Result> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    const def = RULE_KEYS[name];
    if (!Number.isInteger(value) || value < def.min || value > def.max) return { ok: false, error: "BAD_DATA" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "settings", "manage")) return { ok: false, error: "FORBIDDEN" };
      storage.set(DEV_SETTINGS, { ...devSettings(), [def.key]: value });
      devAudit("settings", "set", def.key, { value });
      return { ok: true };
    }
    return rpc("gl_settings_set", { p_token: token, p_key: def.key, p_value: value });
  },

  /** ค่าคอม: อัตรา + ประเภทและวัน-เวลาทำงานของ MC · แอดมินได้ทุกอย่าง · MC ได้ของตัวเองและอัตราของประเภทนั้น
   *  installed = ฐานข้อมูลรัน supabase/015 แล้ว · schedules = รัน supabase/016 แล้ว */
  /** ค่าคอม + ประเภท/เวลางานรายคน · วันหยุดพิเศษ (019) แนบไว้ใน schedule.off ของแต่ละคน · holidays = null ถ้ายังไม่ได้รัน 019 */
  async commission(): Promise<Result<{ config: CommissionConfig; profiles: Record<string, McProfile>; installed: boolean; schedules: boolean; minPay: boolean; holidays: Holiday[] | null }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me) return { ok: false, error: "AUTH" };
      const all = devTypes();
      const hol = (await backend.holidays()) as { ok: true; list: Holiday[] };
      const profiles: Record<string, McProfile> = canDo(me, "commission", "view")
        ? Object.fromEntries(Object.values(all).map((r) => [r.host_id, toProfile(r)]))
        : me.host_id ? { [me.host_id]: toProfile(all[me.host_id]) } : {};
      return { ok: true, config: devConfig(), profiles: withHolidays(profiles, hol.list), installed: true, schedules: true, minPay: true, holidays: hol.list };
    }
    const [r, h] = await Promise.all([
      rpc<{ config?: Record<string, unknown>; types?: TypeRow[]; schedules?: boolean }>("gl_commission_get", { p_token: token }),
      backend.holidays(),
    ]);
    if (!r.ok) return r;
    const x = r as { config?: Record<string, unknown>; types?: TypeRow[]; schedules?: boolean };
    const raw = x.config ?? {};
    const list = h.ok ? h.list : null;
    const profiles = Object.fromEntries((x.types ?? []).map((t) => [t.host_id, toProfile(t)]));
    return { ok: true, config: toConfig(raw), profiles: withHolidays(profiles, list ?? []), installed: GLOBAL_KEYS.bonusStart in raw, schedules: x.schedules === true, minPay: Object.keys(raw).some((k) => k.startsWith("commission.split.")), holidays: list };
  },

  /** วันหยุดพิเศษ (supabase/019) · แอดมินได้ทั้งหมด · คนอื่นได้เฉพาะที่ใช้กับตัวเอง · NOT_READY = ยังไม่ได้รัน 019 */
  async holidays(): Promise<{ ok: true; list: Holiday[] } | { ok: false; error: ApiError }> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me) return { ok: false, error: "AUTH" };
      const all = devHolidays().sort((a, b) => a.from.localeCompare(b.from));
      return { ok: true, list: canDo(me, "settings", "view") ? all : all.filter((x) => !x.hostIds.length || (me.host_id && x.hostIds.includes(me.host_id))).map((x) => (x.hostIds.length ? { ...x, hostIds: [me.host_id!] } : x)) };
    }
    const r = await rpc<{ rows: HolidayRow[] }>("gl_holidays_list", { p_token: token, p_from: null });
    if (!r.ok) return r;
    return { ok: true, list: (r as { rows: HolidayRow[] }).rows.map(holidayFromRow) };
  },

  /** แอดมิน: เพิ่ม (id ว่าง) หรือแก้วันหยุดพิเศษ */
  async saveHoliday(h: Omit<Holiday, "id"> & { id?: string }): Promise<Result<{ holiday: Holiday }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    const clean = { from: h.from, to: h.to, name: h.name.trim(), hostIds: [...new Set(h.hostIds)] };
    if (!validHoliday(clean)) return { ok: false, error: "BAD_DATA" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "settings", "manage")) return { ok: false, error: "FORBIDDEN" };
      const all = devHolidays();
      const saved: Holiday = { ...clean, id: h.id ?? String(Date.now()) };
      if (h.id && !all.some((x) => x.id === h.id)) return { ok: false, error: "NOT_FOUND" };
      storage.set(DEV_HOLIDAYS, h.id ? all.map((x) => (x.id === h.id ? saved : x)) : [...all, saved]);
      return { ok: true, holiday: saved };
    }
    const r = await rpc<{ row: HolidayRow }>("gl_holiday_save", { p_token: token, p_id: h.id ? Number(h.id) : null, p_from: clean.from, p_to: clean.to, p_name: clean.name, p_host_ids: clean.hostIds });
    if (!r.ok) return r;
    return { ok: true, holiday: holidayFromRow((r as { row: HolidayRow }).row) };
  },

  /** แถวรายละเอียดเหนือตาราง (supabase/021) · ทุกคนอ่านได้ · NOT_READY = ยังไม่ได้รัน 021 */
  async scheduleNotes(from: string | null, to: string | null): Promise<Result<{ list: ScheduleNote[] }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      if (!devMe()) return { ok: false, error: "AUTH" };
      return { ok: true, list: (storage.get<ScheduleNote[]>(DEV_NOTES) ?? []).filter((n) => (!from || n.to >= from) && (!to || n.from <= to)) };
    }
    const r = await rpc<{ rows: NoteRow[] }>("gl_schedule_notes_list", { p_token: token, p_from: from, p_to: to });
    if (!r.ok) return r;
    return { ok: true, list: (r as { rows: NoteRow[] }).rows.map(noteFromRow) };
  },

  /** แอดมิน: เพิ่ม (id ว่าง) หรือแก้รายการในแถวรายละเอียด */
  async saveScheduleNote(n: Omit<ScheduleNote, "id"> & { id?: string }): Promise<Result<{ note: ScheduleNote }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    const clean = { platform: n.platform, from: n.from, to: n.to, text: n.text.trim(), color: n.color.toUpperCase(), kind: n.kind ?? "CAMPAIGN" as const };
    if (!validNote(clean)) return { ok: false, error: "BAD_DATA" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "schedule", "manage")) return { ok: false, error: "FORBIDDEN" };
      const all = storage.get<ScheduleNote[]>(DEV_NOTES) ?? [];
      if (n.id && !all.some((x) => x.id === n.id)) return { ok: false, error: "NOT_FOUND" };
      const saved: ScheduleNote = { ...clean, id: n.id ?? String(Date.now()) };
      storage.set(DEV_NOTES, n.id ? all.map((x) => (x.id === n.id ? saved : x)) : [...all, saved]);
      return { ok: true, note: saved };
    }
    const r = await rpc<{ row: NoteRow }>("gl_schedule_note_save", { p_token: token, p_id: n.id ? Number(n.id) : null, p_platform: clean.platform, p_from: clean.from, p_to: clean.to, p_text: clean.text, p_color: clean.color,
      // ส่ง p_kind เฉพาะวันหยุดแจ้งเฉยๆ (ต้องรัน 022) · แคมเปญใช้ได้ตั้งแต่ 021
      ...(clean.kind === "DAYOFF" ? { p_kind: "DAYOFF" } : {}) });
    if (!r.ok) return r;
    return { ok: true, note: noteFromRow((r as { row: NoteRow }).row) };
  },

  /** แอดมิน: ลบรายการในแถวรายละเอียด */
  async deleteScheduleNote(id: string): Promise<Result> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "schedule", "manage")) return { ok: false, error: "FORBIDDEN" };
      storage.set(DEV_NOTES, (storage.get<ScheduleNote[]>(DEV_NOTES) ?? []).filter((x) => x.id !== id));
      return { ok: true };
    }
    return rpc("gl_schedule_note_delete", { p_token: token, p_id: Number(id) });
  },

  /** แอดมิน: ลบวันหยุดพิเศษ */
  async deleteHoliday(id: string): Promise<Result> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "settings", "manage")) return { ok: false, error: "FORBIDDEN" };
      storage.set(DEV_HOLIDAYS, devHolidays().filter((x) => x.id !== id));
      return { ok: true };
    }
    return rpc("gl_holiday_delete", { p_token: token, p_id: Number(id) });
  },

  /** แอดมิน: บันทึกอัตราค่าคอมหลายค่าพร้อมกัน ({ key: value } · ผิดค่าเดียว = ไม่บันทึกเลย) */
  async setCommissionConfig(values: Record<string, number>): Promise<Result> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (!Object.entries(values).every(([k, v]) => validValue(k, v))) return { ok: false, error: "BAD_DATA" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "commission", "manage")) return { ok: false, error: "FORBIDDEN" };
      storage.set(DEV_SETTINGS, { ...devSettings(), ...values });
      devAudit("settings", "set_many", "", values);
      return { ok: true };
    }
    return rpc("gl_settings_set_many", { p_token: token, p_values: values });
  },

  /** แอดมิน: ตั้งประเภท MC ใน / MC นอก ให้หลายคนพร้อมกัน */
  async setMcType(hostIds: string[], type: McType): Promise<Result<{ count: number }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (!hostIds.length) return { ok: false, error: "BAD_DATA" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "commission", "manage")) return { ok: false, error: "FORBIDDEN" };
      const all = devTypes();
      storage.set(DEV_COMMISSION, { ...all, ...Object.fromEntries(hostIds.map((h) => [h, { ...all[h], host_id: h, mc_type: type }])) });
      return { ok: true, count: hostIds.length };
    }
    return rpc("gl_commission_set_type", { p_token: token, p_host_ids: hostIds, p_type: type });
  },

  /** แอดมิน: ตั้งวัน-เวลาทำงานให้ MC หลายคนพร้อมกัน (ไม่เปลี่ยนประเภท MC) */
  async setMcSchedule(hostIds: string[], s: WorkSchedule): Promise<Result<{ count: number }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (!hostIds.length || !validSchedule(s)) return { ok: false, error: "BAD_DATA" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "commission", "manage")) return { ok: false, error: "FORBIDDEN" };
      const all = devTypes();
      storage.set(DEV_COMMISSION, { ...all, ...Object.fromEntries(hostIds.map((h) => [h, { ...all[h], mc_type: all[h]?.mc_type ?? "INTERNAL", host_id: h, work_days: s.days, work_start: s.start, work_end: s.end }])) });
      return { ok: true, count: hostIds.length };
    }
    return rpc("gl_mc_schedule_set", { p_token: token, p_host_ids: hostIds, p_days: s.days, p_start: s.start, p_end: s.end });
  },

  /** ยืนยัน / ยกเลิก / คนแทน / จอง ของรอบตั้งแต่วันที่ (supabase/017, 018) · NOT_READY = ยังไม่ได้ติดตั้ง
   *  dismissed = Slot ว่างที่ฉันกด "ไม่สนใจ" (null = ยังไม่ได้รัน 018 → ไม่แสดงประกาศ Slot ว่าง) */
  async listSlotActions(fromDate: string): Promise<{ ok: true; actions: SlotAction[]; dismissed: string[] | null } | { ok: false; error: ApiError }> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me) return { ok: false, error: "AUTH" };
      const rows = Object.values(devSlotActions()).filter((a) => (a as SlotActionRow & { slot_date: string }).slot_date >= fromDate);
      return { ok: true, dismissed: devDismissed()[me.username] ?? [], actions: rows.map((a) => actionFromRow(canDo(me, "schedule") || canDo(me, "live_reports") || [a.owner_host_id, a.handover_to, a.booked_by].includes(me.host_id) ? a
        : { ...a, cancel_lead: null, cancelled_at: null, note: "", handover_at: null, handover_answered_at: null, updated_by: null })) };
    }
    const r = await rpc<{ rows: SlotActionRow[]; dismissed?: string[] }>("gl_slot_actions", { p_token: token, p_from: fromDate });
    if (!r.ok) return r;
    const d = r as { rows: SlotActionRow[]; dismissed?: string[] };
    return { ok: true, actions: d.rows.map(actionFromRow), dismissed: d.dismissed ?? null };
  },

  /** ไม่สนใจ Slot ว่าง — ซ่อนประกาศนั้นสำหรับฉัน (supabase/018) */
  async dismissSlot(scheduleId: string): Promise<Result> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me) return { ok: false, error: "AUTH" };
      const all = devDismissed();
      storage.set(DEV_SLOT_DISMISS, { ...all, [me.username]: [...new Set([...(all[me.username] ?? []), scheduleId])] });
      return { ok: true };
    }
    return rpc("gl_slot_dismiss", { p_token: token, p_schedule_id: scheduleId });
  },

  /** ยืนยันพร้อมไลฟ์ · ยกเลิก · แจ้งคนแทน · ถอนคำขอ · รับ/ไม่รับ (คนแทน) · ไม่ขึ้นไลฟ์ / คืนสถานะ (แอดมิน)
   *  slot = รอบตามชีต (โหมดทดสอบใช้หาเจ้าของรอบและเวลา · ฐานข้อมูลจริงอ่านจากตารางที่เผยแพร่เอง) */
  async slotAction(
    slot: Pick<Schedule, "id" | "date" | "startTime" | "endTime" | "status"> & { ownerId: string; ownerName: string },
    action: "CONFIRM" | "CANCEL" | "HANDOVER" | "WITHDRAW" | "ACCEPT" | "DECLINE" | "BOOK" | "NO_SHOW" | "RESET",
    opts: { to?: string; toName?: string; note?: string; myName?: string; clash?: boolean } = {},
  ): Promise<Result<{ action: SlotAction }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode !== "local-dev") {
      const r = await rpc<{ row: SlotActionRow }>("gl_slot_action", { p_token: token, p_schedule_id: slot.id, p_action: action, p_to: opts.to ?? null, p_note: opts.note ?? null });
      return r.ok ? { ok: true, action: actionFromRow((r as { row: SlotActionRow }).row) } : r;
    }
    // โหมดทดสอบ: เหมือน gl_slot_action ใน supabase/018 (เวลาชนคำนวณที่หน้าเว็บส่งมาใน opts.clash)
    const me = devMe();
    if (!me) return { ok: false, error: "AUTH" };
    const nowIso = new Date().toISOString();
    const nowAbs = startAbs(nowIso);
    const [start] = absInterval(slot);
    const all = devSlotActions();
    const a: SlotActionRow & { slot_date: string } = { ...(all[slot.id] as SlotActionRow & { slot_date: string } ?? {
      schedule_id: slot.id, owner_host_id: slot.ownerId, owner_name: slot.ownerName, confirmed_at: null, cancel_kind: null, cancelled_at: null, cancel_lead: null, note: "",
      handover_to: null, handover_to_name: null, handover_status: null, handover_at: null, handover_answered_at: null, updated_by: null, updated_at: nowIso, slot_date: slot.date }) };
    const note = (opts.note ?? "").trim().slice(0, 300);
    const fail = (error: ApiError) => ({ ok: false as const, error });
    const cover = a.cancel_kind === "HANDOVER" && a.handover_status === "ACCEPTED" ? a.handover_to : a.cancel_kind === "CANCEL" ? a.booked_by : null;
    const end = absInterval(slot)[1];
    if (action === "CONFIRM" && me.host_id && me.host_id === cover) {
      if (nowAbs >= end) return fail("TOO_LATE");   // supabase/024: ยืนยันช้าได้จนจบรอบ
      a.confirmed_at ??= nowIso;   // คนแทน/คนจองยืนยันเอง
    } else if (action === "BOOK") {
      if (a.cancel_kind !== "CANCEL") return fail("BAD_STATUS");
      if (a.booked_by) return fail("TAKEN");
      if (nowAbs >= start) return fail("TOO_LATE");
      if (!me.host_id || me.host_id === a.owner_host_id) return fail("FORBIDDEN");
      if (opts.clash) return fail("CLASH");
      Object.assign(a, { booked_by: me.host_id, booked_by_name: opts.myName ?? me.host_id, booked_at: nowIso, confirmed_at: null });
    } else if (["CONFIRM", "CANCEL", "HANDOVER", "WITHDRAW"].includes(action)) {
      if (me.host_id !== a.owner_host_id) return fail("FORBIDDEN");
      if (nowAbs >= (action === "CONFIRM" ? end : start)) return fail("TOO_LATE");
      if (action === "WITHDRAW") {
        if (a.handover_status !== "PENDING") return fail("BAD_STATUS");
        a.handover_status = "WITHDRAWN"; a.handover_answered_at = nowIso;
      } else {
        if (a.cancel_kind || a.handover_status === "PENDING" || slot.status === "CANCELLED") return fail("BAD_STATUS");
        if (action === "CONFIRM") a.confirmed_at ??= nowIso;
        else if (action === "CANCEL") Object.assign(a, { cancel_kind: "CANCEL", cancelled_at: nowIso, cancel_lead: cancelLeadOf(start - nowAbs), note });
        else {
          if (!opts.to || opts.to === a.owner_host_id) return fail("BAD_DATA");
          Object.assign(a, { handover_to: opts.to, handover_to_name: opts.toName ?? opts.to, handover_status: "PENDING", handover_at: nowIso, handover_answered_at: null, note });
        }
      }
    } else if (action === "ACCEPT" || action === "DECLINE") {
      if (a.handover_status !== "PENDING") return fail("BAD_STATUS");
      if (me.host_id !== a.handover_to) return fail("FORBIDDEN");
      if (nowAbs >= start) return fail("TOO_LATE");
      a.handover_answered_at = nowIso;
      if (action === "ACCEPT") Object.assign(a, { handover_status: "ACCEPTED", cancel_kind: "HANDOVER", cancelled_at: a.handover_at, cancel_lead: cancelLeadOf(start - startAbs(a.handover_at!)), confirmed_at: null });
      else a.handover_status = "DECLINED";
    } else {
      if (!me || !canDo(me, "live_reports", "manage")) return fail("FORBIDDEN");
      if (action === "NO_SHOW") {
        if (nowAbs < start || a.cancel_kind || devReports()[slot.id]) return fail("BAD_STATUS");
        Object.assign(a, { cancel_kind: "NO_SHOW", cancelled_at: nowIso, cancel_lead: "NO_SHOW", note });
      } else {
        Object.assign(a, { cancel_kind: null, cancelled_at: null, cancel_lead: null, note: "", booked_by: null, booked_by_name: null, booked_at: null });
        if (a.handover_status === "PENDING" || a.handover_status === "ACCEPTED") Object.assign(a, { handover_status: "WITHDRAWN", handover_answered_at: nowIso });
      }
    }
    a.updated_by = me.username; a.updated_at = nowIso;
    storage.set(DEV_SLOT_ACTIONS, { ...all, [slot.id]: a });
    return { ok: true, action: actionFromRow(a) };
  },

  /** แอดมิน: อนุมัติ / ไม่อนุมัติค่าคอมพิเศษของรอบ */
  async approveBonus(scheduleId: string, approve: boolean): Promise<Result<{ report: LiveReport }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me || !canDo(me, "commission", "manage")) return { ok: false, error: "FORBIDDEN" };
      const all = devReports();
      const ex = all[scheduleId];
      if (!ex?.bonus_claim) return { ok: false, error: "NOT_FOUND" };
      const row = devWithCommission({ ...ex, bonus_status: approve ? "APPROVED" : "REJECTED", updated_at: new Date().toISOString() }, ex);
      storage.set(DEV_REPORTS, { ...all, [scheduleId]: row });
      return { ok: true, report: fromRow(devReportView(row, me)) };
    }
    const r = await rpc<{ report: ReportRow }>("gl_report_bonus", { p_token: token, p_schedule_id: scheduleId, p_approve: approve });
    return r.ok ? { ok: true, report: fromRow((r as { report: ReportRow }).report) } : r;
  },

  /** แอดมิน: คำนวณค่าคอมใหม่ของรอบตั้งแต่วันที่ (หลังแก้อัตรา / ตั้งประเภท MC) */
  async recalcCommission(fromDate: string): Promise<Result<{ count: number }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) return { ok: false, error: "BAD_DATA" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "commission", "manage")) return { ok: false, error: "FORBIDDEN" };
      const all = devReports();
      let count = 0;
      for (const [k, r] of Object.entries(all)) if (r.date >= fromDate && r.sales != null) { all[k] = devWithCommission(r, r, true); count++; }
      storage.set(DEV_REPORTS, all);
      return { ok: true, count };
    }
    return rpc("gl_commission_recalc", { p_token: token, p_from: fromDate });
  },

  /** ประกาศทั้งหมดที่เผยแพร่แล้ว (ใหม่สุดก่อน) พร้อมสถานะอ่าน/รับทราบของบัญชีนี้ */
  async listAnnouncements(): Promise<Result<{ items: Announcement[]; unacked: number }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me) return { ok: false, error: "AUTH" };
      return { ok: true, ...devList(devAnn(), me, devNames(), new Date().toISOString()) };
    }
    return rpc("gl_announcements_list", { p_token: token });
  },

  /** บันทึกว่าเปิดอ่านแล้ว — ไม่ถือว่ารับทราบ */
  async readAnnouncement(id: number): Promise<Result> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me) return { ok: false, error: "AUTH" };
      storage.set(DEV_ANNOUNCEMENTS, devRead(devAnn(), me, id, new Date().toISOString()));
      return { ok: true };
    }
    return rpc("gl_announcement_read", { p_token: token, p_id: id });
  },

  /** กดรับทราบ (รายบุคคล · กดซ้ำได้) */
  async ackAnnouncement(id: number): Promise<Result<{ acked_at: string }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me) return { ok: false, error: "AUTH" };
      const r = devAck(devAnn(), me, id, new Date().toISOString());
      if (!r) return { ok: false, error: "NOT_FOUND" };
      storage.set(DEV_ANNOUNCEMENTS, r.store);
      return { ok: true, acked_at: r.acked_at };
    }
    return rpc("gl_announcement_ack", { p_token: token, p_id: id });
  },

  /** แอดมิน: สร้างประกาศใหม่ (เผยแพร่ทันที) */
  async createAnnouncement(a: AnnouncementInput): Promise<Result<{ id: number }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me) return { ok: false, error: "AUTH" };
      if (me.role === "ADMIN" && !canDo(me, "announcements", "manage")) return { ok: false, error: "FORBIDDEN" };
      const r = devSave(devAnn(), me, a, new Date().toISOString());
      if (typeof r === "string") return { ok: false, error: r };
      storage.set(DEV_ANNOUNCEMENTS, r.store);
      return { ok: true, id: r.id };
    }
    return rpc("gl_announcement_save", { p_token: token, p_id: null, p_title: a.title, p_body: a.body, p_priority: a.priority, p_requires_ack: a.requires_ack, p_publish_at: null, p_archived: false });
  },

  /** แอดมิน: เก็บประกาศเข้าคลัง (ซ่อนจากทุกคน · ข้อมูลการรับทราบยังอยู่) */
  async archiveAnnouncement(a: Announcement): Promise<Result<{ id: number }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me) return { ok: false, error: "AUTH" };
      if (me.role === "ADMIN" && !canDo(me, "announcements", "manage")) return { ok: false, error: "FORBIDDEN" };
      const r = devArchive(devAnn(), me, a.id);
      if (r === "FORBIDDEN") return { ok: false, error: r };
      storage.set(DEV_ANNOUNCEMENTS, r);
      return { ok: true, id: a.id };
    }
    return rpc("gl_announcement_save", { p_token: token, p_id: a.id, p_title: a.title, p_body: a.body, p_priority: a.priority, p_requires_ack: a.requires_ack, p_publish_at: a.publish_at, p_archived: true });
  },

  /** แอดมิน: เดือนแรกที่ทำตารางในแอป + ฉบับร่างของ Platform/เดือน (supabase/020) · NOT_READY = ยังไม่ได้รัน 020 */
  async planGet(platform?: string, month?: string): Promise<Result<{ appFrom: string; sources: Record<string, PlanSource> | null; draft: PlanDraft | null }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "schedule", "view")) return { ok: false, error: "FORBIDDEN" };
      return { ok: true, ...devPlanSource(), draft: platform && month ? devPlans()[`${platform}|${month}`] ?? null : null };
    }
    const r = await rpc<{ app_from: string; sources?: Record<string, PlanSource>; draft: DraftRow | null }>("gl_plan_get", { p_token: token, p_platform: platform ?? null, p_month: month ?? null });
    if (!r.ok) return r;
    const x = r as { app_from: string; sources?: Record<string, PlanSource>; draft: DraftRow | null };
    return { ok: true, appFrom: x.app_from, sources: x.sources ?? null, draft: x.draft ? { rows: x.draft.rows, shops: x.draft.shops, members: x.draft.members, updatedBy: x.draft.updated_by, updatedAt: x.draft.updated_at } : null };
  },

  /** แอดมิน: เปลี่ยนเดือนแรกที่ทำตารางในแอป */
  async planSetFrom(month: string): Promise<Result<{ appFrom: string }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { ok: false, error: "BAD_DATA" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "schedule", "manage")) return { ok: false, error: "FORBIDDEN" };
      storage.set(DEV_SETTINGS, { ...devSettings(), "schedule.app_from": month });
      return { ok: true, appFrom: month };
    }
    const r = await rpc<{ app_from: string }>("gl_plan_set_from", { p_token: token, p_month: month });
    return r.ok ? { ok: true, appFrom: (r as { app_from: string }).app_from } : r;
  },

  /** แอดมิน: เลือกว่าเดือน + Platform นี้ใช้ตารางจาก Google Sheets หรือทำในแอป (supabase/039) */
  async planSetSource(platform: PlatformCode, month: string, source: PlanSource): Promise<Result<{ sources: Record<string, PlanSource> }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { ok: false, error: "BAD_DATA" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "schedule", "manage")) return { ok: false, error: "FORBIDDEN" };
      const sources = { ...devPlanSource().sources, [sourceKey(platform, month)]: source };
      storage.set(DEV_SETTINGS, { ...devSettings(), "schedule.sources": sources });
      devAudit("schedule", "set_source", `${platform} ${month}`);
      return { ok: true, sources };
    }
    return rpc("gl_plan_set_source", { p_token: token, p_platform: platform, p_month: month, p_source: source });
  },

  /** แอดมิน: บันทึกฉบับร่าง (MC ยังไม่เห็น) */
  async planSaveDraft(platform: string, month: string, draft: Omit<PlanDraft, "updatedBy" | "updatedAt">): Promise<Result<{ updatedAt: string }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me || !canDo(me, "schedule", "manage")) return { ok: false, error: "FORBIDDEN" };
      if (!isAppScope(devPlanSource(), platform as PlatformCode, month)) return { ok: false, error: "NOT_APP_MONTH" };
      const updatedAt = new Date().toISOString();
      storage.set(DEV_PLAN, { ...devPlans(), [`${platform}|${month}`]: { ...draft, updatedBy: me.username, updatedAt } });
      return { ok: true, updatedAt };
    }
    const r = await rpc<{ updated_at: string }>("gl_plan_save_draft", { p_token: token, p_platform: platform, p_month: month, p_rows: draft.rows, p_shops: draft.shops, p_members: draft.members });
    return r.ok ? { ok: true, updatedAt: (r as { updated_at: string }).updated_at } : r;
  },

  /** แอดมิน: ทิ้งฉบับร่าง (กลับไปใช้ตารางที่เผยแพร่อยู่) */
  async planDiscardDraft(platform: string, month: string): Promise<Result> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "schedule", "manage")) return { ok: false, error: "FORBIDDEN" };
      const all = devPlans(); delete all[`${platform}|${month}`]; storage.set(DEV_PLAN, all);
      return { ok: true };
    }
    return rpc("gl_plan_discard_draft", { p_token: token, p_platform: platform, p_month: month });
  },

  /** แอดมิน: เผยแพร่ตารางของ Platform + เดือน (แทนที่ทั้งเดือน) → MC เห็นทันที · ids = รอบที่เป็นปัญหา (ถ้ามี) */
  async planPublish(platform: string, month: string, draft: Omit<PlanDraft, "updatedBy" | "updatedAt">): Promise<{ ok: true; added: number; removed: number; total: number } | { ok: false; error: ApiError; ids?: string[] }> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const me = devMe();
      if (!me || !canDo(me, "schedule", "manage")) return { ok: false, error: "FORBIDDEN" };
      if (!isAppScope(devPlanSource(), platform as PlatformCode, month)) return { ok: false, error: "NOT_APP_MONTH" };
      const d = await devPublishedData();
      if (!d) return { ok: false, error: "NOT_FOUND" };
      const inScope = (x: { platform: string; date: string }) => x.platform === platform && x.date.startsWith(month);
      const old = d.schedules.filter(inScope);
      const others = d.schedules.filter((x) => !inScope(x));
      const acts = devSlotActions();
      const protectedIds = new Set([...Object.keys(devReports()), ...Object.values(acts).filter((a) => a.cancel_kind || a.booked_by || a.handover_status === "PENDING" || a.handover_status === "ACCEPTED").map((a) => a.schedule_id)]);
      const nowAbs = dayIndex(todayBangkok()) * 1440 + nowBangkokMinutes();
      const chk = checkPublish(old, draft.rows, protectedIds, nowAbs, others);
      if (!chk.ok) return chk;
      const oldById = new Map(old.map((x) => [x.id, x]));
      const now = new Date().toISOString();
      const next = draft.rows.map((r) => oldById.get(r.id) ?? { ...r, status: "SCHEDULED" as const, source: `app:${me.username}`, importRef: null, updatedAt: now });
      const shops = [...d.shops, ...draft.shops.filter((x) => !d.shops.some((y) => y.id === x.id)).map((x, i) => ({ id: x.id, platform: platform as Schedule["platform"], name: x.name, active: true, sortOrder: 200 + i, createdAt: now }))];
      const members = [...d.members, ...draft.members.filter((x) => !d.members.some((y) => y.id === x.id)).map((x) => ({ id: x.id, name: x.name, nickname: x.name, email: "", role: "EMPLOYEE" as const, isHost: true, color: x.color, active: true }))];
      storage.set(DEV_PUBLISHED, { ...d, schedules: [...others, ...next], shops, members, hash: `${d.hash}|${now}` });
      const all = devPlans(); delete all[`${platform}|${month}`]; storage.set(DEV_PLAN, all);
      const added = next.filter((x) => !oldById.has(x.id)).length;
      return { ok: true, added, removed: old.length - (next.length - added), total: next.length };
    }
    try {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/gl_plan_publish`, { method: "POST", headers: headers(), cache: "no-store",
        body: JSON.stringify({ p_token: token, p_platform: platform, p_month: month, p_rows: draft.rows, p_shops: draft.shops, p_members: draft.members }) });
      if (r.status === 404) return { ok: false, error: "NOT_READY" };
      if (!r.ok) return { ok: false, error: "NETWORK" };
      const j = await r.json();
      if (!j.ok && j.error === "AUTH") { session.set(null); onAuthLost?.(); }
      return j;
    } catch { return { ok: false, error: "NETWORK" }; }
  },

  /** แอดมิน: ส่งข้อมูลที่อ่านจากชีตเข้าระบบทันที (ซิงก์ทันที) */
  async adminPublish(data: PublishedData): Promise<Result<{ changed: boolean }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "schedule", "manage")) return { ok: false, error: "FORBIDDEN" };
      const prev = storage.get<PublishedData>(DEV_PUBLISHED);
      storage.set(DEV_PUBLISHED, data);
      return { ok: true, changed: prev?.hash !== data.hash };
    }
    return rpc("gl_admin_publish", { p_token: token, p_data: data });
  },

  /** แอดมิน: ซ่อน/แสดงตารางของร้านให้พนักงาน */
  async setShopHidden(shopId: string, hidden: boolean): Promise<Result> {
    if (backendMode === "local-dev") {
      if (!canDo(devMe(), "shops", "manage")) return { ok: false, error: "FORBIDDEN" };
      const cur = new Set(storage.get<string[]>(DEV_HIDDEN) ?? []);
      if (hidden) cur.add(shopId); else cur.delete(shopId);
      storage.set(DEV_HIDDEN, [...cur]);
      devAudit("shops", hidden ? "hide" : "show", shopId);
      return { ok: true };
    }
    return rpc("gl_set_shop_hidden", { p_token: token, p_shop_id: shopId, p_hidden: hidden });
  },

  /** บันทึกผลรอบไลฟ์ · ยอดขายมาเฉพาะรอบที่ผู้ใช้มีสิทธิ์เห็น (ของตัวเอง / แอดมินเห็นทั้งหมด) */
  async listReports(fromDate: string): Promise<LiveReport[] | null> {
    if (backendMode === "off") return null;
    if (backendMode === "local-dev") {
      const me = devMe();
      return Object.values(devReports()).filter((r) => r.date >= fromDate).map((r) => fromRow(devReportView(r, me)));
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
      const handedTo = devSlotActions()[payload.schedule_id as string];
      const isReplacement = (handedTo?.handover_status === "ACCEPTED" && handedTo.handover_to === me.host_id) || (handedTo?.cancel_kind === "CANCEL" && !!me.host_id && handedTo.booked_by === me.host_id);
      if (!(canDo(me, "live_reports", "manage") || me.host_id === owner || (ex && me.host_id === ex.live_host_id) || isReplacement)) return { ok: false, error: "FORBIDDEN" };
      const live = (payload.live_host_id as string) || ex?.live_host_id || owner;
      // supabase/032: แอดมินที่ไม่ได้ไลฟ์รอบนี้ไม่ส่งยอด = คงยอดเดิมของ MC
      const blind = me.role === "ADMIN" && (me.host_id ?? "") !== live;
      if (blind && payload.sales == null && payload.relive_sales1 == null && payload.relive_sales2 == null) {
        payload = { ...payload, sales: ex?.sales ?? null, relive_sales1: payload.status === "RELIVE" ? ex?.relive_sales1 ?? null : null, relive_sales2: payload.status === "RELIVE" ? ex?.relive_sales2 ?? null : null };
      }
      const row = { ...(payload as unknown as ReportRow), host_id: owner, host_name: ex?.host_name ?? (payload.host_name as string), live_host_id: live, live_host_name: (payload.live_host_name as string) || live, recorded_by: me.host_id ?? me.username, recorded_by_name: me.display_name, recorded_by_admin: blind, updated_at: new Date().toISOString() };
      // ค่าคอมพิเศษ: เหมือน gl_report_save ใน supabase/015
      const claim = !!payload.bonus_claim && bonusEligible({ platform: row.platform, startTime: row.start_time, endTime: row.end_time }, devConfig());
      row.bonus_claim = claim;
      row.bonus_status = !claim ? null : canDo(me, "commission", "manage") ? "APPROVED" : ex?.bonus_claim ? (ex.bonus_status ?? "PENDING") : "PENDING";
      const saved = devWithCommission(row, ex);
      storage.set(DEV_REPORTS, { ...all, [row.schedule_id]: saved });
      return { ok: true, report: fromRow(devReportView(saved, me)) };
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
