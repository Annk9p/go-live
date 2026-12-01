// เชื่อมต่อ Supabase สำหรับบันทึกผลรอบไลฟ์ — เรียก REST ตรง ๆ ด้วย fetch (ไม่ต้องติดตั้งไลบรารีเพิ่ม)
// คีย์ anon เปิดเผยได้: อ่านได้อย่างเดียว การเขียนทุกครั้งต้องผ่านฟังก์ชันที่ตรวจ PIN ในฐานข้อมูล (supabase/schema.sql)
import { fromRow, type LiveReport, type ReportRow } from "./live-report";
import { storage } from "./storage";

/** โปรเจกต์ Supabase "go-live" — คีย์ publishable เปิดเผยได้ (อ่านอย่างเดียว · เขียนต้องผ่าน PIN)
 *  เปลี่ยนได้ด้วย env NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY · ตั้ง NEXT_PUBLIC_SUPABASE_URL=off เพื่อทดสอบแบบออฟไลน์ */
const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || "https://orkhbtcrlugczsnnsnci.supabase.co").replace(/^off$/, "");
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "sb_publishable_A-ZUGXXeY3bypHpkNfEtkw_B5ENGGsp";

export type BackendMode = "supabase" | "local-dev" | "off";
export const backendMode: BackendMode = SUPABASE_URL && SUPABASE_ANON_KEY ? "supabase" : process.env.NODE_ENV !== "production" ? "local-dev" : "off";

export type AuthError = "NO_PIN" | "BAD_PIN" | "LOCKED" | "FORBIDDEN" | "BAD_STATUS" | "BAD_HANDOVER" | "NO_SALES" | "NO_NOTE" | "BAD_NEW_PIN" | "NETWORK" | "OFF";
export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: AuthError; left?: number; until?: string };

export const ERROR_TEXT: Record<AuthError, string> = {
  NO_PIN: "ยังไม่ได้ตั้ง PIN — ให้แอดมินตั้งให้ที่หน้า “จัดการพนักงาน”",
  BAD_PIN: "PIN ไม่ถูกต้อง",
  LOCKED: "ใส่ PIN ผิดหลายครั้ง ระบบล็อกไว้ 15 นาที",
  FORBIDDEN: "คุณไม่มีสิทธิ์บันทึกรอบนี้ (เฉพาะเจ้าของรอบ คนที่รับไลฟ์แทน หรือแอดมิน)",
  BAD_STATUS: "สถานะไม่ถูกต้อง",
  BAD_HANDOVER: "เลือกคนรับไลฟ์แทนที่ไม่ใช่เจ้าของรอบ",
  NO_SALES: "กรุณากรอกยอดขาย",
  NO_NOTE: "กรุณาระบุเหตุผล",
  BAD_NEW_PIN: "PIN ต้องเป็นตัวเลข 4 หลัก",
  NETWORK: "เชื่อมต่อฐานข้อมูลไม่ได้ ลองใหม่อีกครั้ง",
  OFF: "ยังไม่ได้เชื่อมต่อฐานข้อมูล Supabase",
};
export const errorText = (r: { error: AuthError; left?: number }) => (r.error === "BAD_PIN" && r.left != null ? `${ERROR_TEXT.BAD_PIN} (เหลือ ${r.left} ครั้งก่อนล็อก)` : ERROR_TEXT[r.error]);

export interface PinStatus { host_id: string; is_admin: boolean; locked: boolean; updated_at: string }

/* ---------- Supabase ---------- */
// รองรับทั้งคีย์แบบเก่า (anon JWT "eyJ…") และแบบใหม่ (publishable "sb_publishable_…" ซึ่งไม่ใช่ JWT จึงส่งเฉพาะ apikey)
const headers = (): Record<string, string> => ({
  apikey: SUPABASE_ANON_KEY,
  ...(SUPABASE_ANON_KEY.startsWith("eyJ") ? { Authorization: `Bearer ${SUPABASE_ANON_KEY}` } : {}),
  "Content-Type": "application/json",
});

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T | { ok: false; error: AuthError }> {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: "POST", headers: headers(), body: JSON.stringify(args) });
    if (!r.ok) return { ok: false, error: "NETWORK" };
    return (await r.json()) as T;
  } catch {
    return { ok: false, error: "NETWORK" };
  }
}

/* ---------- โหมดทดสอบในเครื่อง (dev เท่านั้น · PIN ทุกคน = 1234 · ข้อมูลอยู่ในเบราว์เซอร์) ---------- */
const DEV_KEY = "live-schedule:dev-reports";
const devAll = () => storage.get<Record<string, ReportRow>>(DEV_KEY) ?? {};
const devAuth = (host: string, pin: string) => (pin === "1234" ? { ok: true as const, is_admin: host === "mem_admin" } : { ok: false as const, error: "BAD_PIN" as const, left: 4 });

