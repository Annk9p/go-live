// วันหยุดพิเศษ (supabase/019-holidays.sql) — แอดมินตั้งวันหยุดนอกเหนือจากวันทำงานปกติ (จ–ศ / จ–ส) ตรรกะล้วน ใช้ได้ทั้งหน้าเว็บและเทสต์
// - หนึ่งรายการ = ช่วงวันที่ (1–31 วัน) + ชื่อ + ใช้กับ MC ทุกคน (hostIds ว่าง) หรือเฉพาะบางคน
// - รอบที่เริ่มในวันหยุดของ MC คนที่ไลฟ์ = นอกเวลา (กติกาเดิม: วันหยุด = นอกเวลา) · อัตรา % ไม่เปลี่ยน
// - MC เห็นเฉพาะวันหยุดที่ใช้กับตัวเอง · แอดมินเห็นทั้งหมด
import { addDays, dayIndex } from "./time.ts";

export interface Holiday {
  id: string;
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD (รวมวันนี้)
  name: string;
  /** ว่าง = MC ทุกคน */
  hostIds: string[];
}

export const MAX_HOLIDAY_DAYS = 31;
export const HOLIDAY_NAME_MAX = 60;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const holidayDays = (h: Pick<Holiday, "from" | "to">) => dayIndex(h.to) - dayIndex(h.from) + 1;

/** ค่าที่แอดมินกรอกถูกต้องไหม (ตรงกับ constraint ใน supabase/019) */
export const validHoliday = (h: Omit<Holiday, "id">) =>
  DATE_RE.test(h.from) && DATE_RE.test(h.to) && h.from <= h.to && holidayDays(h) <= MAX_HOLIDAY_DAYS
  && h.name.trim().length >= 1 && h.name.trim().length <= HOLIDAY_NAME_MAX && h.hostIds.length <= 500;

export const appliesTo = (h: Holiday, hostId: string) => h.hostIds.length === 0 || h.hostIds.includes(hostId);

/** วันหยุดของ MC คนนี้ (วันที่ → ชื่อ) · hostId ว่าง = เฉพาะวันหยุดของทุกคน */
export function holidayDates(list: readonly Holiday[], hostId?: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const h of list) {
    if (hostId ? !appliesTo(h, hostId) : h.hostIds.length > 0) continue;
    for (let d = h.from, i = 0; d <= h.to && i < MAX_HOLIDAY_DAYS; d = addDays(d, 1), i++) if (!out.has(d)) out.set(d, h.name);
  }
  return out;
}

/* ---------- แถวจากฐานข้อมูล ---------- */
export interface HolidayRow { id: number | string; date_from: string; date_to: string; name: string; host_ids: string[] | null }
export const holidayFromRow = (r: HolidayRow): Holiday => ({ id: String(r.id), from: r.date_from, to: r.date_to, name: r.name, hostIds: r.host_ids ?? [] });
