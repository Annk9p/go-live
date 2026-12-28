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
// - ขั้นต่ำต่อไลฟ์ รายร้าน (supabase/037 · อนุมัติ 2026-12-25): ไลฟ์จริงถึง 1 ชม. 50 นาที → ได้อย่างน้อย 150 บาท
//   ยอด × % เกินขั้นต่ำ = ได้ตาม % · ไลฟ์ไม่ถึงเวลา = ยอด × % อย่างเดียว · ร้าน EloopTH ไม่ใช้ · แอดมินแก้ได้รายร้าน
//   ค่าเริ่มต้นใช้กับรอบนอกเวลา (MC นอก ทุกรอบ + MC ใน นอกเวลา) · รอบในเวลาของ MC ใน เปิดเพิ่มได้
// - ขั้นยอดแบบแยกส่วน รายร้าน (supabase/037 · อนุมัติ 2026-12-28 · TikTok EloopTH): ยอดถึงขั้นแล้ว ส่วนที่ไม่เกินขั้นใช้ out · เฉพาะส่วนที่เกินใช้ outHigh
//   เช่น 25,000 = 20,000 × 3% + 5,000 × 4% = 800
// - ร้านที่ไม่ใช้ขั้นยอด (supabase/038 · อนุมัติ 2026-12-28 · TikTok MoovTH): ใช้ out ทั้งยอดทุกยอด · ร้านที่ไม่ได้ตั้ง = outHigh ทั้งยอด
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
  min: MinPay;
  /** วิธีคิดเมื่อยอดถึงขั้น รายร้าน (shopId → แบบ) · ไม่มี = WHOLE */
  shopTier: Record<string, TierMode>;
}

/** เมื่อยอดถึงขั้น: WHOLE = % ขั้นสูงทั้งยอด · EXCESS = % ขั้นสูงเฉพาะส่วนที่เกิน · NONE = ร้านนี้ไม่ใช้ขั้น (ตัวเลข = ค่าใน gl_settings) */
export const TIER_MODE = { WHOLE: 0, EXCESS: 1, NONE: 2 } as const;
export type TierMode = (typeof TIER_MODE)[keyof typeof TIER_MODE];

/** ค่าคอมขั้นต่ำต่อไลฟ์ (supabase/037) */
export interface MinPay {
  /** ขั้นต่ำของร้านที่ไม่ได้ตั้งแยก (บาท · 0 = ไม่มี) */
  baht: number;
  /** ไลฟ์จริงอย่างน้อยกี่นาทีจึงได้ขั้นต่ำ */
  minutes: number;
  /** ใช้กับรอบในเวลางานของ MC ใน ด้วย */
  inHours: boolean;
  /** ขั้นต่ำรายร้าน (shopId → บาท · 0 = ร้านนี้ไม่มีขั้นต่ำ) */
  shops: Record<string, number>;
}

export const DEFAULT_CONFIG: CommissionConfig = {
  bonusStart: 480, bonusEnd: 1440,
  bonus: { TIKTOK: 0.5, SHOPEE: 0 },
  rules: {
    TIKTOK: { INTERNAL: { in: 1, out: 3, outHigh: 4, tierAt: 20000 }, FREELANCE: { in: 3, out: 3, outHigh: 3, tierAt: 0 } },
    SHOPEE: { INTERNAL: { in: 1, out: 3, outHigh: 3, tierAt: 0 }, FREELANCE: { in: 3, out: 3, outHigh: 3, tierAt: 0 } },
  },
  // ก่อนรัน 037 = ไม่มีขั้นต่ำ (ค่าจริงอยู่ในฐานข้อมูล)
  min: { baht: 0, minutes: 110, inHours: false, shops: {} },
  shopTier: {},
};

/* ---------- คีย์ใน gl_settings (ตรงกับ _gl_setting_ok ใน supabase/015) ---------- */
type Kind = "rate" | "bonus" | "baht" | "clock" | "clockEnd" | "minBaht" | "minMinutes" | "flag" | "tierMode";
const RANGE: Record<Kind, { min: number; max: number; dp: number }> = {
  rate: { min: 0, max: 50, dp: 2 },
  bonus: { min: 0, max: 10, dp: 2 },
  baht: { min: 0, max: 10_000_000, dp: 0 },
  clock: { min: 0, max: 1439, dp: 0 },
  clockEnd: { min: 1, max: 1440, dp: 0 },
  minBaht: { min: 0, max: 100_000, dp: 0 },
  minMinutes: { min: 1, max: 1440, dp: 0 },
  flag: { min: 0, max: 1, dp: 0 },
  tierMode: { min: 0, max: 2, dp: 0 },
};
const p2k = (p: PlatformCode) => p.toLowerCase();
const t2k = (t: McType) => t.toLowerCase();
export const ruleKey = (p: PlatformCode, t: McType, f: keyof PlatformRule) =>
  `commission.${p2k(p)}.${t2k(t)}.${({ in: "in", out: "out", outHigh: "out_high", tierAt: "tier_at" } as const)[f]}`;
export const bonusKey = (p: PlatformCode) => `commission.${p2k(p)}.bonus`;
export const GLOBAL_KEYS = { bonusStart: "commission.bonus_start", bonusEnd: "commission.bonus_end" } as const;

