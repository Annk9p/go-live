// ค่าคอมมิชชัน MC — ตรรกะล้วน (ตรงกับ supabase/015-commission-platform.sql) ใช้ได้ทั้งหน้าเว็บและเทสต์
// กติกา (อนุมัติ 2026-12-08)
// - ค่าคอม = ยอดขายของรอบ × % (รีไลฟ์ = ยอดรวม 2 รอบ) · ปัดทศนิยม 2 ตำแหน่ง
// - % แยกตามแพลตฟอร์ม × ประเภท MC (MC ใน = พนักงาน / MC นอก = ฟรีแลนซ์) · แอดมินแก้ได้ · รายคนเลือกแค่ประเภท
// - ในเวลา / นอกเวลา = ตามวัน-เวลาทำงานของ MC คนที่ไลฟ์ (ตั้งรายคน: จ–ศ หรือ จ–ส · ค่าเริ่มต้น 08:00–16:00)
//   ในเวลา = วันทำงาน และ เริ่ม ≤ เวลาเริ่ม slot < เลิก · นอกนั้น (วันหยุด / ก่อนเริ่ม / ตั้งแต่เวลาเลิก) = นอกเวลา
//   ใช้วันและเวลาเริ่ม slot ตัดสินทั้ง slot
//   วันหยุดพิเศษที่แอดมินตั้ง (supabase/019) = วันหยุด → นอกเวลา
// - นอกเวลามีขั้นยอดได้: ยอดตั้งแต่ tierAt ขึ้นไป ใช้ outHigh ทั้งยอด (tierAt = 0 = ไม่มีขั้น)
//   ค่าเริ่มต้น TikTok MC ใน: ในเวลา 1% · นอกเวลา 3% · ยอด ≥ 20,000 = 4% · MC นอก 3% ทุกช่วง
//   Shopee MC ใน: ในเวลา 1% · นอกเวลา 3% · MC นอก 3% ทุกช่วง
// - ค่าคอมพิเศษ (TikTok +0.5%): MC ที่ลงชื่อแทน slot ที่ถูกยกเลิก · ทั้ง MC ใน และ MC นอก
//   เฉพาะ slot ที่อยู่ในช่วง 08:00–00:00 ทั้ง slot · MC ติ๊กขอตอนบันทึก → แอดมินอนุมัติแล้วจึงนับ
// - เห็นได้เฉพาะเจ้าตัว (คนที่ไลฟ์) และแอดมิน
import type { PlatformCode } from "./types.ts";

export type McType = "INTERNAL" | "FREELANCE";
export const MC_TYPES: McType[] = ["INTERNAL", "FREELANCE"];
export const MC_TYPE_LABEL: Record<McType, string> = { INTERNAL: "MC ใน", FREELANCE: "MC นอก" };
export const COMMISSION_PLATFORMS: PlatformCode[] = ["TIKTOK", "SHOPEE"];

export interface PlatformRule {
  /** % ในเวลา */
  in: number;
  /** % นอกเวลา */
  out: number;
  /** % นอกเวลาเมื่อยอดถึงขั้น */
  outHigh: number;
  /** ยอดขั้น (บาท) · 0 = ไม่มีขั้น */
  tierAt: number;
}

/* ---------- วัน-เวลาทำงานรายคน (ตรงกับ supabase/016-mc-work-schedule.sql) ---------- */
export type WorkDays = "MON_FRI" | "MON_SAT";
export const WORK_DAYS: WorkDays[] = ["MON_FRI", "MON_SAT"];
export const WORK_DAYS_LABEL: Record<WorkDays, string> = { MON_FRI: "จันทร์–ศุกร์", MON_SAT: "จันทร์–เสาร์" };
export const WORK_DAYS_SHORT: Record<WorkDays, string> = { MON_FRI: "จ–ศ", MON_SAT: "จ–ส" };

export interface WorkSchedule {
  days: WorkDays;
  /** นาทีนับจากเที่ยงคืน · เริ่ม ≤ เวลาเริ่ม slot < เลิก = ในเวลา */
  start: number;
  end: number;
  /** วันหยุดพิเศษของ MC คนนี้ (supabase/019 · วันที่ → ชื่อ) — วันนี้ = นอกเวลา */
  off?: ReadonlyMap<string, string>;
}
export const DEFAULT_SCHEDULE: WorkSchedule = { days: "MON_FRI", start: 480, end: 960 };

/** ค่าที่แอดมินตั้งถูกต้องไหม (เริ่ม 00:00–23:59 · เลิก 00:01–24:00 · เริ่มก่อนเลิก) */
export const validSchedule = (s: WorkSchedule) =>
  WORK_DAYS.includes(s.days) && Number.isInteger(s.start) && Number.isInteger(s.end) && s.start >= 0 && s.end <= 1440 && s.start < s.end;

export interface CommissionConfig {
  /** ช่วงที่ได้ค่าคอมพิเศษ (slot ต้องอยู่ในช่วงทั้ง slot) · bonusEnd 1440 = เที่ยงคืน */
  bonusStart: number;
  bonusEnd: number;
  /** % ค่าคอมพิเศษต่อแพลตฟอร์ม (0 = ไม่มี) */
  bonus: Record<PlatformCode, number>;
  rules: Record<PlatformCode, Record<McType, PlatformRule>>;
}

