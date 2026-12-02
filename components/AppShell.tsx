"use client";
// โครงแอป: Sidebar (โลโก้ + เมนู) ด้านซ้าย · Header (Breadcrumb + การแจ้งเตือน + เมนูโปรไฟล์) · เนื้อหา
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { StoreProvider, useStore } from "@/lib/store";
import { useVisibility } from "@/lib/visibility";
import { useNotifications, type NotiTone } from "@/lib/notifications";
import { PLATFORMS, platformByCode, platformBySlug, type PlatformCode } from "@/lib/types";
import { storage } from "@/lib/storage";
import { fmtLong, fmtTs, todayBangkok } from "@/lib/time";
import { Avatar, AvatarSourceCtx, Button, Modal, PlatformMark, ToastProvider, useToast } from "./ui";
import { AvatarEditor } from "./AvatarEditor";
import { FeedbackProvider, useFeedback } from "./Feedback";
import { AuthProvider, ChangePasswordForm, useAuth } from "./Auth";
import { AutoSync } from "./AutoSync";
import { backend, errorText } from "@/lib/backend";
import type { PublishedData } from "@/lib/published";
import { DEFAULT_SHEET_ID, readSheet, sheetIdFromUrl } from "@/lib/sheet-sync";
import { EyeIcon } from "./LiveReport";
import appIcon from "@/assets/go-live-icon.png";
import {
  BarChart, Bell, Calendar, Check, CheckCircle, CheckDouble, ChevronDown, Cog, Error as ErrorIcon, File, Grid, Group,
  Import, InfoCircle, Menu, Moon, Refresh, Shield, Store as StoreIcon, Sun, User, X,
} from "./icons";

export function AppShell({ children }: { children: ReactNode }) {
  // ต้องล็อกอินก่อนเห็นข้อมูลใด ๆ · เปลี่ยนบัญชี = สร้าง Store ใหม่ทั้งหมด (key)
  return (
    <ToastProvider>
      <AuthProvider>
        {(user) => (
          <StoreProvider key={user.username} user={user}>
            <Shell>{children}</Shell>
          </StoreProvider>
        )}
      </AuthProvider>
    </ToastProvider>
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
      <Suspense fallback={<aside className="ls-sidebar" aria-label="เมนูหลัก" />}><Sidebar open={open} onClose={() => setOpen(false)} /></Suspense>
      <div className={`ls-mask${open ? " is-open" : ""}`} onClick={() => setOpen(false)} aria-hidden />
      <div className="ls-content">
        <Suspense fallback={<header className="ls-header" />}><Header onMenu={() => setOpen((v) => !v)} open={open} /></Suspense>
        <main className="ox-main" id="main">
          <div className="ox-main__inner ls-main-inner">{children}</div>
        </main>
      </div>
      <Suspense fallback={null}><BottomNav menuOpen={open} onMenu={() => setOpen((v) => !v)} /></Suspense>
      <AutoSync />
      <PullToRefresh />
    </div>
    </FeedbackProvider>
    </AvatarSourceCtx.Provider>
  );
}

/* ================= แถบเมนูล่าง (มือถือ) ================= */
/** มือถือเป็นหลัก: เมนูที่ใช้บ่อยอยู่ใต้นิ้วโป้ง · "เมนู" เปิดรายการทั้งหมด (ร้าน, ข้อมูลทีม, จัดการระบบ) */
function BottomNav({ menuOpen, onMenu }: { menuOpen: boolean; onMenu: () => void }) {
  const pathname = usePathname();
  const shopId = useSearchParams().get("id");
  const { shopsById } = useStore();
  const shopPf = pathname === "/shop" && shopId ? shopsById.get(shopId)?.platform : undefined;
  const items: { href: string; label: string; icon: ReactNode; active: boolean }[] = [
    { href: "/schedule/me", label: "ของฉัน", icon: <User size={24} />, active: pathname === "/schedule/me" },
    { href: "/schedule/team", label: "ทีม", icon: <Group size={24} />, active: pathname === "/schedule/team" },
    { href: "/platform/shopee", label: "Shopee", icon: <PlatformMark platform="SHOPEE" size={26} />, active: pathname === "/platform/shopee" || shopPf === "SHOPEE" },
    { href: "/platform/tiktok", label: "TikTok", icon: <PlatformMark platform="TIKTOK" size={26} />, active: pathname === "/platform/tiktok" || shopPf === "TIKTOK" },
  ];
  const otherActive = !menuOpen && !items.some((i) => i.active);
  return (
    <nav className="ls-tabbar" aria-label="เมนูหลัก (มือถือ)">
      {items.map((i) => (
        <Link key={i.href} href={i.href} className={`ls-tabbar__item${i.active && !menuOpen ? " is-active" : ""}`} aria-current={i.active ? "page" : undefined}>
          {i.icon}<span>{i.label}</span>
        </Link>
      ))}
      <button type="button" className={`ls-tabbar__item${menuOpen || otherActive ? " is-active" : ""}`} aria-expanded={menuOpen} onClick={onMenu}>
        <Menu size={24} /><span>เมนู</span>
      </button>
    </nav>
  );
}

