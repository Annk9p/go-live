"use client";
// โครงแอป: Sidebar (โลโก้ + เมนู) ด้านซ้าย · Header (Breadcrumb + การแจ้งเตือน + เมนูโปรไฟล์) · เนื้อหา
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { StoreProvider, useStore } from "@/lib/store";
import { useVisibility } from "@/lib/visibility";
import { useNotifications, type NotiTone } from "@/lib/notifications";
import { PendingPopup } from "./PendingPopup";
import { SignupNotice } from "./SignupRequests";
import { PushSettings } from "./PushSettings";
import { createPortal } from "react-dom";
import { PLATFORMS, platformByCode, platformBySlug, type PlatformCode } from "@/lib/types";
import { storage } from "@/lib/storage";
import { todayBangkok } from "@/lib/time";
import { Avatar, AvatarSourceCtx, Button, Modal, PlatformMark, ToastProvider, useToast } from "./ui";
import { AvatarEditor } from "./AvatarEditor";
import { FeedbackProvider, useFeedback } from "./Feedback";
import { AuthProvider, ChangePasswordForm, useAuth } from "./Auth";
import { AutoSync } from "./AutoSync";
import { LangProvider, LangToggle, fmtAgoIn, fmtLongIn, fmtTsIn, useLang } from "@/lib/i18n";
import { backend, errorText } from "@/lib/backend";
import type { PublishedData } from "@/lib/published";
import { DEFAULT_SHEET_ID, readSheet, sheetIdFromUrl } from "@/lib/sheet-sync";
import { EyeIcon } from "./LiveReport";
import { MobileNavModeProvider, useMobileNavMode } from "./MobileNavMode";
import { HomeOutline, CalendarDaysOutline, ChartOutline, MegaphoneOutline, UserRoundOutline } from "./MobileNavIcons";
import { activeMcTab, showPersonalSummary } from "@/lib/mobile-nav";
import { MobileScheduleLinks } from "./MobileScheduleLinks";
import appIcon from "@/assets/go-live-icon.png";
import {
  BarChart, Bell, Calendar, Check, CheckCircle, CheckDouble, ChevronDown, Cog, Error as ErrorIcon, File, Grid, Group,
  Home as HomeIcon, Import, InfoCircle, Menu, Moon, Refresh, Shield, Store as StoreIcon, Sun, User, X,
} from "./icons";

export function AppShell({ children }: { children: ReactNode }) {
  // ต้องล็อกอินก่อนเห็นข้อมูลใด ๆ · เปลี่ยนบัญชี = สร้าง Store ใหม่ทั้งหมด (key)
  return (
    <LangProvider>
    <ToastProvider>
      <AuthProvider>
        {(user) => (
          <StoreProvider key={user.username} user={user}>
            <MobileNavModeProvider><Shell>{children}</Shell></MobileNavModeProvider>
          </StoreProvider>
        )}
      </AuthProvider>
    </ToastProvider>
    </LangProvider>
  );
}

/**
 * ใส่ป้ายหัวคอลัมน์ (data-label) ให้ทุกช่องของตาราง .ox-table--data อัตโนมัติ
 * เพื่อให้บนมือถือแสดงแต่ละแถวเป็นการ์ด (CSS อ่าน attr(data-label)) โดยไม่ต้องแก้ทุกหน้า
 */
function useTableCardLabels() {
  useEffect(() => {
    const main = document.getElementById("main");
    if (!main) return;
    let raf = 0;
    const label = () => {
      raf = 0;
      main.querySelectorAll<HTMLTableElement>("table.ox-table--data").forEach((t) => {
        const heads = [...t.querySelectorAll("thead th")].map((th) => th.textContent?.trim() ?? "");
        t.querySelectorAll<HTMLTableRowElement>("tbody tr").forEach((tr) => {
          let i = 0;
          for (const td of [...tr.cells]) {
            const want = td.colSpan > 1 ? "" : heads[i] ?? "";
            if (td.getAttribute("data-label") !== want) td.setAttribute("data-label", want);
            i += td.colSpan || 1;
          }
        });
      });
    };
    label();
    // ตาราง/แถวเปลี่ยน (เปลี่ยนหน้า กรอง โหลดข้อมูล) → ใส่ป้ายใหม่ · ฟังเฉพาะ childList จึงไม่วนลูปจาก setAttribute
    const mo = new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(label); });
    mo.observe(main, { childList: true, subtree: true, characterData: true });
    return () => { mo.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, []);
}

function Shell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  useTableCardLabels();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open]);
  const { avatarOf } = useStore();
  return (
    <AvatarSourceCtx.Provider value={avatarOf}>
    <FeedbackProvider>
    <div className="ox-app ls-app">
      <Suspense fallback={<aside className="ls-sidebar" />}><Sidebar open={open} onClose={() => setOpen(false)} /></Suspense>
      <div className={`ls-mask${open ? " is-open" : ""}`} onClick={() => setOpen(false)} aria-hidden />
      <div className="ls-content">
        <Suspense fallback={<header className="ls-header" />}><Header onMenu={() => setOpen((v) => !v)} open={open} /></Suspense>
        <main className="ox-main" id="main">
          <div className="ox-main__inner ls-main-inner"><Suspense fallback={null}><MobileScheduleLinks /></Suspense>{children}</div>
        </main>
      </div>
      <Suspense fallback={null}><BottomNav menuOpen={open} onMenu={() => setOpen((v) => !v)} /></Suspense>
      <AutoSync />
      <PullToRefresh />
      <Suspense fallback={null}><PendingPopup /></Suspense>
      <Suspense fallback={null}><SignupNotice /></Suspense>
    </div>
    </FeedbackProvider>
    </AvatarSourceCtx.Provider>
  );
}

