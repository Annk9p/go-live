"use client";
import { EmptyState, PageHead } from "@/components/ui";
import { MegaphoneOutline } from "@/components/MobileNavIcons";
import { useLang } from "@/lib/i18n";

export default function AnnouncementsPage() {
  const { t } = useLang();
  return <>
    <PageHead icon={<MegaphoneOutline />} title={t("ประกาศ", "Announcements")} />
    <EmptyState title={t("ยังไม่มีประกาศ", "No announcements yet")} />
  </>;
}