/* ================= Sidebar ================= */
function Brand() {
  return (
    <Link href="/schedule/me" className="ls-brand" aria-label="GO LIVE — ไปที่ตารางไลฟ์ของฉัน">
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
  const { shopsById, hiddenShops, setShopHidden, isAdmin } = useStore();
  const toast = useToast();
  const [busyShop, setBusyShop] = useState<string | null>(null);
  // แอดมิน: ซ่อน/แสดงร้านให้พนักงานได้จากเมนูนี้ (ใช้ค่าเดียวกับปุ่มในภาพรวมเดือน)
  const toggleHidden = async (id: string, name: string, hide: boolean) => {
    setBusyShop(id);
    const ok = await setShopHidden(id, hide);
    setBusyShop(null);
    toast(ok ? "success" : "danger", ok ? (hide ? `ซ่อน ${name} จากพนักงานแล้ว` : `แสดง ${name} ให้พนักงานเห็นแล้ว`) : "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง");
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
        <span className="ls-nav-count ox-num" aria-label={`${shops.length} ร้าน`}>{shops.length}</span>
        <ChevronDown size={16} className="ls-chev" />
      </button>
      {expanded && (
        <div className="ls-subnav" id={`nav-${p.slug}`}>
          <NavItem href={`/platform/${p.slug}`} icon={<Grid size={14} />}>ตาราง {p.name} รวม</NavItem>
          {shops.length > 0 && <div className="ls-subnav__label">ร้านค้า</div>}
          {shops.map((s) => {
            const active = currentShop === s.id;
            const hidden = hiddenShops.has(s.id);
            return (
              <div key={s.id} className={`ls-shop-row${hidden ? " is-hidden" : ""}`}>
                <Link href={`/shop?id=${s.id}`} className={`ox-nav-item ls-shop-link${active ? " is-active" : ""}${s.active ? "" : " is-inactive"}`} aria-current={active ? "page" : undefined} title={s.active ? s.name : `${s.name} (ปิดใช้งาน)`}>
                  <StoreIcon size={14} /><span className="ls-truncate">{s.name}</span>{!s.active && <span className="ox-xs ox-muted">ปิด</span>}
                </Link>
                {isAdmin && (
                  <button type="button" className="ls-shop-eye" disabled={busyShop === s.id}
                    onClick={() => void toggleHidden(s.id, s.name, !hidden)}
                    aria-label={hidden ? `แสดง ${s.name} ให้พนักงาน` : `ซ่อน ${s.name} จากพนักงาน`}
                    title={hidden ? "พนักงานไม่เห็นร้านนี้ · กดเพื่อแสดง" : "พนักงานเห็นร้านนี้ · กดเพื่อซ่อน"}>
                    <EyeIcon off={hidden} size={16} />
                  </button>
                )}
              </div>
            );
          })}
          {shops.length === 0 && <span className="ox-xs ox-muted ls-subnav__empty">ยังไม่มีร้าน</span>}
        </div>
      )}
    </div>
  );
}

function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { isAdmin } = useStore();
  const { newCount: newFeedback } = useFeedback();
  return (
    <aside className={`ls-sidebar${open ? " is-open" : ""}`} aria-label="เมนูหลัก">
      <div className="ls-sidebar__top">
        <Brand />
        <Button variant="ghost" icon className="ls-sidebar__close" aria-label="ปิดเมนู" onClick={onClose}><X size={18} /></Button>
      </div>
      <nav className="ls-sidebar__nav">
        <div className="ls-nav-label">ตารางไลฟ์</div>
        <NavItem href="/schedule/me" icon={<User size={16} />}>ตารางไลฟ์ของฉัน</NavItem>
        <NavItem href="/schedule/team" icon={<Calendar size={16} />}>ตารางไลฟ์ทีม</NavItem>

        <div className="ls-nav-label">แพลตฟอร์ม</div>
        <PlatformGroup platform="SHOPEE" />
        <PlatformGroup platform="TIKTOK" />

        <div className="ls-nav-label">ข้อมูลทีม</div>
        <NavItem href="/team/members" icon={<Group size={16} />}>สมาชิกในทีม</NavItem>
        <NavItem href="/team/summary" icon={<BarChart size={16} />}>{isAdmin ? "สรุปผลงานทีม" : "สรุปผลงานของฉัน"}</NavItem>

        {isAdmin && (
          <>
            <div className="ls-nav-label">จัดการระบบ</div>
            <NavItem href="/admin/dashboard" icon={<Grid size={16} />}>ภาพรวมระบบ</NavItem>
            <NavItem href="/admin/import" icon={<Import size={16} />}>นำเข้าข้อมูล</NavItem>
            <NavItem href="/admin/shops" icon={<StoreIcon size={16} />}>จัดการร้านค้า</NavItem>
            <NavItem href="/admin/members" icon={<Shield size={16} />}>จัดการพนักงาน</NavItem>
            <NavItem href="/admin/reports" icon={<File size={16} />}>รายงาน</NavItem>
            <NavItem href="/admin/settings" icon={<Cog size={16} />}>ตั้งค่าระบบ</NavItem>
          </>
        )}

        <div className="ls-nav-label">ช่วยเหลือ</div>
        <NavItem href="/feedback" icon={<ChatIcon size={16} />}
          badge={isAdmin && newFeedback > 0 ? <span className="ls-nav-badge ox-num" aria-label={`${newFeedback} ข้อความใหม่`}>{newFeedback}</span> : null}>
          {isAdmin ? "ข้อความจากทีม" : "แจ้งปัญหา / ติดต่อ"}
        </NavItem>
      </nav>
      <WorkspaceCard />
    </aside>
  );
}