/* ================= แถบเมนูล่าง (มือถือ) ================= */
/** MC ใช้ 5 เมนูหลัก; โหมดแอดมินและพนักงานที่ไม่ใช่ MC คงเมนูเดิม */
function BottomNav({ menuOpen, onMenu }: { menuOpen: boolean; onMenu: () => void }) {
  const pathname = usePathname();
  const { mode } = useMobileNavMode();
  const searchParams = useSearchParams();
  const shopId = searchParams.get("id");
  const { shopsById, isAdmin } = useStore();
  const { t } = useLang();
  const shopPf = pathname === "/shop" && shopId ? shopsById.get(shopId)?.platform : undefined;
  if (mode === "mc") {
    const current = activeMcTab(pathname, searchParams.get("view"));
    const mcItems: { key: NonNullable<typeof current>; href: string; label: string; icon: ReactNode; badge?: number }[] = [
      { key: "home", href: "/schedule/me", label: t("หน้าแรก", "Home"), icon: <HomeOutline /> },
      { key: "schedule", href: "/schedule/team", label: t("ตารางไลฟ์", "Schedule"), icon: <CalendarDaysOutline /> },
      { key: "performance", href: "/team/summary?view=me", label: t("ผลงาน", "Performance"), icon: <ChartOutline /> },
      { key: "announcements", href: "/announcements", label: t("ประกาศ", "Announcements"), icon: <MegaphoneOutline /> },
      { key: "profile", href: "/profile", label: t("โปรไฟล์", "Profile"), icon: <UserRoundOutline /> },
    ];
    return <nav className="ls-tabbar ls-tabbar--mc" aria-label={t("เมนูหลัก (มือถือ)", "Main menu (mobile)")}>
      {mcItems.map((item) => <Link key={item.key} href={item.href} className={`ls-tabbar__item${current === item.key ? " is-active" : ""}`} aria-current={current === item.key ? "page" : undefined}>
        <span className="ls-tabbar__icon">{item.icon}{item.badge != null && item.badge > 0 && <span className="ls-tabbar__badge">{item.badge > 9 ? "9+" : item.badge}</span>}</span>
        <span>{item.label}</span>
      </Link>)}
    </nav>;
  }
  const items: { href: string; label: string; icon: ReactNode; active: boolean }[] = [
    isAdmin
      ? { href: "/", label: t("หน้าหลัก", "Home"), icon: <HomeIcon size={24} />, active: pathname === "/" }
      : { href: "/schedule/me", label: t("ของฉัน", "Mine"), icon: <User size={24} />, active: pathname === "/schedule/me" },
    { href: "/schedule/team", label: t("ทีม", "Team"), icon: <Group size={24} />, active: pathname === "/schedule/team" },
    { href: "/platform/shopee", label: "Shopee", icon: <PlatformMark platform="SHOPEE" size={26} />, active: pathname === "/platform/shopee" || shopPf === "SHOPEE" },
    { href: "/platform/tiktok", label: "TikTok", icon: <PlatformMark platform="TIKTOK" size={26} />, active: pathname === "/platform/tiktok" || shopPf === "TIKTOK" },
  ];
  const otherActive = !menuOpen && !items.some((i) => i.active);
  return (
    <nav className="ls-tabbar" aria-label={t("เมนูหลัก (มือถือ)", "Main menu (mobile)")}>
      {items.map((i) => (
        <Link key={i.href} href={i.href} className={`ls-tabbar__item${i.active && !menuOpen ? " is-active" : ""}`} aria-current={i.active ? "page" : undefined}>
          {i.icon}<span>{i.label}</span>
        </Link>
      ))}
      <button type="button" className={`ls-tabbar__item${menuOpen || otherActive ? " is-active" : ""}`} aria-expanded={menuOpen} onClick={onMenu}>
        <Menu size={24} /><span>{t("เมนู", "Menu")}</span>
      </button>
    </nav>
  );
}

/* ================= Sidebar ================= */
function Brand() {
  const { isAdmin } = useStore();
  const { t } = useLang();
  return (
    <Link href={isAdmin ? "/" : "/schedule/me"} className="ls-brand" aria-label={isAdmin ? t("GO LIVE — ไปที่หน้าหลัก", "GO LIVE — go to Home") : t("GO LIVE — ไปที่ตารางไลฟ์ของฉัน", "GO LIVE — go to My schedule")}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={appIcon.src} width={40} height={40} alt="" className="ls-brand__icon" />
      <span className="ls-brand__text"><strong className="ls-brand__name">GO <span className="ls-brand__live">LIVE</span></strong><span>TEAM WORKSPACE</span></span>
    </Link>
  );
}

function NavItem({ href, icon, children, exact, badge }: { href: string; icon?: ReactNode; children: ReactNode; exact?: boolean; badge?: ReactNode }) {
  const pathname = usePathname();
  const active = exact ? pathname === href : pathname === href || pathname.startsWith(href + "/");
  return (
    <Link href={href} className={`ox-nav-item${active ? " is-active" : ""}`} aria-current={active ? "page" : undefined}>
      {icon}<span className="ls-truncate">{children}</span>{badge}
    </Link>
  );
}

