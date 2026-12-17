// สิทธิ์แอดมินรายหมวด (supabase/034) — แอดมินหลัก (Master) ได้ทุกหมวด · แอดมินรอง (Sub) ตามที่ Master ตั้ง
// ฝั่งแอปใช้ซ่อน/ปิดปุ่มเท่านั้น · ฐานข้อมูลตรวจสิทธิ์ซ้ำทุกครั้งด้วย _gl_can (ตรรกะเดียวกับ canDo ด้านล่าง)
// ยังไม่ได้รัน 034 = ไม่มี admin_level → แอดมินทุกคนได้ทุกหมวดเหมือนเดิม

export type AdminModule = "schedule" | "live_reports" | "users" | "shops" | "settings" | "commission" | "announcements" | "feedback" | "audit";
export type PermLevel = "none" | "view" | "manage";
export type AdminLevel = "MASTER" | "SUB";
export type AdminPerms = Partial<Record<AdminModule, PermLevel>>;

export const ADMIN_MODULES: { id: AdminModule; label: string; desc: string }[] = [
  { id: "schedule", label: "ตารางไลฟ์", desc: "จัดตาราง · ซิงก์ชีต · หมายเหตุ/แคมเปญบนตาราง" },
  { id: "live_reports", label: "ผลไลฟ์", desc: "จัดการผลไลฟ์ · เตือน MC · บันทึกแทน · ขาดไลฟ์" },
  { id: "users", label: "พนักงาน/บัญชี", desc: "บัญชีพนักงาน · คำขอสร้างบัญชี · สี/แพลตฟอร์มของ MC" },
  { id: "shops", label: "ร้านค้า", desc: "ซ่อน/แสดงร้านให้ MC" },
  { id: "settings", label: "ตั้งค่าระบบ", desc: "กติกาไลฟ์ · วันหยุด · การแสดงผล" },
  { id: "commission", label: "ค่าคอมมิชชัน", desc: "อัตราค่าคอม · ประเภท MC · เวลาทำงาน · อนุมัติโบนัส" },
  { id: "announcements", label: "ประกาศ", desc: "สร้าง/แก้ไขประกาศ · ดูจำนวนคนรับทราบ" },
  { id: "feedback", label: "แจ้งปัญหา", desc: "ดูและตอบเรื่องที่พนักงานแจ้ง" },
  { id: "audit", label: "ประวัติการแก้ไข", desc: "ดูประวัติการแก้ไขของแอดมินทุกคน" },
];
export const PERM_LABEL: Record<PermLevel, string> = { none: "ไม่เห็น", view: "ดูได้", manage: "จัดการได้" };

interface PermUser { role: "ADMIN" | "EMPLOYEE"; active?: boolean; admin_level?: AdminLevel | null; admin_perms?: AdminPerms | null }

/** ตรงกับ public._gl_can: แอดมินที่ใช้งานอยู่ + (Master หรือ ระดับในหมวด ≥ ที่ต้องการ) · ไม่ได้ตั้งหมวด = จัดการได้ */
export function canDo(u: PermUser | null | undefined, module: AdminModule, need: "view" | "manage" = "view"): boolean {
  if (!u || u.role !== "ADMIN" || u.active === false) return false;
  if (u.admin_level === "MASTER") return true;
  const lv = u.admin_perms?.[module] ?? "manage";
  return lv === "manage" || (lv === "view" && need === "view");
}

export const isMasterUser = (u: PermUser | null | undefined) => !!u && u.role === "ADMIN" && u.active !== false && u.admin_level === "MASTER";

/** ระดับที่ใช้จริงของหมวด (Master = จัดการได้ทุกหมวด) */
export const levelOf = (u: PermUser | null | undefined, module: AdminModule): PermLevel =>
  canDo(u, module, "manage") ? "manage" : canDo(u, module, "view") ? "view" : "none";

/** ข้อความสรุปสิทธิ์สั้น ๆ ของแอดมินรอง เช่น "จัดการได้ 5 · ดูได้ 2 · ไม่เห็น 2" */
export function permSummary(perms: AdminPerms | null | undefined): string {
  const n = { manage: 0, view: 0, none: 0 };
  for (const m of ADMIN_MODULES) n[perms?.[m.id] ?? "manage"]++;
  if (n.manage === ADMIN_MODULES.length) return "จัดการได้ทุกหมวด";
  return (["manage", "view", "none"] as const).filter((k) => n[k]).map((k) => `${PERM_LABEL[k]} ${n[k]}`).join(" · ");
}

/** ส่งเฉพาะหมวดที่รู้จัก · ระดับที่ไม่ถูกต้องตัดทิ้ง (ฐานข้อมูลตรวจซ้ำ) */
export function cleanPerms(p: AdminPerms): AdminPerms {
  const out: AdminPerms = {};
  for (const m of ADMIN_MODULES) { const v = p[m.id]; if (v === "none" || v === "view" || v === "manage") out[m.id] = v; }
  return out;
}

/** แท็บในหน้าตั้งค่าระบบ → หมวดสิทธิ์ */
export const SETTINGS_TAB_MODULE = {
  sync: "schedule", visibility: "settings", display: "settings", rules: "settings", holidays: "settings", commission: "commission", history: "audit",
} as const satisfies Record<string, AdminModule>;