/** การ์ดท้าย Sidebar: สถานะพื้นที่ทำงาน (ข้อมูลตัวอย่าง / Auto Sync) + ผู้ที่เข้าสู่ระบบ */
function WorkspaceCard() {
  const { db, me, isAdmin, hasDemo } = useStore();
  const sync = db.settings.autoSyncEnabled ? `Auto Sync ทุก ${db.settings.autoSyncIntervalMin} นาที` : "Auto Sync ปิดอยู่";
  return (
    <div className={`ls-ws-card${isAdmin ? "" : " is-user"}`}>
      {/* สถานะข้อมูล/การซิงก์ แสดงเฉพาะแอดมิน */}
      {isAdmin && <>
        <div className="ls-ws-card__title">สถานะพื้นที่ทำงาน</div>
        <div className="ls-ws-card__line">
          {db.published ? <>ข้อมูลจริงจาก Google Sheets</> : hasDemo ? <>ข้อมูลตัวอย่าง · โหมดทดลอง</> : <>ข้อมูลจริง · {sync}</>}
        </div>
        <div className="ls-ws-card__line">{db.published ? <>ซิงก์ล่าสุด {fmtTs(db.published.generatedAt)}</> : hasDemo ? sync : null}</div>
      </>}
      <div className="ls-ws-card__k">เข้าสู่ระบบเป็น</div>
      <div className="ls-ws-card__me">
        <Avatar member={me} />
        <span style={{ minWidth: 0 }}><span className="ls-truncate" style={{ display: "block", fontWeight: 600 }}>{me.name}</span><span className="ox-xs ox-muted">{isAdmin ? "ผู้ดูแลระบบ" : "พนักงาน"}{me.isHost ? " · MC" : ""}</span></span>
      </div>
    </div>
  );
}

/* ================= Header ================= */
type Crumb = { label: ReactNode; href?: string };

