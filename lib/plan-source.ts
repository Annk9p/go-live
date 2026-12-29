// ตารางของแต่ละเดือน + Platform มาจากไหน: Google Sheets หรือจัดในแอป (supabase/020 + 039)
// - เลือกเองรายแท็บได้ที่ นำเข้าข้อมูล → Google Sheets (sources) · ที่เลือกไว้ใช้ก่อนเสมอ
// - ยังไม่ได้เลือก = ตามค่าเดิม "ทำในแอปตั้งแต่เดือน" (appFrom)
// กติกาเดียวกับ public._gl_is_app ในฐานข้อมูล
import type { PlatformCode } from "./types.ts";

export type PlanSource = "SHEET" | "APP";
export interface PlanSourceConfig {
  /** เดือนแรกที่ทำในแอป · null = ยังไม่ได้รัน supabase/020 (ใช้ชีตทุกเดือน) */
  appFrom: string | null;
  /** key = `${platform}|${YYYY-MM}` · null = ยังไม่ได้รัน supabase/039 */
  sources?: Record<string, PlanSource> | null;
}
export const sourceKey = (platform: PlatformCode, month: string) => `${platform}|${month}`;
export function isAppScope(cfg: PlanSourceConfig | null | undefined, platform: PlatformCode, month: string): boolean {
  if (!cfg?.appFrom) return false;
  const picked = cfg.sources?.[sourceKey(platform, month)];
  return picked ? picked === "APP" : month >= cfg.appFrom;
}