function PlatformGroup({ platform }: { platform: PlatformCode }) {
  const p = PLATFORMS.find((x) => x.code === platform)!;
  const { shopsOf } = useVisibility();
  const shops = shopsOf(platform);
  const key = `live-schedule:nav:${p.slug}`;
  const pathname = usePathname();
  const { shopsById, hiddenShops, setShopHidden, isAdmin: isAdminMode, can } = useStore();
  const isAdmin = isAdminMode && can("shops", "manage");   // supabase/034: ปุ่มซ่อน/แสดงร้านเฉพาะคนที่จัดการร้านได้
  const toast = useToast();
  const { t } = useLang();
  const [busyShop, setBusyShop] = useState<string | null>(null);
  // แอดมิน: ซ่อน/แสดงร้านให้พนักงานได้จากเมนูนี้ (ใช้ค่าเดียวกับปุ่มในภาพรวมเดือน)
  const toggleHidden = async (id: string, name: string, hide: boolean) => {
    setBusyShop(id);
    const ok = await setShopHidden(id, hide);
    setBusyShop(null);
    toast(ok ? "success" : "danger", ok ? (hide ? t(`ซ่อน ${name} จากพนักงานแล้ว`, `${name} hidden from staff`) : t(`แสดง ${name} ให้พนักงานเห็นแล้ว`, `${name} is now visible to staff`)) : t("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "Couldn’t save. Please try again."));
  };
  const shopId = useSearchParams().get("id");
  const currentShop = pathname === "/shop" && shopId ? shopId : null;
  const here = pathname === `/platform/${p.slug}` || (!!currentShop && shopsById.get(currentShop)?.platform === platform);
  const [expanded, setExpanded] = useState(true);
  useEffect(() => { const v = storage.get<boolean>(key); if (v !== null) setExpanded(v); }, [key]);
  // เปิดกลุ่มอัตโนมัติเมื่ออยู่ในหน้าของ Platform นี้ เพื่อให้เห็นเมนูที่เลือกอยู่
  useEffect(() => { if (here) setExpanded(true); }, [here]);
  const toggle = () => { storage.set(key, !expanded); setExpanded(!expanded); };
  return (
    <div className={`ls-pf-group pf-${platform}${here ? " is-here" : ""}`}>
      <button type="button" className="ls-nav-toggle" aria-expanded={expanded} aria-controls={`nav-${p.slug}`} onClick={toggle}>
        <PlatformMark platform={platform} /><span>{p.name}</span>
        <span className="ls-nav-count ox-num" aria-label={t(`${shops.length} ร้าน`, `${shops.length} shops`)}>{shops.length}</span>
        <ChevronDown size={16} className="ls-chev" />
      </button>
      {expanded && (
        <div className="ls-subnav" id={`nav-${p.slug}`}>
          <NavItem href={`/platform/${p.slug}`} icon={<Grid size={14} />}>{t(`ตาราง ${p.name} รวม`, `All ${p.name} schedules`)}</NavItem>
          {shops.length > 0 && <div className="ls-subnav__label">{t("ร้านค้า", "Shops")}</div>}
          {shops.map((s) => {
            const active = currentShop === s.id;
            const hidden = hiddenShops.has(s.id);
            return (
              <div key={s.id} className={`ls-shop-row${hidden ? " is-hidden" : ""}`}>
                <Link href={`/shop?id=${s.id}`} className={`ox-nav-item ls-shop-link${active ? " is-active" : ""}${s.active ? "" : " is-inactive"}`} aria-current={active ? "page" : undefined} title={s.active ? s.name : t(`${s.name} (ปิดใช้งาน)`, `${s.name} (inactive)`)}>
                  <StoreIcon size={14} /><span className="ls-truncate">{s.name}</span>{!s.active && <span className="ox-xs ox-muted">{t("ปิด", "Off")}</span>}
                </Link>
                {isAdmin && (
                  <button type="button" className="ls-shop-eye" disabled={busyShop === s.id}
                    onClick={() => void toggleHidden(s.id, s.name, !hidden)}
                    aria-label={hidden ? t(`แสดง ${s.name} ให้พนักงาน`, `Show ${s.name} to staff`) : t(`ซ่อน ${s.name} จากพนักงาน`, `Hide ${s.name} from staff`)}
                    title={hidden ? t("พนักงานไม่เห็นร้านนี้ · กดเพื่อแสดง", "Hidden from staff · click to show") : t("พนักงานเห็นร้านนี้ · กดเพื่อซ่อน", "Visible to staff · click to hide")}>
                    <EyeIcon off={hidden} size={16} />
                  </button>
                )}
              </div>
            );
          })}
          {shops.length === 0 && <span className="ox-xs ox-muted ls-subnav__empty">{t("ยังไม่มีร้าน", "No shops yet")}</span>}
        </div>
      )}
    </div>
  );
}

function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { isAdmin, myPlatforms, can } = useStore();
  const { newCount: newFeedback } = useFeedback();
  const { t } = useLang();
  return (
    <aside className={`ls-sidebar${open ? " is-open" : ""}`} aria-label={t("เมนูหลัก", "Main menu")}>
      <div className="ls-sidebar__top">
        <Brand />
        <Button variant="ghost" icon className="ls-sidebar__close" aria-label={t("ปิดเมนู", "Close menu")} onClick={onClose}><X size={18} /></Button>
      </div>
      <nav className="ls-sidebar__nav">
        {isAdmin && <NavItem href="/" exact icon={<HomeIcon size={16} />}>{t("หน้าหลัก", "Home")}</NavItem>}
        <div className="ls-nav-label">{t("ตารางไลฟ์", "Live schedule")}</div>
        {/* แอดมินไม่มีตารางไลฟ์ของตัวเอง → ซ่อนเมนูนี้ (พนักงานยังเห็นตามเดิม) */}
        {!isAdmin && <NavItem href="/schedule/me" icon={<User size={16} />}>{t("ตารางไลฟ์ของฉัน", "My schedule")}</NavItem>}
        <NavItem href="/schedule/team" icon={<Calendar size={16} />}>{t("ตารางไลฟ์ทีม", "Team schedule")}</NavItem>

        <div className="ls-nav-label">{t("แพลตฟอร์ม", "Platforms")}</div>
        {myPlatforms.includes("SHOPEE") && <PlatformGroup platform="SHOPEE" />}
        {myPlatforms.includes("TIKTOK") && <PlatformGroup platform="TIKTOK" />}

        <div className="ls-nav-label">{t("ข้อมูลทีม", "Team")}</div>
        {/* MC ไม่ต้องดู/จัดการสมาชิกในทีม → เฉพาะโหมดแอดมิน */}
        {isAdmin && can("users") && <NavItem href="/team/members" icon={<Group size={16} />}>{t("สมาชิกในทีม", "Team members")}</NavItem>}
        <NavItem href="/team/summary" icon={<BarChart size={16} />}>{isAdmin ? t("สรุปผลงานทีม", "Team performance") : t("สรุปผลงานของฉัน", "My performance")}</NavItem>

        {isAdmin && (
          <>
            <div className="ls-nav-label">{t("จัดการระบบ", "Admin")}</div>
            <NavItem href="/admin/dashboard" icon={<Grid size={16} />}>{t("ภาพรวมระบบ", "System overview")}</NavItem>
            {/* supabase/034: ซ่อนเมนูหมวดที่แอดมินรองไม่มีสิทธิ์ดู (ลำดับ/หน้าตาเมนูเดิม) */}
            {can("schedule") && <NavItem href="/admin/planner" icon={<Calendar size={16} />}>{t("จัดตารางไลฟ์", "Plan schedule")}</NavItem>}
            {can("schedule") && <NavItem href="/admin/import" icon={<Import size={16} />}>{t("นำเข้าข้อมูล", "Import data")}</NavItem>}
            {can("shops") && <NavItem href="/admin/shops" icon={<StoreIcon size={16} />}>{t("จัดการร้านค้า", "Manage shops")}</NavItem>}
            {can("users") && <NavItem href="/admin/members" icon={<Shield size={16} />}>{t("จัดการพนักงาน", "Manage staff")}</NavItem>}
            {can("live_reports") && <NavItem href="/admin/reports" icon={<File size={16} />}>{t("รายงาน", "Reports")}</NavItem>}
            {(can("schedule") || can("settings") || can("commission") || can("audit")) && <NavItem href="/admin/settings" icon={<Cog size={16} />}>{t("ตั้งค่าระบบ", "Settings")}</NavItem>}
          </>
        )}

        <div className="ls-nav-label">{t("ช่วยเหลือ", "Help")}</div>
        <NavItem href="/announcements" icon={<MegaphoneOutline size={16} />}>{t("ประกาศ", "Announcements")}</NavItem>
        <NavItem href="/feedback" icon={<ChatIcon size={16} />}
          badge={isAdmin && can("feedback") && newFeedback > 0 ? <span className="ls-nav-badge ox-num" aria-label={t(`${newFeedback} ข้อความใหม่`, `${newFeedback} new messages`)}>{newFeedback}</span> : null}>
          {isAdmin && can("feedback") ? t("ข้อความจากทีม", "Team messages") : t("แจ้งปัญหา / ติดต่อ", "Report a problem")}
        </NavItem>
      </nav>
      <WorkspaceCard />
    </aside>
  );
}

/** การ์ดท้าย Sidebar (แบบกะทัดรัด): รูป + ชื่อ/บทบาท · แอดมินเห็นสถานะซิงก์ (จุดสี + เวลาที่ผ่านมา) และปุ่มซิงก์ทันที */
function WorkspaceCard() {
  const { db, me, isAdmin, hasDemo, can, isMaster, user } = useStore();
  const { t, lang } = useLang();
  const status = useSystemStatus();
  const { busy, run, syncs } = useRefreshAction();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(id); }, []);
  const at = db.published?.generatedAt;
  const role = isAdmin ? (isMaster ? t("Admin หลัก", "Master admin") : user.admin_level === "SUB" ? t("Admin รอง", "Sub-admin") : "Admin") : `${t("พนักงาน", "Staff")}${me.isHost ? " · MC" : ""}`;
  const autoSync = db.settings.autoSyncEnabled ? t(`Auto Sync ทุก ${db.settings.autoSyncIntervalMin} นาที`, `Auto Sync every ${db.settings.autoSyncIntervalMin} min`) : t("Auto Sync ปิดอยู่", "Auto Sync off");
  const tone = !isAdmin ? "none" : at ? status.tone : hasDemo ? "demo" : status.tone;
  const sub = !isAdmin ? null
    : at ? (status.tone === "warn" ? `${status.text} · ${fmtAgoIn(lang, at, now)}` : `${t("ซิงก์ชีต", "Sheet synced")} ${fmtAgoIn(lang, at, now)}`)
    : hasDemo ? t("ข้อมูลตัวอย่าง · โหมดทดลอง", "Sample data · trial mode") : autoSync;
  const body = (
    <>
      <span className="ls-me-card__av">
        <Avatar member={me} />
        {isAdmin && <span className={`ls-me-card__dot is-${tone}`} aria-hidden />}
      </span>
      <span className="ls-me-card__text">
        <span className="ls-me-card__name"><strong className="ls-truncate">{me.name}</strong><span className="ls-me-card__role">· {role}</span></span>
        {sub && <span className={`ls-me-card__sub is-${tone}`} title={at ? `${t("ซิงก์ล่าสุด", "Last sync")} ${fmtTsIn(lang, at)}` : undefined}>{sub}</span>}
      </span>
    </>
  );
  return (
    <div className="ls-me-card">
      {isAdmin && can("schedule")
        ? <Link href={db.published ? "/admin/import?tab=sheet" : "/admin/import?tab=sync"} className="ls-me-card__main" aria-label={`${me.name} · ${role} · ${sub ?? ""}`}>{body}</Link>
        : <div className="ls-me-card__main">{body}</div>}
      {isAdmin && (
        <button type="button" className="ls-me-card__sync" onClick={() => void run()} disabled={busy}
          aria-label={syncs ? t("ซิงก์จากชีตทันที", "Sync from sheet now") : t("รีเฟรชข้อมูล", "Refresh data")} title={syncs ? t("ซิงก์จาก Google Sheets ทันที", "Sync from Google Sheets now") : t("โหลดข้อมูลล่าสุด", "Load latest data")}>
          <Refresh size={18} className={busy ? "is-spin" : undefined} />
        </button>
      )}
    </div>
  );
}