function useCrumbs(): Crumb[] {
  const pathname = usePathname();
  const { shopsById, isAdmin } = useStore();
  const shopParam = useSearchParams().get("id") ?? "";
  const seg = pathname.split("/").filter(Boolean);
  const pages: Record<string, [string, string]> = {
    "/schedule/me": ["ตารางไลฟ์", "ตารางไลฟ์ของฉัน"], "/schedule/team": ["ตารางไลฟ์", "ตารางไลฟ์ทีม"],
    "/team/members": ["ข้อมูลทีม", "สมาชิกในทีม"], "/team/summary": ["ข้อมูลทีม", isAdmin ? "สรุปผลงานทีม" : "สรุปผลงานของฉัน"],
    "/admin/dashboard": ["จัดการระบบ", "ภาพรวมระบบ"], "/admin/import": ["จัดการระบบ", "นำเข้าข้อมูล"],
    "/admin/shops": ["จัดการระบบ", "จัดการร้านค้า"], "/admin/members": ["จัดการระบบ", "จัดการพนักงาน"],
    "/admin/reports": ["จัดการระบบ", "รายงาน"], "/admin/settings": ["จัดการระบบ", "ตั้งค่าระบบ"],
    "/feedback": ["ช่วยเหลือ", "แจ้งปัญหา"],
  };
  if (pages[pathname]) return [{ label: pages[pathname][0] }, { label: pages[pathname][1] }];
  if (seg[0] === "platform") {
    const p = platformBySlug(seg[1] ?? "");
    return p ? [{ label: <><PlatformMark platform={p.code} />{p.name}</> }, { label: `ตาราง ${p.name} รวม` }] : [{ label: "ไม่พบหน้า" }];
  }
  if (seg[0] === "shop") {
    const shop = shopsById.get(shopParam);
    if (!shop) return [{ label: "ร้านค้า" }, { label: "ไม่พบร้าน" }];
    const p = platformByCode(shop.platform);
    return [{ label: <><PlatformMark platform={p.code} />{p.name}</>, href: `/platform/${p.slug}` }, { label: shop.name }];
  }
  return [{ label: "GO LIVE" }];
}

/** สถานะระบบจากข้อมูลจริง: แหล่ง Auto Sync ที่ล้มเหลว / การนำเข้าล่าสุดไม่ผ่าน */
function useSystemStatus(): { tone: "ok" | "warn"; text: string } {
  const { db } = useStore();
  const badTabs = db.published?.tabs.filter((t) => t.status === "ERROR_KEPT").length ?? 0;
  if (badTabs) return { tone: "warn", text: `ชีตมีข้อผิดพลาด ${badTabs} แท็บ` };
  if (db.published) {
    const ageMin = (Date.now() - new Date(db.published.generatedAt).getTime()) / 60000;
    if (ageMin > 120) return { tone: "warn", text: "ซิงก์ชีตล่าช้า" };
    return { tone: "ok", text: "ซิงก์ชีตแล้ว" };
  }
  const failing = db.sources.filter((s) => s.enabled && s.lastStatus && /ล้มเหลว|ไม่ผ่าน/.test(s.lastStatus));
  if (failing.length) return { tone: "warn", text: `Auto Sync มีปัญหา ${failing.length} แหล่ง` };
  const last = db.imports[0];
  if (last && last.status === "REJECTED") return { tone: "warn", text: "นำเข้าล่าสุดไม่ผ่านการตรวจ" };
  return { tone: "ok", text: "ระบบทำงานปกติ" };
}