export const MIN_KEYS = { baht: "commission.min.baht", minutes: "commission.min.minutes", inHours: "commission.min.in_hours" } as const;
const MIN_SHOP = "commission.min.shop.";
const TIER_SHOP = "commission.split.shop.";
export const tierShopKey = (shopId: string) => TIER_SHOP + shopId;
export const minShopKey = (shopId: string) => MIN_SHOP + shopId;

export function keyKind(key: string): Kind | null {
  if (key === MIN_KEYS.baht || /^commission\.min\.shop\.shp_(tiktok|shopee)_\S{1,80}$/.test(key)) return "minBaht";
  if (key === MIN_KEYS.minutes) return "minMinutes";
  if (key === MIN_KEYS.inHours) return "flag";
  if (/^commission\.split\.shop\.shp_(tiktok|shopee)_\S{1,80}$/.test(key)) return "tierMode";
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
    [MIN_KEYS.baht]: c.min.baht, [MIN_KEYS.minutes]: c.min.minutes, [MIN_KEYS.inHours]: c.min.inHours ? 1 : 0,
  };
  for (const [id, v] of Object.entries(c.min.shops)) out[minShopKey(id)] = v;
  for (const [id, v] of Object.entries(c.shopTier)) out[tierShopKey(id)] = v;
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
    min: {
      baht: num(MIN_KEYS.baht, D.min.baht), minutes: num(MIN_KEYS.minutes, D.min.minutes), inHours: num(MIN_KEYS.inHours, 0) === 1,
      shops: Object.fromEntries(Object.keys(raw).filter((k) => k.startsWith(MIN_SHOP) && validValue(k, Number(raw[k]))).map((k) => [k.slice(MIN_SHOP.length), Number(raw[k])])),
    },
    shopTier: Object.fromEntries(Object.keys(raw).filter((k) => k.startsWith(TIER_SHOP) && validValue(k, Number(raw[k]))).map((k) => [k.slice(TIER_SHOP.length), Number(raw[k]) as TierMode])),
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
  /** % รวมที่ใช้ (ฐาน + พิเศษ) · แบบแยกส่วน = % ของส่วนที่เกินขั้น */
  rate: number;
  baseRate: number;
  /** % พิเศษที่นับ (0 = ไม่ได้) */
  bonus: number;
  inHours: boolean;
  /** นอกเวลาและยอดถึงขั้น */
  tier: boolean;
  /** ได้ขั้นต่ำของร้าน (บาท) เพราะยอด × % ไม่ถึง · 0 = คิดตาม % */
  minPay: number;
  amount: number;
}

/** ขั้นต่ำของร้าน (บาท · 0 = ไม่มี) */
export const minBahtOf = (c: Pick<CommissionConfig, "min">, shopId: string) => c.min.shops[shopId] ?? c.min.baht;

/** ค่าคอมที่บันทึกไว้เป็นขั้นต่ำหรือไม่ (มากกว่ายอด × %) */
export const isMinPay = (r: { sales: number | null; commission?: number | null; commissionRate?: number | null }) =>
  r.sales != null && r.commission != null && r.commissionRate != null && r.commission - round2((r.sales * r.commissionRate) / 100) > 0.011;

/** ค่าคอมของรอบ · sched = วัน-เวลาทำงานของ MC ที่ไลฟ์ · bonusApproved = แอดมินอนุมัติค่าคอมพิเศษแล้ว · ยอดว่าง = null */
export function commissionFor(
  slot: { platform: PlatformCode; date: string; startTime: string; endTime: string },
  sales: number | null, type: McType, c: CommissionConfig, sched: WorkSchedule = DEFAULT_SCHEDULE, bonusApproved = false,
  /** ร้าน + นาทีที่ไลฟ์จริง (countedMinutes) · ไม่ส่ง = ไม่คิดกติการายร้าน (ขั้นต่ำ · วิธีคิดขั้นยอด) */
  live?: { shopId: string; minutes: number | null },
): CommissionResult | null {
  if (sales == null || !Number.isFinite(sales)) return null;
  const r = c.rules[slot.platform]?.[type] ?? DEFAULT_CONFIG.rules[slot.platform][type];
  const inHours = inWorkHoursFor(type, slot.date, slot.startTime, sched);
  const mode = (live && c.shopTier[live.shopId]) ?? TIER_MODE.WHOLE;
  const tier = mode !== TIER_MODE.NONE && !inHours && r.tierAt > 0 && sales >= r.tierAt;
  const baseRate = inHours ? r.in : tier ? r.outHigh : r.out;
  const bonus = bonusApproved && bonusEligible(slot, c) ? c.bonus[slot.platform] : 0;
  const rate = round2(baseRate + bonus);
  const byRate = round2((tier && mode === TIER_MODE.EXCESS ? r.tierAt * r.out + (sales - r.tierAt) * r.outHigh + sales * bonus : sales * rate) / 100);
  const floor = live && live.minutes != null && live.minutes >= c.min.minutes && (!inHours || c.min.inHours) ? minBahtOf(c, live.shopId) : 0;
  const minPay = floor > byRate ? floor : 0;
  return { rate, baseRate, bonus, inHours, tier, minPay, amount: minPay || byRate };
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
