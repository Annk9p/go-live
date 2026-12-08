// ค่าคอมมิชชัน MC — ตรรกะล้วน (ตรงกับ supabase/014-commission.sql) ใช้ได้ทั้งหน้าเว็บและเทสต์
// กติกา (อนุมัติ 2026-12-08)
// - ค่าคอม = ยอดขายของรอบ × % (รีไลฟ์ = ยอดรวม 2 รอบ)
// - แต่ละ MC มี % ในเวลา และ % นอกเวลา: ค่าเริ่มต้นตามประเภท (MC ใน / MC นอก) แล้วแอดมินแก้รายคนได้
// - ในเวลา / นอกเวลา = เวลาทำงานเดียวทั้งบริษัท (แอดมินตั้ง) · ใช้เวลาเริ่ม slot ตัดสินทั้ง slot
// - เห็นได้เฉพาะเจ้าตัว (คนที่ไลฟ์) และแอดมิน

export type McType = "INTERNAL" | "FREELANCE";
export const MC_TYPE_LABEL: Record<McType, string> = { INTERNAL: "MC ใน", FREELANCE: "MC นอก" };

/** ค่าตั้งค่ากลางของแอดมิน (gl_settings) */
export interface CommissionDefaults {
  internalIn: number;
  internalOut: number;
  freelanceIn: number;
  freelanceOut: number;
  /** เวลาทำงานของบริษัท (นาทีนับจากเที่ยงคืน) เริ่ม ≤ เวลา < จบ = ในเวลา */
  workStart: number;
  workEnd: number;
}
export const DEFAULT_COMMISSION: CommissionDefaults = { internalIn: 3, internalOut: 3, freelanceIn: 3, freelanceOut: 3, workStart: 540, workEnd: 1080 };

/** คีย์ใน gl_settings พร้อมช่วงที่ยอมรับ (ตรงกับ gl_settings_set ใน supabase/014) */
export const COMMISSION_KEYS: Record<keyof CommissionDefaults, { key: string; min: number; max: number; int: boolean }> = {
  internalIn: { key: "commission.internal_in", min: 0, max: 50, int: false },
  internalOut: { key: "commission.internal_out", min: 0, max: 50, int: false },
  freelanceIn: { key: "commission.freelance_in", min: 0, max: 50, int: false },
  freelanceOut: { key: "commission.freelance_out", min: 0, max: 50, int: false },
  workStart: { key: "commission.work_start", min: 0, max: 1439, int: true },
  workEnd: { key: "commission.work_end", min: 0, max: 1439, int: true },
};

/** ค่าของ MC รายคน (gl_mc_commission) · rate = null → ใช้ค่าเริ่มต้นตามประเภท */
export interface McRate { hostId: string; type: McType; rateIn: number | null; rateOut: number | null }
/** % ที่ใช้จริงของ MC คนหนึ่ง */
export interface EffectiveRate { type: McType; rateIn: number; rateOut: number }

/** ค่าที่รับได้: 0–50 ทศนิยมไม่เกิน 2 ตำแหน่ง */
export const validRate = (n: number) => Number.isFinite(n) && n >= 0 && n <= 50 && Math.abs(Math.round(n * 100) - n * 100) < 1e-6;
export function validSetting(name: keyof CommissionDefaults, n: number) {
  const d = COMMISSION_KEYS[name];
  return Number.isFinite(n) && n >= d.min && n <= d.max && (d.int ? Number.isInteger(n) : validRate(n));
}

export function toCommissionDefaults(raw: Record<string, unknown>): CommissionDefaults {
  const out = { ...DEFAULT_COMMISSION };
  for (const k of Object.keys(COMMISSION_KEYS) as (keyof CommissionDefaults)[]) {
    const v = Number(raw[COMMISSION_KEYS[k].key]);
    if (raw[COMMISSION_KEYS[k].key] != null && validSetting(k, v)) out[k] = v;
  }
  return out;
}

export function effectiveRate(row: Pick<McRate, "type" | "rateIn" | "rateOut"> | null | undefined, d: CommissionDefaults): EffectiveRate {
  const type: McType = row?.type === "FREELANCE" ? "FREELANCE" : "INTERNAL";
  const defIn = type === "FREELANCE" ? d.freelanceIn : d.internalIn;
  const defOut = type === "FREELANCE" ? d.freelanceOut : d.internalOut;
  return { type, rateIn: row?.rateIn ?? defIn, rateOut: row?.rateOut ?? defOut };
}

const toMin = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return (h || 0) * 60 + (m || 0); };

/** ในเวลาทำงานหรือไม่ (ดูเฉพาะเวลาเริ่ม slot) · รองรับเวลาทำงานข้ามเที่ยงคืน เช่น 22:00–06:00 */
export function isInHours(startTime: string, d: Pick<CommissionDefaults, "workStart" | "workEnd">) {
  const t = toMin(startTime), a = d.workStart, b = d.workEnd;
  if (a === b) return true; // ตั้งเริ่ม = จบ → ถือว่าในเวลาตลอดวัน
  return a < b ? t >= a && t < b : t >= a || t < b;
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface CommissionResult { rate: number; inHours: boolean; amount: number }

/** ค่าคอมของรอบ · ยอดขายว่าง = null */
export function commissionFor(startTime: string, sales: number | null, rate: EffectiveRate, d: CommissionDefaults): CommissionResult | null {
  if (sales == null || !Number.isFinite(sales)) return null;
  const inHours = isInHours(startTime, d);
  const r = inHours ? rate.rateIn : rate.rateOut;
  return { rate: r, inHours, amount: round2((sales * r) / 100) };
}

export const fmtRate = (n: number) => `${n.toLocaleString("th-TH", { maximumFractionDigits: 2 })}%`;
export const fmtClock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
export const parseClock = (hhmm: string) => (/^\d{1,2}:\d{2}$/.test(hhmm) ? toMin(hhmm) : NaN);
