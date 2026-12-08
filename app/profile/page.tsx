"use client";
import { useEffect, useState } from "react";
import { Avatar, Modal, PageHead, useToast } from "@/components/ui";
import { AvatarEditor } from "@/components/AvatarEditor";
import { ChangePasswordForm, useAuth } from "@/components/Auth";
import { useMobileNavMode } from "@/components/MobileNavMode";
import { UserRoundOutline } from "@/components/MobileNavIcons";
import { useStore } from "@/lib/store";
import { LangToggle, useLang } from "@/lib/i18n";
import { storage } from "@/lib/storage";

export default function ProfilePage() {
  const { me, isAdmin } = useStore();
  const { user, logout } = useAuth();
  const { mode, setMode } = useMobileNavMode();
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
  return <div className="ls-profile-page">
    <PageHead icon={<UserRoundOutline />} title={t("โปรไฟล์", "Profile")} />
    <div className="ox-card ls-profile-page__card">
      <button type="button" className="ls-avatar-edit" onClick={() => setEditingPhoto(true)} aria-label={t("เปลี่ยนรูปโปรไฟล์", "Change profile photo")}>
        <Avatar member={me} large />
      </button>
      <div className="ls-profile-page__who"><strong>{me.name}</strong><div className="ox-muted">@{user.username}</div><div className="ls-profile-page__badges"><span className="ox-badge">{isAdmin ? "Admin" : "Employee"}</span>{me.isHost && <span className="ox-badge">MC</span>}</div></div>
    </div>
    {isAdmin && me.isHost && <div className="ox-card ls-profile-page__settings"><strong>{t("มุมมองเมนูมือถือ", "Mobile menu view")}</strong>
      <div className="ls-profile-page__modes" role="group" aria-label={t("มุมมองเมนูมือถือ", "Mobile menu view")}>
        <button type="button" className={mode === "mc" ? "is-active" : ""} aria-pressed={mode === "mc"} onClick={() => setMode("mc")}>MC</button>
        <button type="button" className={mode === "admin" ? "is-active" : ""} aria-pressed={mode === "admin"} onClick={() => setMode("admin")}>Admin</button>
      </div>
    </div>}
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
