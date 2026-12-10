"use client";
import { useEffect, useState } from "react";
import { Avatar, Modal, PageHead, PlatformMark, useToast } from "@/components/ui";
import { ALL_PLATFORMS, togglePlatform } from "@/lib/mc-platforms";
import { errorText } from "@/lib/backend";
import type { PlatformCode } from "@/lib/types";
import { AvatarEditor } from "@/components/AvatarEditor";
import { PushSettings } from "@/components/PushSettings";
import { ChangePasswordForm, useAuth } from "@/components/Auth";
import { ModeSwitch } from "@/components/AppShell";
import { UserRoundOutline } from "@/components/MobileNavIcons";
import { useStore } from "@/lib/store";
import { LangToggle, useLang } from "@/lib/i18n";
import { storage } from "@/lib/storage";

export default function ProfilePage() {
  const { me, isAdmin, canSwitchMode, myPlatforms, setMyPlatforms } = useStore();
  const [pfBusy, setPfBusy] = useState<PlatformCode | null>(null);
  const { user, logout } = useAuth();
  const { t } = useLang();
  const toast = useToast();
  const [dark, setDark] = useState<boolean | null>(null);
  const [editingPhoto, setEditingPhoto] = useState(false);
  const [changing, setChanging] = useState(false);
  useEffect(() => {
    const saved = storage.get<"light" | "dark">("live-schedule:theme");
    setDark(saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches);
  }, []);
  function toggleTheme() {
    const next = !dark;
    storage.set("live-schedule:theme", next ? "dark" : "light");
    document.documentElement.setAttribute("data-theme", next ? "dark" : "light");
    document.documentElement.classList.toggle("dark", next);
    setDark(next);
  }
  async function flipPlatform(p: PlatformCode) {
    const next = togglePlatform(myPlatforms, p);
    if (!next) { toast("warning", t("ต้องเปิดไว้อย่างน้อย 1 แพลตฟอร์ม", "Keep at least one platform on")); return; }
    setPfBusy(p);
    const r = await setMyPlatforms(next);
    setPfBusy(null);
    if (!r.ok) toast("danger", r.error === "NOT_READY" ? t("ยังเปิด/ปิดแพลตฟอร์มไม่ได้ — แจ้งแอดมินให้รัน supabase/023-mc-platforms.sql", "Not available yet — ask an admin to run supabase/023-mc-platforms.sql") : errorText(r));
  }
  return <div className="ls-profile-page">
    <PageHead icon={<UserRoundOutline />} title={t("โปรไฟล์", "Profile")} />
    <div className="ox-card ls-profile-page__card">
      <button type="button" className="ls-avatar-edit" onClick={() => setEditingPhoto(true)} aria-label={t("เปลี่ยนรูปโปรไฟล์", "Change profile photo")}>
        <Avatar member={me} large />
      </button>
      <div className="ls-profile-page__who"><strong>{me.name}</strong><div className="ox-muted">@{user.username}</div><div className="ls-profile-page__badges"><span className="ox-badge">{isAdmin ? "Admin" : "MC"}</span>{isAdmin && me.isHost && <span className="ox-badge">MC</span>}</div></div>
    </div>
    {canSwitchMode && <div className="ox-card ls-profile-page__settings"><strong>{t("โหมดการใช้งาน", "App mode")}</strong>
      <p className="ox-xs ox-muted" style={{ margin: 0 }}>{t("โหมด MC = ใช้งานแบบ MC ทั่วไป · โหมดแอดมิน = จัดการทีมและตาราง", "MC mode = use the app as an MC · Admin mode = manage the team and schedule")}</p>
      <ModeSwitch inline />
    </div>}
    {/* แพลตฟอร์มที่ไลฟ์ (supabase/023) · แอดมินตั้งค่าเริ่มต้นให้ · MC เปิด/ปิดเองได้ · ปิด = ไม่แสดงเมนู/ตารางรวม/Slot ว่างของแพลตฟอร์มนั้น */}
    {me.isHost && !isAdmin && <div className="ox-card ls-profile-page__settings ls-profile-pf"><strong>{t("แพลตฟอร์มที่ไลฟ์", "Platforms I go live on")}</strong>
      <p className="ox-xs ox-muted" style={{ margin: 0 }}>{t("ปิดแพลตฟอร์มที่ไม่ได้ไลฟ์ จะไม่เห็นเมนู ตารางรวม และ Slot ว่างของแพลตฟอร์มนั้น (รอบของตัวเองยังเห็นครบ)", "Turn off platforms you don't use: their menus, team schedule and open slots are hidden (your own rounds still show)")}</p>
      {ALL_PLATFORMS.map((p) => { const on = myPlatforms.includes(p); return <label key={p} className="ls-profile-pf__row">
        <PlatformMark platform={p} size={28} /><span>{p === "SHOPEE" ? "Shopee" : "TikTok"}</span>
        <span className={`ls-switch${on ? " is-on" : ""}`}><input type="checkbox" role="switch" checked={on} disabled={pfBusy !== null} aria-label={p === "SHOPEE" ? "Shopee" : "TikTok"} onChange={() => void flipPlatform(p)} /><i aria-hidden /></span>
      </label>; })}
    </div>}
    <PushSettings />
    <div className="ox-card ls-profile-page__settings">
      <button type="button" onClick={() => setEditingPhoto(true)}>{t("เปลี่ยนรูปโปรไฟล์", "Change profile photo")}</button>
      <button type="button" onClick={() => setChanging(true)}>{t("เปลี่ยนรหัสผ่าน", "Change password")}</button>
      <button type="button" onClick={toggleTheme}>{dark ? t("ใช้ธีมสว่าง", "Light theme") : t("ใช้ธีมมืด", "Dark theme")}</button>
      <div className="ls-profile-page__lang"><span>{t("ภาษา", "Language")}</span><LangToggle /></div>
      <button type="button" className="ls-profile-page__logout" onClick={() => void logout()}>{t("ออกจากระบบ", "Sign out")}</button>
    </div>
    {editingPhoto && <AvatarEditor onClose={() => setEditingPhoto(false)} />}
    {changing && <Modal title={t("เปลี่ยนรหัสผ่าน", "Change password")} onClose={() => setChanging(false)}>
      <ChangePasswordForm onCancel={() => setChanging(false)} onDone={() => { setChanging(false); toast("success", t("เปลี่ยนรหัสผ่านแล้ว · เครื่องอื่นที่เคยเข้าสู่ระบบจะถูกออกจากระบบ", "Password changed · other devices will be signed out")); }} />
    </Modal>}
  </div>;
}