/* ================= Header ================= */
type Crumb = { label: ReactNode; href?: string };

function useCrumbs(): Crumb[] {
  const pathname = usePathname();
  const { shopsById, isAdmin, user } = useStore();
  const { t } = useLang();
  const searchParams = useSearchParams();
  const shopParam = searchParams.get("id") ?? "";
  const { mode: navMode } = useMobileNavMode();
  const seg = pathname.split("/").filter(Boolean);
  const pages: Record<string, [string, string]> = {
    "/schedule/me": [t("ตารางไลฟ์", "Live schedule"), t("ตารางไลฟ์ของฉัน", "My schedule")], "/schedule/team": [t("ตารางไลฟ์", "Live schedule"), t("ตารางไลฟ์ทีม", "Team schedule")],
    "/team/members": [t("ข้อมูลทีม", "Team"), t("สมาชิกในทีม", "Team members")], "/team/summary": [t("ข้อมูลทีม", "Team"), showPersonalSummary(isAdmin, !!user.host_id, searchParams.get("view")) ? t("สรุปผลงานของฉัน", "My performance") : t("สรุปผลงานทีม", "Team performance")],
    "/admin/dashboard": [t("จัดการระบบ", "Admin"), t("ภาพรวมระบบ", "System overview")], "/admin/import": [t("จัดการระบบ", "Admin"), t("นำเข้าข้อมูล", "Import data")], "/admin/planner": [t("จัดการระบบ", "Admin"), t("จัดตารางไลฟ์", "Plan schedule")],
    "/admin/shops": [t("จัดการระบบ", "Admin"), t("จัดการร้านค้า", "Manage shops")], "/admin/members": [t("จัดการระบบ", "Admin"), t("จัดการพนักงาน", "Manage staff")],
    "/admin/reports": [t("จัดการระบบ", "Admin"), t("รายงาน", "Reports")], "/admin/settings": [t("จัดการระบบ", "Admin"), t("ตั้งค่าระบบ", "Settings")],
    "/feedback": [t("ช่วยเหลือ", "Help"), t("แจ้งปัญหา", "Report a problem")],
    "/announcements": [t("ข่าวสาร", "News"), t("ประกาศ", "Announcements")], "/profile": [t("บัญชีของฉัน", "My account"), t("โปรไฟล์", "Profile")],
    "/": [t("หน้าหลัก", "Home"), t("ภาพรวมการไลฟ์", "Live overview")],
  };
  // MC: หน้า "ตารางไลฟ์" แบบใหม่ (ScheduleHub) — หัวข้อตามโหมดที่เลือก
  const hub = navMode === "mc" && searchParams.get("classic") !== "1" && (pathname === "/schedule/team" || (pathname === "/schedule/me" && searchParams.get("view") === "all"));
  if (hub) return [{ label: t("ตารางไลฟ์", "Live schedule") }, { label: searchParams.get("slots") === "1" ? t("เวลาว่าง", "Open slots") : searchParams.get("mode") === "team" ? t("ตารางรวม", "Team schedule") : t("ตารางของฉัน", "My schedule") }];
  if (pages[pathname]) return [{ label: pages[pathname][0] }, { label: pages[pathname][1] }];
  if (seg[0] === "platform") {
    const p = platformBySlug(seg[1] ?? "");
    return p ? [{ label: <><PlatformMark platform={p.code} />{p.name}</> }, { label: t(`ตาราง ${p.name} รวม`, `All ${p.name} schedules`) }] : [{ label: t("ไม่พบหน้า", "Page not found") }];
  }
  if (seg[0] === "shop") {
    const shop = shopsById.get(shopParam);
    if (!shop) return [{ label: t("ร้านค้า", "Shops") }, { label: t("ไม่พบร้าน", "Shop not found") }];
    const p = platformByCode(shop.platform);
    return [{ label: <><PlatformMark platform={p.code} />{p.name}</>, href: `/platform/${p.slug}` }, { label: shop.name }];
  }
  return [{ label: "GO LIVE" }];
}

