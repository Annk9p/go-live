"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useVisibility } from "@/lib/visibility";
import { useMobileNavMode } from "./MobileNavMode";
import { useLang } from "@/lib/i18n";
import { showScheduleShortcuts } from "@/lib/mobile-nav";

export function MobileScheduleLinks() {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const shopId = searchParams.get("id") ?? "";
  const { mode } = useMobileNavMode();
  const { shops } = useVisibility();
  const { t } = useLang();
  const shown = showScheduleShortcuts(pathname, searchParams.get("view"));
  if (mode !== "mc" || !shown) return null;
  // หน้า "ตารางไลฟ์" แบบใหม่มีตัวเลือกของตัวเองแล้ว (ตารางของฉัน / ตารางรวม · แพลตฟอร์ม)
  if (searchParams.get("classic") !== "1" && (pathname === "/schedule/team" || (pathname === "/schedule/me" && searchParams.get("view") === "all"))) return null;
  const mine = pathname === "/schedule/me" && searchParams.get("view") === "all";
  const myHref = "/schedule/me?view=all";
  return <nav className="ls-mobile-schedule-links" aria-label={t("ทางลัดตารางไลฟ์", "Schedule shortcuts")}>
    <div className="ls-mobile-schedule-links__tabs">
      <Link className={mine ? "is-active" : ""} href={myHref} aria-current={mine ? "page" : undefined}>{t("ตารางของฉัน", "My schedule")}</Link>
      <Link className={pathname === "/schedule/team" ? "is-active" : ""} href="/schedule/team" aria-current={pathname === "/schedule/team" ? "page" : undefined}>{t("ตารางรวมทีม", "Team schedule")}</Link>
    </div>
    <div className="ls-mobile-schedule-links__more">
      <Link href="/platform/shopee" className={pathname === "/platform/shopee" ? "is-active" : ""}>Shopee</Link>
      <Link href="/platform/tiktok" className={pathname === "/platform/tiktok" ? "is-active" : ""}>TikTok</Link>
      <Link href="/team/members" className={pathname === "/team/members" ? "is-active" : ""}>{t("ข้อมูลทีม", "Team")}</Link>
      <select aria-label={t("เลือกร้านค้า", "Choose shop")} value={pathname === "/shop" ? shopId : ""} onChange={(event) => { if (event.target.value) router.push(`/shop?id=${encodeURIComponent(event.target.value)}`); }}>
        <option value="">{t("ร้านค้า", "Shops")}</option>
        {shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.name}</option>)}
      </select>
    </div>
  </nav>;
}
