// แพลตฟอร์มที่ MC ไลฟ์ (supabase/023) — ใช้กรองการแสดงผลฝั่ง MC เท่านั้น ไม่เปลี่ยนสิทธิ์/กฎการจอง/ค่าคอม
import type { PlatformCode } from "./types";

export const ALL_PLATFORMS: readonly PlatformCode[] = ["SHOPEE", "TIKTOK"];

/** ค่าที่เก็บ → รายการที่เปิด · ว่าง/ไม่ถูกต้อง = ทั้ง 2 แพลตฟอร์ม */
export function enabledPlatforms(saved?: readonly string[] | null): PlatformCode[] {
  const ok = ALL_PLATFORMS.filter((p) => saved?.includes(p));
  return ok.length ? ok : [...ALL_PLATFORMS];
}

/** สลับเปิด/ปิดหนึ่งแพลตฟอร์ม · ต้องเหลืออย่างน้อย 1 (ปิดตัวสุดท้ายไม่ได้ → คืน null) */
export function togglePlatform(current: readonly PlatformCode[], p: PlatformCode): PlatformCode[] | null {
  const next = current.includes(p) ? current.filter((x) => x !== p) : ALL_PLATFORMS.filter((x) => x === p || current.includes(x));
  return next.length ? next : null;
}

/** MC เห็นรอบนี้ไหม: รอบของตัวเองเห็นเสมอ · รอบคนอื่นเห็นเฉพาะแพลตฟอร์มที่เปิด */
export const showsSlot = (platforms: readonly PlatformCode[], meId: string, s: { hostId: string; platform: PlatformCode }) =>
  s.hostId === meId || platforms.includes(s.platform);