/** สถานะระบบจากข้อมูลจริง: แหล่ง Auto Sync ที่ล้มเหลว / การนำเข้าล่าสุดไม่ผ่าน */
export function useSystemStatus(): { tone: "ok" | "warn"; text: string } {
  const { db } = useStore();
  const { t } = useLang();
  const badTabs = db.published?.tabs.filter((t) => t.status === "ERROR_KEPT").length ?? 0;
  if (badTabs) return { tone: "warn", text: t(`ชีตมีข้อผิดพลาด ${badTabs} แท็บ`, `${badTabs} sheet tab(s) with errors`) };
  if (db.published) {
    const ageMin = (Date.now() - new Date(db.published.generatedAt).getTime()) / 60000;
    if (ageMin > 120) return { tone: "warn", text: t("ซิงก์ชีตล่าช้า", "Sheet sync delayed") };
    return { tone: "ok", text: t("ซิงก์ชีตแล้ว", "Sheet synced") };
  }
  const failing = db.sources.filter((s) => s.enabled && s.lastStatus && /ล้มเหลว|ไม่ผ่าน/.test(s.lastStatus));
  if (failing.length) return { tone: "warn", text: t(`Auto Sync มีปัญหา ${failing.length} แหล่ง`, `Auto Sync failing on ${failing.length} source(s)`) };
  const last = db.imports[0];
  if (last && last.status === "REJECTED") return { tone: "warn", text: t("นำเข้าล่าสุดไม่ผ่านการตรวจ", "Last import failed checks") };
  return { tone: "ok", text: t("ระบบทำงานปกติ", "All systems normal") };
}

function Header({ onMenu, open }: { onMenu: () => void; open: boolean }) {
  const crumbs = useCrumbs();
  const { isAdmin: isAdminMode, db: db0, can } = useStore();
  const isAdmin = isAdminMode && can("schedule");   // ป้ายสถานะซิงก์ลิงก์ไปหน้านำเข้าข้อมูล (หมวดตารางไลฟ์)
  const status = useSystemStatus();
  const { t, lang } = useLang();
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(todayBangkok()), []);
  const title = crumbs[crumbs.length - 1];
  const parents = crumbs.slice(0, -1);
  const pill = <><span className="ls-status__dot" aria-hidden />{status.text}</>;
  return (
    <header className="ls-header">
      <Button variant="ghost" icon className="ls-burger" aria-label={open ? t("ปิดเมนู", "Close menu") : t("เปิดเมนู", "Open menu")} aria-expanded={open} onClick={onMenu}>
        <Menu size={20} />
      </Button>
      {/* มือถือ: โลโก้แอปแทนเมนู ☰ (เมนูอยู่ที่แถบล่าง) */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <Link href={isAdminMode ? "/" : "/schedule/me"} className="ls-header__logo" aria-label={isAdminMode ? t("GO LIVE — ไปที่หน้าหลัก", "GO LIVE — go to Home") : t("GO LIVE — ตารางไลฟ์ของฉัน", "GO LIVE — My schedule")}><img src={appIcon.src} width={40} height={40} alt="" /></Link>
      <div className="ls-header__title">
        <div className="ls-header__h">{title.label}</div>
        <nav aria-label="Breadcrumb" className="ls-header__sub">
          {today && <span className="ls-hide-sm">{fmtLongIn(lang, today)}</span>}
          {parents.map((c, i) => (
            <span key={i} className="ls-header__crumb">
              <span className="ls-hide-sm" aria-hidden>·</span>
              {c.href ? <Link href={c.href}>{c.label}</Link> : <span>{c.label}</span>}
            </span>
          ))}
        </nav>
      </div>
      <span className="ls-header__spacer" />
      {isAdmin && <Link href={db0.published ? "/admin/import?tab=sheet" : "/admin/import?tab=sync"} className={`ls-status is-${status.tone} ls-hide-md`} title={t("ดูสถานะการนำเข้าและ Auto Sync", "View import and Auto Sync status")}>{pill}</Link>}
      <ModeSwitch />
      <LangToggle />
      <RefreshButton />
      <Notifications />
      <ProfileMenu />
    </header>
  );
}