function Header({ onMenu, open }: { onMenu: () => void; open: boolean }) {
  const crumbs = useCrumbs();
  const { isAdmin, db: db0 } = useStore();
  const status = useSystemStatus();
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(todayBangkok()), []);
  const title = crumbs[crumbs.length - 1];
  const parents = crumbs.slice(0, -1);
  const pill = <><span className="ls-status__dot" aria-hidden />{status.text}</>;
  return (
    <header className="ls-header">
      <Button variant="ghost" icon className="ls-burger" aria-label={open ? "ปิดเมนู" : "เปิดเมนู"} aria-expanded={open} onClick={onMenu}>
        <Menu size={20} />
      </Button>
      {/* มือถือ: โลโก้แอปแทนเมนู ☰ (เมนูอยู่ที่แถบล่าง) */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <Link href="/schedule/me" className="ls-header__logo" aria-label="GO LIVE — ตารางไลฟ์ของฉัน"><img src={appIcon.src} width={40} height={40} alt="" /></Link>
      <div className="ls-header__title">
        <div className="ls-header__h">{title.label}</div>
        <nav aria-label="Breadcrumb" className="ls-header__sub">
          {today && <span className="ls-hide-sm">{fmtLong(today)}</span>}
          {parents.map((c, i) => (
            <span key={i} className="ls-header__crumb">
              <span className="ls-hide-sm" aria-hidden>·</span>
              {c.href ? <Link href={c.href}>{c.label}</Link> : <span>{c.label}</span>}
            </span>
          ))}
        </nav>
      </div>
      <span className="ls-header__spacer" />
      {isAdmin && <Link href={db0.published ? "/admin/import?tab=sheet" : "/admin/import?tab=sync"} className={`ls-status is-${status.tone} ls-hide-md`} title="ดูสถานะการนำเข้าและ Auto Sync">{pill}</Link>}
      <RefreshButton />
      <Notifications />
      <ProfileMenu />
    </header>
  );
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
  return (
    <div className="ls-pop" ref={ref}>
      <Button variant="ghost" icon aria-label={unread ? `การแจ้งเตือน ${unread} รายการใหม่` : "การแจ้งเตือน"} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} className="ls-bell">
        <Bell size={20} />{unread > 0 && <span className="ls-bell__count ox-num">{unread > 9 ? "9+" : unread}</span>}
      </Button>
      {open && (
        <div className="ls-pop__panel ls-noti" role="dialog" aria-label="การแจ้งเตือน">
          <div className="ls-pop__head">
            <strong>การแจ้งเตือน</strong>
            {unread > 0 && <Button variant="ghost" size="sm" onClick={markAll}><CheckDouble size={14} />อ่านทั้งหมดแล้ว</Button>}
          </div>
          {items.length === 0 ? (
            <div className="ls-noti__empty"><Check size={20} /><span>ไม่มีการแจ้งเตือน</span><span className="ox-xs ox-muted">ไม่มีเวลาซ้อนทับและการนำเข้าที่ต้องติดตาม</span></div>
          ) : (
            <ul className="ls-noti__list">
              {items.map((n) => (
                <li key={n.id}>
                  <button type="button" className={`ls-noti__item tone-${n.tone}${seen.includes(n.id) ? "" : " is-unread"}`} onClick={() => { markOne(n.id); setOpen(false); router.push(n.href); }}>
                    <span className="ls-noti__icon">{TONE_ICON[n.tone]}</span>
                    <span className="ls-noti__body">
                      <span className="ls-noti__title">{n.title}</span>
                      <span className="ls-noti__detail">{n.detail}</span>
                      {n.at.includes("Z") && <span className="ls-noti__at">{fmtTs(n.at)}</span>}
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
  const feedback = useFeedback();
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
      <button type="button" className="ls-profile-btn ls-profile-pill" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} aria-label={`เมนูโปรไฟล์: ${me.name}`}>
        <Avatar member={me} large />
        <span className="ls-profile-pill__name">{me.nickname || me.name}</span>
        <ChevronDown size={16} className="ls-profile-pill__chev" />
      </button>
      {open && (
        <div className="ls-pop__panel ls-menu" role="menu" aria-label="เมนูโปรไฟล์">
          <div className="ls-menu__me">
            <button type="button" className="ls-avatar-edit" onClick={() => { setOpen(false); setEditingPhoto(true); }} aria-label="เปลี่ยนรูปโปรไฟล์" title="เปลี่ยนรูปโปรไฟล์">
              <Avatar member={me} large /><span className="ls-avatar-edit__cam" aria-hidden><Camera /></span>
            </button>
            <div style={{ minWidth: 0 }}>
              <div className="ls-truncate" style={{ fontWeight: 600 }}>{me.name}</div>
              <div className="ox-xs ox-muted ls-truncate">@{user.username}</div>
              <div className="ox-row" style={{ gap: 4, marginTop: 4 }}>
                <span className={`ox-badge${isAdmin ? " ox-badge--accent" : ""}`}>{isAdmin ? "Admin" : "Employee"}</span>
                {me.isHost && <span className="ox-badge" style={{ ["--c" as string]: me.color }}>MC</span>}
              </div>
            </div>
          </div>
          <div className="ls-menu__sep" />
          <Link role="menuitem" className="ls-menu__item" href="/schedule/me"><User size={16} />ตารางไลฟ์ของฉัน</Link>
          <Link role="menuitem" className="ls-menu__item" href="/team/summary"><BarChart size={16} />{isAdmin ? "สรุปผลงานทีม" : "สรุปผลงานของฉัน"}</Link>
          <button role="menuitem" type="button" className="ls-menu__item" onClick={() => { const n = !dark; storage.set("live-schedule:theme", n ? "dark" : "light"); apply(n); }}>
            {dark ? <Sun size={16} /> : <Moon size={16} />}{dark ? "ใช้ธีมสว่าง" : "ใช้ธีมมืด"}
          </button>
          <div className="ls-menu__sep" />
          <button role="menuitem" type="button" className="ls-menu__item" onClick={() => { setOpen(false); setEditingPhoto(true); }}><Camera size={16} />เปลี่ยนรูปโปรไฟล์</button>
          <button role="menuitem" type="button" className="ls-menu__item" onClick={() => { setOpen(false); feedback.open("BUG"); }}><ChatIcon size={16} />แจ้งปัญหา / ติดต่อผู้พัฒนา</button>
          <button role="menuitem" type="button" className="ls-menu__item" onClick={() => { setOpen(false); setChanging(true); }}><Shield size={16} />เปลี่ยนรหัสผ่าน</button>
          <button role="menuitem" type="button" className="ls-menu__item ls-menu__logout" onClick={() => { setOpen(false); void logout(); }}><X size={16} />ออกจากระบบ</button>
        </div>
      )}
      {editingPhoto && <AvatarEditor onClose={() => setEditingPhoto(false)} />}
      {changing && (
        <Modal title="เปลี่ยนรหัสผ่าน" onClose={() => setChanging(false)}>
          <ChangePasswordForm onCancel={() => setChanging(false)} onDone={() => { setChanging(false); toast("success", "เปลี่ยนรหัสผ่านแล้ว · เครื่องอื่นที่เคยเข้าสู่ระบบจะถูกออกจากระบบ"); }} />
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
  let data: PublishedData;
  try { data = await readSheet(sheetIdFromUrl(prev?.source?.url) ?? DEFAULT_SHEET_ID, prev); }
  catch (e) { return { ok: false, message: e instanceof Error ? e.message : String(e) }; }
  // ส่งทุกครั้ง (แม้ข้อมูลเหมือนเดิม) เพื่อให้ "ซิงก์ล่าสุด" เป็นเวลาที่ตรวจชีตครั้งล่าสุดจริง
  const r = await backend.adminPublish(data);
  if (!r.ok) return { ok: false, message: errorText(r) };
  return { ok: true, changed: r.changed, kept: data.tabs.filter((t) => t.status === "ERROR_KEPT").map((t) => t.name) };
}

function useRefreshAction() {
  const { refreshAll, isAdmin } = useStore();
  const toast = useToast();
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
    if (sync && !sync.ok) { toast("danger", `ซิงก์จากชีตไม่สำเร็จ: ${sync.message}`); return; }
    if (!ok) { toast("danger", "โหลดข้อมูลไม่สำเร็จ ลองใหม่อีกครั้ง"); return; }
    if (sync?.kept.length) toast("warning", `ซิงก์แล้ว แต่แท็บ ${sync.kept.join(", ")} มีข้อผิดพลาด จึงคงข้อมูลเดิมไว้ (ดูรายละเอียดที่หน้านำเข้าข้อมูล)`);
    else if (sync) toast("success", sync.changed ? "ซิงก์จากชีตแล้ว · อัปเดตตารางล่าสุดให้ทุกคนแล้ว" : "ซิงก์จากชีตแล้ว · ตารางเป็นข้อมูลล่าสุดอยู่แล้ว");
    else toast("success", "อัปเดตข้อมูลล่าสุดแล้ว");
  }, [refreshAll, isAdmin, toast]);
  return { busy, run };
}

function RefreshButton() {
  const { busy, run } = useRefreshAction();
  const { isAdmin } = useStore();
  return (
    <button type="button" className="ls-refresh-btn" aria-label={isAdmin ? "ซิงก์จากชีตทันที" : "รีเฟรชข้อมูล"} title={isAdmin ? "ซิงก์จาก Google Sheets ทันที" : "รีเฟรชข้อมูล"} disabled={busy} onClick={() => void run()}>
      <Refresh size={22} className={busy ? "is-spin" : undefined} />
    </button>
  );
}

/** มือถือ: อยู่บนสุดของหน้าแล้วลากลง ≥ 70px แล้วปล่อย = รีเฟรช (ไม่ทำงานถ้ากำลังเลื่อนในตาราง/เปิดหน้าต่างอยู่) */
function PullToRefresh() {
  const { busy, run } = useRefreshAction();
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
      <span className="sr-only">{busy ? "กำลังรีเฟรช" : pull >= 70 ? "ปล่อยเพื่อรีเฟรช" : "ดึงลงเพื่อรีเฟรช"}</span>
    </div>
  );
}
