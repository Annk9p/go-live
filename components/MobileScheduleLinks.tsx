"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useVisibility } from "@/lib/visibility";
import { useMobileNavMode } from "./MobileNavMode";
import { useLang } from "@/lib/i18n";
import { showScheduleShortcuts } from "@/lib/mobile-nav";
import { useStore } from "@/lib/store";

export function MobileScheduleLinks() {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const shopId = searchParams.get("id") ?? "";
  const { mode } = useMobileNavMode();
  const { shops } = useVisibility();
  const { me } = useStore();
  const { t } = useLang();
  const shown = showScheduleShortcuts(pathname);
  if (mode !== "mc" || !shown) return null;
  const mine = pathname === "/schedule/team" && searchParams.get("host") === me.id;
  const myHref = `/schedule/team?host=${encodeURIComponent(me.id)}`;
  return <nav className="ls-mobile-schedule-links" aria-label={t("ทางลัดตารางไลฟ์", "Schedule shortcuts")}>
    <div className="ls-mobile-schedule-links__tabs">
      <Link className={mine ? "is-active" : ""} href={myHref} aria-current={mine ? "page" : undefined}>{t("ตารางของฉัน", "My schedule")}</Link>
      <Link className={pathname === "/schedule/team" && !mine ? "is-active" : ""} href="/schedule/team" aria-current={pathname === "/schedule/team" && !mine ? "page" : undefined}>{t("ตารางรวมทีม", "Team schedule")}</Link>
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