/** สลับโหมด MC / แอดมิน (เฉพาะ MC ที่ได้สิทธิ์แอดมิน) · สลับแล้วไปหน้าแรกของโหมดนั้น */
export function ModeSwitch({ inline }: { inline?: boolean }) {
  const { canSwitchMode, appMode, setAppMode } = useStore();
  const router = useRouter();
  const { t } = useLang();
  if (!canSwitchMode) return null;
  const go = (m: "mc" | "admin") => {
    if (m === appMode) return;
    setAppMode(m);
    router.push(m === "admin" ? "/" : "/schedule/me");
  };
  return <div className={`ls-mode${inline ? " is-inline" : ""}`} role="group" aria-label={t("โหมดการใช้งาน", "App mode")}>
    <button type="button" className={appMode === "mc" ? "is-active" : ""} aria-pressed={appMode === "mc"} onClick={() => go("mc")}>MC</button>
    <button type="button" className={appMode === "admin" ? "is-active" : ""} aria-pressed={appMode === "admin"} onClick={() => go("admin")}>{t("แอดมิน", "Admin")}</button>
    {/* จอแคบ: ปุ่มเดียว แตะเพื่อสลับ */}
    <button type="button" className="ls-mode__flip is-active" aria-label={t("สลับโหมด", "Switch mode")} onClick={() => go(appMode === "admin" ? "mc" : "admin")}>
      {appMode === "admin" ? t("แอดมิน", "Admin") : "MC"}<span aria-hidden>⇄</span>
    </button>
  </div>;
}

/** ปิดเมื่อคลิกนอกกล่อง / กด Escape */
function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); (ref.current?.querySelector("button") as HTMLButtonElement | null)?.focus(); } };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return { open, setOpen, ref };
}

const TONE_ICON: Record<NotiTone, ReactNode> = {
  danger: <ErrorIcon size={16} />, warning: <ErrorIcon size={16} />, success: <CheckCircle size={16} />, info: <InfoCircle size={16} />,
};