export const DEFAULT_CONFIG: CommissionConfig = {
  bonusStart: 480, bonusEnd: 1440,
  bonus: { TIKTOK: 0.5, SHOPEE: 0 },
  rules: {
    TIKTOK: { INTERNAL: { in: 1, out: 3, outHigh: 4, tierAt: 20000 }, FREELANCE: { in: 3, out: 3, outHigh: 3, tierAt: 0 } },
    SHOPEE: { INTERNAL: { in: 1, out: 3, outHigh: 3, tierAt: 0 }, FREELANCE: { in: 3, out: 3, outHigh: 3, tierAt: 0 } },
  },
};

/* ---------- คีย์ใน gl_settings (ตรงกับ _gl_setting_ok ใน supabase/015) ---------- */
type Kind = "rate" | "bonus" | "baht" | "clock" | "clockEnd";
const RANGE: Record<Kind, { min: number; max: number; dp: number }> = {
  rate: { min: 0, max: 50, dp: 2 },
  bonus: { min: 0, max: 10, dp: 2 },
  baht: { min: 0, max: 10_000_000, dp: 0 },
  clock: { min: 0, max: 1439, dp: 0 },
  clockEnd: { min: 1, max: 1440, dp: 0 },
};
const p2k = (p: PlatformCode) => p.toLowerCase();
const t2k = (t: McType) => t.toLowerCase();
export const ruleKey = (p: PlatformCode, t: McType, f: keyof PlatformRule) =>
  `commission.${p2k(p)}.${t2k(t)}.${({ in: "in", out: "out", outHigh: "out_high", tierAt: "tier_at" } as const)[f]}`;
export const bonusKey = (p: PlatformCode) => `commission.${p2k(p)}.bonus`;
export const GLOBAL_KEYS = { bonusStart: "commission.bonus_start", bonusEnd: "commission.bonus_end" } as const;

export function keyKind(key: string): Kind | null {
  if (key === GLOBAL_KEYS.bonusStart) return "clock";
  if (key === GLOBAL_KEYS.bonusEnd) return "clockEnd";
  const m = /^commission\.(tiktok|shopee)\.(?:(internal|freelance)\.(in|out|out_high|tier_at)|bonus)$/.exec(key);
  if (!m) return null;
  if (!m[2]) return "bonus";
  return m[3] === "tier_at" ? "baht" : "rate";
}

/** ค่าที่แอดมินกรอกถูกต้องไหม (ช่วง + จำนวนทศนิยม) */
export function validValue(key: string, n: number) {
  const k = keyKind(key);
  if (!k || !Number.isFinite(n)) return false;
  const r = RANGE[k], f = 10 ** r.dp;
  return n >= r.min && n <= r.max && Math.abs(Math.round(n * f) - n * f) < 1e-6;
}

/** config → { key: value } สำหรับบันทึก */
export function configToSettings(c: CommissionConfig): Record<string, number> {
  const out: Record<string, number> = {
    [GLOBAL_KEYS.bonusStart]: c.bonusStart, [GLOBAL_KEYS.bonusEnd]: c.bonusEnd,
  };
  for (const p of COMMISSION_PLATFORMS) {
    out[bonusKey(p)] = c.bonus[p];
    for (const t of MC_TYPES) for (const f of ["in", "out", "outHigh", "tierAt"] as const) out[ruleKey(p, t, f)] = c.rules[p][t][f];
  }
  return out;
}

/** { key: value } จากฐานข้อมูล → config · ค่าที่ไม่มี/ผิด = ค่าเริ่มต้น */
export function toConfig(raw: Record<string, unknown>): CommissionConfig {
  const num = (k: string, d: number) => { const v = raw[k] == null ? NaN : Number(raw[k]); return validValue(k, v) ? v : d; };
  const D = DEFAULT_CONFIG;
  const rules = {} as CommissionConfig["rules"];
  const bonus = {} as CommissionConfig["bonus"];
  for (const p of COMMISSION_PLATFORMS) {
    bonus[p] = num(bonusKey(p), D.bonus[p]);
    rules[p] = {} as Record<McType, PlatformRule>;
    for (const t of MC_TYPES) {
      const d = D.rules[p][t];
      rules[p][t] = { in: num(ruleKey(p, t, "in"), d.in), out: num(ruleKey(p, t, "out"), d.out), outHigh: num(ruleKey(p, t, "outHigh"), d.outHigh), tierAt: num(ruleKey(p, t, "tierAt"), d.tierAt) };
    }
  }
  return {
    bonusStart: num(GLOBAL_KEYS.bonusStart, D.bonusStart), bonusEnd: num(GLOBAL_KEYS.bonusEnd, D.bonusEnd),
    bonus, rules,
  };
}

/* ---------- คำนวณ ---------- */
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return (h || 0) * 60 + (m || 0); };