/* ---------- API ที่หน้าเว็บใช้ ---------- */
export const backend = {
  async listReports(fromDate: string): Promise<LiveReport[] | null> {
    if (backendMode === "off") return null;
    // รายการบันทึกแบบไม่มียอดขาย (ยอดขายดูได้เฉพาะเจ้าตัวผ่าน mySales)
    if (backendMode === "local-dev") return Object.values(devAll()).filter((r) => r.date >= fromDate).map((r) => fromRow({ ...r, sales: null }));
    try {
      const out: LiveReport[] = [];
      for (let offset = 0; offset < 20000; offset += 1000) {
        const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/gl_public_reports`, { method: "POST", headers: { ...headers(), Range: `${offset}-${offset + 999}` }, body: JSON.stringify({ p_from: fromDate }), cache: "no-store" });
        if (!r.ok) return null;
        const rows = (await r.json()) as ReportRow[];
        out.push(...rows.map(fromRow));
        if (rows.length < 1000) break;
      }
      return out;
    } catch {
      return null;
    }
  },

  /** ยอดขายที่ผู้ใช้คนนี้มีสิทธิ์ดู (Host = รอบที่ตัวเองไลฟ์ · แอดมิน = ทุกรอบ) */
  async mySales(host: string, pin: string, fromDate: string): Promise<Result<{ is_admin: boolean; rows: { schedule_id: string; sales: number | string }[] }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const a = devAuth(host, pin);
      if (!a.ok) return a;
      const rows = Object.values(devAll()).filter((r) => r.date >= fromDate && r.sales != null && (a.is_admin || r.live_host_id === host)).map((r) => ({ schedule_id: r.schedule_id, sales: r.sales! }));
      return { ok: true, is_admin: a.is_admin, rows };
    }
    return rpc("gl_my_sales", { p_host: host, p_pin: pin, p_from: fromDate });
  },

  async verifyPin(host: string, pin: string): Promise<Result<{ is_admin: boolean }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") return devAuth(host, pin);
    return rpc("gl_verify_pin", { p_host: host, p_pin: pin });
  },

  async saveReport(recorder: { id: string; name: string }, pin: string, payload: Record<string, unknown>): Promise<Result<{ report: LiveReport }>> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const a = devAuth(recorder.id, pin);
      if (!a.ok) return a;
      const all = devAll();
      const ex = all[payload.schedule_id as string];
      const owner = ex?.host_id ?? (payload.host_id as string);
      if (!(a.is_admin || recorder.id === owner || (ex && recorder.id === ex.live_host_id))) return { ok: false, error: "FORBIDDEN" };
      const live = (payload.live_host_id as string) || ex?.live_host_id || owner;
      const row = { ...(payload as unknown as ReportRow), host_id: owner, host_name: ex?.host_name ?? (payload.host_name as string), live_host_id: live, live_host_name: (payload.live_host_name as string) || live, recorded_by: recorder.id, recorded_by_name: recorder.name, updated_at: new Date().toISOString() };
      storage.set(DEV_KEY, { ...all, [row.schedule_id]: row });
      return { ok: true, report: fromRow(row) };
    }
    const r = await rpc<Result<{ report: ReportRow }>>("gl_save_report", { p_recorder: recorder.id, p_recorder_name: recorder.name, p_pin: pin, p_report: payload });
    return r.ok ? { ok: true, report: fromRow((r as { report: ReportRow }).report) } : r;
  },

  async clearReport(recorder: string, pin: string, scheduleId: string): Promise<Result> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (backendMode === "local-dev") {
      const a = devAuth(recorder, pin);
      if (!a.ok) return a;
      const all = devAll();
      const ex = all[scheduleId];
      if (ex && !(a.is_admin || recorder === ex.host_id || recorder === ex.live_host_id)) return { ok: false, error: "FORBIDDEN" };
      delete all[scheduleId];
      storage.set(DEV_KEY, all);
      return { ok: true };
    }
    return rpc("gl_clear_report", { p_recorder: recorder, p_pin: pin, p_schedule_id: scheduleId });
  },

  async setPin(actor: string, actorPin: string, host: string, newPin: string): Promise<Result> {
    if (backendMode === "off") return { ok: false, error: "OFF" };
    if (!/^\d{4}$/.test(newPin)) return { ok: false, error: "BAD_NEW_PIN" };
    if (backendMode === "local-dev") { const a = devAuth(actor, actorPin); return a.ok ? { ok: true } : a; }
    return rpc("gl_set_pin", { p_actor: actor, p_actor_pin: actorPin, p_host: host, p_new_pin: newPin });
  },

  async pinStatus(): Promise<PinStatus[] | null> {
    if (backendMode === "off") return null;
    if (backendMode === "local-dev") return [];
    const r = await rpc<PinStatus[]>("gl_pin_status", {});
    return Array.isArray(r) ? r : null;
  },
};

/* ---------- จำ PIN ไว้บนเครื่องนี้ (เลือกได้ตอนกรอก) ---------- */
const PIN_KEY = (host: string) => `live-schedule:pin:${host}`;
export const savedPin = {
  get: (host: string) => storage.get<string>(PIN_KEY(host)),
  set: (host: string, pin: string) => storage.set(PIN_KEY(host), pin),
  clear: (host: string) => storage.remove(PIN_KEY(host)),
};