function Notifications() {
  const { open, setOpen, ref } = usePopover();
  const { items, unread, seen, markAll, markOne } = useNotifications();
  const router = useRouter();
  const { t, lang } = useLang();
  return (
    <div className="ls-pop" ref={ref}>
      <Button variant="ghost" icon aria-label={unread ? t(`การแจ้งเตือน ${unread} รายการใหม่`, `Notifications: ${unread} new`) : t("การแจ้งเตือน", "Notifications")} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} className="ls-bell">
        <Bell size={20} />{unread > 0 && <span className="ls-bell__count ox-num">{unread > 9 ? "9+" : unread}</span>}
      </Button>
      {open && (
        <div className="ls-pop__panel ls-noti" role="dialog" aria-label={t("การแจ้งเตือน", "Notifications")}>
          <div className="ls-pop__head">
            <strong>{t("การแจ้งเตือน", "Notifications")}</strong>
            {unread > 0 && <Button variant="ghost" size="sm" onClick={markAll}><CheckDouble size={14} />{t("อ่านทั้งหมดแล้ว", "Mark all read")}</Button>}
          </div>
          {items.length === 0 ? (
            <div className="ls-noti__empty"><Check size={20} /><span>{t("ไม่มีการแจ้งเตือน", "No notifications")}</span><span className="ox-xs ox-muted">{t("ไม่มีเวลาซ้อนทับและการนำเข้าที่ต้องติดตาม", "No overlaps or imports to follow up")}</span></div>
          ) : (
            <ul className="ls-noti__list">
              {items.map((n) => (
                <li key={n.id}>
                  <button type="button" className={`ls-noti__item tone-${n.tone}${seen.includes(n.id) ? "" : " is-unread"}`} onClick={() => { markOne(n.id); setOpen(false); router.push(n.href); }}>
                    <span className="ls-noti__icon">{TONE_ICON[n.tone]}</span>
                    <span className="ls-noti__body">
                      <span className="ls-noti__title">{n.title}</span>
                      <span className="ls-noti__detail">{n.detail}</span>
                      {n.at.includes("Z") && <span className="ls-noti__at">{fmtTsIn(lang, n.at)}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function ProfileMenu() {
  const { open, setOpen, ref } = usePopover();
  const { me, isAdmin } = useStore();
  const { user, logout } = useAuth();
  const toast = useToast();
  const [dark, setDark] = useState<boolean | null>(null);
  const [changing, setChanging] = useState(false);
  const [editingPhoto, setEditingPhoto] = useState(false);
  const [pushOpen, setPushOpen] = useState(false);   // แจ้งเตือนเข้าเครื่องนี้ (บนคอมไม่มีหน้าโปรไฟล์ในเมนู)
  const feedback = useFeedback();
  const { t } = useLang();
  useEffect(() => {
    const saved = storage.get<"light" | "dark">("live-schedule:theme");
    apply(saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches);
  }, []);
  function apply(isDark: boolean) {
    document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
    document.documentElement.classList.toggle("dark", isDark);
    setDark(isDark);
  }
  return (
    <div className="ls-pop" ref={ref}>
      <button type="button" className="ls-profile-btn ls-profile-pill" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} aria-label={t(`เมนูโปรไฟล์: ${me.name}`, `Profile menu: ${me.name}`)}>
        <Avatar member={me} large />
        <span className="ls-profile-pill__name">{me.nickname || me.name}</span>
        <ChevronDown size={16} className="ls-profile-pill__chev" />
      </button>
      {open && (
        <div className="ls-pop__panel ls-menu" role="menu" aria-label={t("เมนูโปรไฟล์", "Profile menu")}>
          <div className="ls-menu__me">
            <button type="button" className="ls-avatar-edit" onClick={() => { setOpen(false); setEditingPhoto(true); }} aria-label={t("เปลี่ยนรูปโปรไฟล์", "Change profile photo")} title={t("เปลี่ยนรูปโปรไฟล์", "Change profile photo")}>
              <Avatar member={me} large /><span className="ls-avatar-edit__cam" aria-hidden><Camera /></span>
            </button>
            <div style={{ minWidth: 0 }}>
              <div className="ls-truncate" style={{ fontWeight: 600 }}>{me.name}</div>
              <div className="ox-xs ox-muted ls-truncate">@{user.username}</div>
              <div className="ox-row" style={{ gap: 4, marginTop: 4 }}>
                <span className={`ox-badge${isAdmin ? " ox-badge--accent" : ""}`}>{isAdmin ? "Admin" : "MC"}</span>
                {me.isHost && <span className="ox-badge" style={{ ["--c" as string]: me.color }}>MC</span>}
              </div>
            </div>
          </div>
          <div className="ls-menu__sep" />
          {!isAdmin && <Link role="menuitem" className="ls-menu__item" href="/schedule/me"><User size={16} />{t("ตารางไลฟ์ของฉัน", "My schedule")}</Link>}
          <Link role="menuitem" className="ls-menu__item" href="/team/summary"><BarChart size={16} />{isAdmin ? t("สรุปผลงานทีม", "Team performance") : t("สรุปผลงานของฉัน", "My performance")}</Link>
          <button role="menuitem" type="button" className="ls-menu__item" onClick={() => { const n = !dark; storage.set("live-schedule:theme", n ? "dark" : "light"); apply(n); }}>
            {dark ? <Sun size={16} /> : <Moon size={16} />}{dark ? t("ใช้ธีมสว่าง", "Light theme") : t("ใช้ธีมมืด", "Dark theme")}
          </button>
          <div className="ls-menu__sep" />
          <button role="menuitem" type="button" className="ls-menu__item" onClick={() => { setOpen(false); setEditingPhoto(true); }}><Camera size={16} />{t("เปลี่ยนรูปโปรไฟล์", "Change profile photo")}</button>
          <button role="menuitem" type="button" className="ls-menu__item" onClick={() => { setOpen(false); setPushOpen(true); }}><Bell size={16} />{t("แจ้งเตือนเข้าเครื่องนี้", "Notifications on this device")}</button>
          <button role="menuitem" type="button" className="ls-menu__item" onClick={() => { setOpen(false); feedback.open("BUG"); }}><ChatIcon size={16} />{t("แจ้งปัญหา / ติดต่อผู้พัฒนา", "Report a problem / contact developer")}</button>
          <button role="menuitem" type="button" className="ls-menu__item" onClick={() => { setOpen(false); setChanging(true); }}><Shield size={16} />{t("เปลี่ยนรหัสผ่าน", "Change password")}</button>
          <button role="menuitem" type="button" className="ls-menu__item ls-menu__logout" onClick={() => { setOpen(false); void logout(); }}><X size={16} />{t("ออกจากระบบ", "Sign out")}</button>
        </div>
      )}
      {editingPhoto && <AvatarEditor onClose={() => setEditingPhoto(false)} />}
      {/* วางที่ body: แถบบนมี backdrop-filter ทำให้หน้าต่างถูกตัดถ้าอยู่ข้างใน */}
      {pushOpen && createPortal(<Modal title={t("แจ้งเตือนเข้าเครื่องนี้", "Notifications on this device")} onClose={() => setPushOpen(false)}><PushSettings bare /></Modal>, document.body)}
      {changing && (
        <Modal title={t("เปลี่ยนรหัสผ่าน", "Change password")} onClose={() => setChanging(false)}>
          <ChangePasswordForm onCancel={() => setChanging(false)} onDone={() => { setChanging(false); toast("success", t("เปลี่ยนรหัสผ่านแล้ว · เครื่องอื่นที่เคยเข้าสู่ระบบจะถูกออกจากระบบ", "Password changed · other devices will be signed out")); }} />
        </Modal>
      )}
    </div>
  );
}

/** ไอคอนกล่องข้อความ (แจ้งปัญหา / ติดต่อ) */
function ChatIcon({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" /><path d="M8 10h8M8 13h5" />
    </svg>
  );
}

/** ไอคอนกล้อง (เปลี่ยนรูป) */
function Camera({ size = 12 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" /><circle cx="12" cy="13.5" r="3.5" />
    </svg>
  );
}

/* ================= รีเฟรชข้อมูล: ปุ่มใน Header + ดึงลงเพื่อรีเฟรช (มือถือ) ================= */
let refreshing = false; // กันกดซ้ำ / ดึงซ้ำระหว่างกำลังโหลด
/** แอดมิน: อ่าน Google Sheets ตอนนี้เลย → ส่งเข้าระบบ (ทุกคนได้ข้อมูลใหม่ทันที) · แท็บที่ไม่ผ่านการตรวจ = คงข้อมูลเดิม */
async function syncSheetNow(): Promise<{ ok: true; changed: boolean; kept: string[] } | { ok: false; message: string }> {
  const { data: prev } = await backend.getSchedule();
  // เดือนที่แอดมินทำตารางในแอป (supabase/020) ไม่อ่านจากชีต · ยังไม่ได้รัน 020 = อ่านทุกเดือนเหมือนเดิม
  const plan = await backend.planGet();
  const appFrom = plan.ok ? plan.appFrom : null;
  let data: PublishedData;
  try { data = await readSheet(sheetIdFromUrl(prev?.source?.url) ?? DEFAULT_SHEET_ID, prev, { appFrom }); }
  catch (e) { return { ok: false, message: e instanceof Error ? e.message : String(e) }; }
  // ส่งทุกครั้ง (แม้ข้อมูลเหมือนเดิม) เพื่อให้ "ซิงก์ล่าสุด" เป็นเวลาที่ตรวจชีตครั้งล่าสุดจริง
  const r = await backend.adminPublish(data);
  if (!r.ok) return { ok: false, message: errorText(r) };
  return { ok: true, changed: r.changed, kept: data.tabs.filter((t) => t.status === "ERROR_KEPT").map((t) => t.name) };
}

function useRefreshAction() {
  const { refreshAll, isAdmin: isAdminMode, can } = useStore();
  // supabase/034: ซิงก์จากชีตได้เฉพาะคนที่จัดการตารางไลฟ์ได้ · คนอื่นโหลดข้อมูลล่าสุดเหมือนพนักงาน
  const isAdmin = isAdminMode && can("schedule", "manage");
  const toast = useToast();
  const { t } = useLang();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async () => {
    if (refreshing) return;
    refreshing = true; setBusy(true);
    const started = Date.now();
    // แอดมิน = ซิงก์จากชีตทันที · พนักงาน = โหลดข้อมูลล่าสุดจากระบบ
    const sync = isAdmin ? await syncSheetNow() : null;
    const ok = await refreshAll();
    // ให้เห็นการหมุนอย่างน้อยครู่หนึ่ง (รู้ว่ากดติด)
    await new Promise((r) => setTimeout(r, Math.max(0, 500 - (Date.now() - started))));
    refreshing = false; setBusy(false);
    if (sync && !sync.ok) { toast("danger", t(`ซิงก์จากชีตไม่สำเร็จ: ${sync.message}`, `Sheet sync failed: ${sync.message}`)); return; }
    if (!ok) { toast("danger", t("โหลดข้อมูลไม่สำเร็จ ลองใหม่อีกครั้ง", "Couldn’t load data. Please try again.")); return; }
    if (sync?.kept.length) toast("warning", t(`ซิงก์แล้ว แต่แท็บ ${sync.kept.join(", ")} มีข้อผิดพลาด จึงคงข้อมูลเดิมไว้ (ดูรายละเอียดที่หน้านำเข้าข้อมูล)`, `Synced, but tab ${sync.kept.join(", ")} has errors so its previous data was kept (see Import data)`));
    else if (sync) toast("success", sync.changed ? t("ซิงก์จากชีตแล้ว · อัปเดตตารางล่าสุดให้ทุกคนแล้ว", "Synced from sheet · schedule updated for everyone") : t("ซิงก์จากชีตแล้ว · ตารางเป็นข้อมูลล่าสุดอยู่แล้ว", "Synced from sheet · schedule already up to date"));
    else toast("success", t("อัปเดตข้อมูลล่าสุดแล้ว", "Data refreshed"));
  }, [refreshAll, isAdmin, toast, t]);
  return { busy, run, syncs: isAdmin };
}

function RefreshButton() {
  const { busy, run, syncs: isAdmin } = useRefreshAction();
  const { t } = useLang();
  return (
    <button type="button" className="ls-refresh-btn" aria-label={isAdmin ? t("ซิงก์จากชีตทันที", "Sync from sheet now") : t("รีเฟรชข้อมูล", "Refresh data")} title={isAdmin ? t("ซิงก์จาก Google Sheets ทันที", "Sync from Google Sheets now") : t("รีเฟรชข้อมูล", "Refresh data")} disabled={busy} onClick={() => void run()}>
      <Refresh size={22} className={busy ? "is-spin" : undefined} />
    </button>
  );
}

/** มือถือ: อยู่บนสุดของหน้าแล้วลากลง ≥ 70px แล้วปล่อย = รีเฟรช (ไม่ทำงานถ้ากำลังเลื่อนในตาราง/เปิดหน้าต่างอยู่) */
function PullToRefresh() {
  const { busy, run } = useRefreshAction();
  const { t } = useLang();
  const [pull, setPull] = useState(0);
  const startY = useRef<number | null>(null);
  const pullRef = useRef(0);
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    if (!matchMedia("(pointer: coarse)").matches) return;
    const TH = 70;
    const insideScrolled = (t: EventTarget | null) => {
      for (let n = t as HTMLElement | null; n && n !== document.body; n = n.parentElement) {
        if (n.scrollTop > 0 && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) return true;
      }
      return false;
    };
    const set = (v: number) => { pullRef.current = v; setPull(v); };
    const onStart = (e: TouchEvent) => {
      const blocked = window.scrollY > 0 || refreshing || e.touches.length > 1 || !!document.querySelector(".ox-modal-mask, .ls-sheet-mask, .ls-mask.is-open") || insideScrolled(e.target);
      startY.current = blocked ? null : e.touches[0].clientY;
    };
    const onMove = (e: TouchEvent) => {
      if (startY.current == null) return;
      const dy = e.touches[0].clientY - startY.current;
      if (dy <= 0 || window.scrollY > 0) { if (pullRef.current) set(0); return; }
      set(Math.min(110, dy * 0.5));
    };
    const onEnd = () => {
      if (startY.current == null) return;
      startY.current = null;
      const p = pullRef.current;
      set(0);
      if (p >= TH) void runRef.current();
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onEnd);
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, []);
  const shown = busy ? 64 : pull;
  if (!shown) return null;
  return (
    <div className={`ls-ptr${pull >= 70 || busy ? " is-ready" : ""}`} style={{ transform: `translate(-50%, ${shown}px)` }} role="status" aria-live="polite">
      <Refresh size={22} className={busy ? "is-spin" : undefined} style={busy ? undefined : { transform: `rotate(${pull * 3}deg)` }} />
      <span className="sr-only">{busy ? t("กำลังรีเฟรช", "Refreshing") : pull >= 70 ? t("ปล่อยเพื่อรีเฟรช", "Release to refresh") : t("ดึงลงเพื่อรีเฟรช", "Pull to refresh")}</span>
    </div>
  );
}