/** วันในสัปดาห์ของ "YYYY-MM-DD" (0 = อาทิตย์ … 6 = เสาร์) */
export const weekday = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
};
export const isWorkDay = (date: string, days: WorkDays) => {
  const w = weekday(date);
  return w >= 1 && w <= (days === "MON_SAT" ? 6 : 5);
};

export type WorkHoursReason = "IN" | "DAY_OFF" | "HOLIDAY" | "BEFORE" | "AFTER";
/** เหตุที่ slot อยู่ใน/นอกเวลาทำงานของ MC (ดูวันและเวลาเริ่ม slot) · วันหยุดพิเศษที่แอดมินตั้ง = นอกเวลา */
export function workHoursReason(date: string, startTime: string, s: WorkSchedule): WorkHoursReason {
  if (!isWorkDay(date, s.days)) return "DAY_OFF";
  if (s.off?.has(date)) return "HOLIDAY";
  const t = toMin(startTime);
  if (t < s.start) return "BEFORE";
  if (t >= s.end) return "AFTER";
  return "IN";
}
export const WORK_REASON_LABEL: Record<WorkHoursReason, string> = { IN: "ในเวลางาน", DAY_OFF: "วันหยุด", HOLIDAY: "วันหยุดพิเศษ", BEFORE: "ก่อนเวลางาน", AFTER: "หลังเวลางาน" };
/** ในเวลาทำงานของ MC หรือไม่ */
export const isInWorkHours = (date: string, startTime: string, s: WorkSchedule) => workHoursReason(date, startTime, s) === "IN";
/** ในเวลา/นอกเวลาสำหรับค่าคอม: นับ "ในเวลา" เฉพาะ MC ใน ตามวัน-เวลางานของคนนั้น · MC นอก = นอกเวลาทุกรอบ (supabase/029) */
export const inWorkHoursFor = (type: McType, date: string, startTime: string, s: WorkSchedule) =>
  type === "INTERNAL" && isInWorkHours(date, startTime, s);

/** slot อยู่ในช่วงค่าคอมพิเศษทั้ง slot หรือไม่ (เช่น 08:00–00:00) */
export function inBonusWindow(startTime: string, endTime: string, c: Pick<CommissionConfig, "bonusStart" | "bonusEnd">) {
  const s = toMin(startTime);
  let e = toMin(endTime);
  if (e <= s) e += 1440;
  return s >= c.bonusStart && e <= c.bonusEnd;
}

/** slot นี้ขอค่าคอมพิเศษได้ไหม (แพลตฟอร์มมีโบนัส + อยู่ในช่วงเวลา) */
export const bonusEligible = (slot: { platform: PlatformCode; startTime: string; endTime: string }, c: CommissionConfig) =>
  (c.bonus[slot.platform] ?? 0) > 0 && inBonusWindow(slot.startTime, slot.endTime, c);

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface CommissionResult {
  /** % รวมที่ใช้ (ฐาน + พิเศษ) */
  rate: number;
  baseRate: number;
  /** % พิเศษที่นับ (0 = ไม่ได้) */
  bonus: number;
  inHours: boolean;
  /** นอกเวลาและยอดถึงขั้น */
  tier: boolean;
  amount: number;
}

/** ค่าคอมของรอบ · sched = วัน-เวลาทำงานของ MC ที่ไลฟ์ · bonusApproved = แอดมินอนุมัติค่าคอมพิเศษแล้ว · ยอดว่าง = null */
export function commissionFor(
  slot: { platform: PlatformCode; date: string; startTime: string; endTime: string },
  sales: number | null, type: McType, c: CommissionConfig, sched: WorkSchedule = DEFAULT_SCHEDULE, bonusApproved = false,
): CommissionResult | null {
  if (sales == null || !Number.isFinite(sales)) return null;
  const r = c.rules[slot.platform]?.[type] ?? DEFAULT_CONFIG.rules[slot.platform][type];
  const inHours = inWorkHoursFor(type, slot.date, slot.startTime, sched);
  const tier = !inHours && r.tierAt > 0 && sales >= r.tierAt;
  const baseRate = inHours ? r.in : tier ? r.outHigh : r.out;
  const bonus = bonusApproved && bonusEligible(slot, c) ? c.bonus[slot.platform] : 0;
  const rate = round2(baseRate + bonus);
  return { rate, baseRate, bonus, inHours, tier, amount: round2((sales * rate) / 100) };
}

export type BonusStatus = "PENDING" | "APPROVED" | "REJECTED";
export const BONUS_LABEL: Record<BonusStatus, string> = { PENDING: "รออนุมัติ", APPROVED: "อนุมัติแล้ว", REJECTED: "ไม่อนุมัติ" };

export const fmtRate = (n: number) => `${n.toLocaleString("th-TH", { maximumFractionDigits: 2 })}%`;
export const fmtClock = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
/** "HH:MM" → นาที · end = true: "00:00" = 1440 (เที่ยงคืน) */
export const parseClock = (hhmm: string, end = false) => {
  if (!/^\d{1,2}:\d{2}$/.test(hhmm)) return NaN;
  const m = toMin(hhmm);
  return end && m === 0 ? 1440 : m;
};
