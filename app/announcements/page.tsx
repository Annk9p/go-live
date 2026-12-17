"use client";
// ประกาศ — ทุกคน: ดูประกาศที่ยังไม่รับทราบ + ย้อนหลังทั้งหมด · แอดมิน: สร้างประกาศ / เก็บเข้าคลัง / ดูจำนวนคนที่รับทราบ
import { useMemo, useState } from "react";
import { Button, EmptyState, PageHead, Segment } from "@/components/ui";
import { MegaphoneOutline } from "@/components/MobileNavIcons";
import { AnnouncementCard, AnnouncementForm, AnnouncementModal, useAnnouncements } from "@/components/Announcements";
import { pendingAcks, type Announcement } from "@/lib/announcements";
import { useLang } from "@/lib/i18n";
import { useStore } from "@/lib/store";

type Filter = "PENDING" | "ALL";

export default function AnnouncementsPage() {
  const { t } = useLang();
  const { isAdmin: isAdminMode, can } = useStore();
  const isAdmin = isAdminMode && can("announcements", "manage");   // supabase/034: สร้าง/เก็บประกาศได้เมื่อมีสิทธิ์จัดการประกาศ
  const ann = useAnnouncements();
  const pending = useMemo(() => pendingAcks(ann.items), [ann.items]);
  const [filter, setFilter] = useState<Filter | null>(null);
  const shownFilter: Filter = filter ?? (pending.length > 0 ? "PENDING" : "ALL");
  const shown = shownFilter === "PENDING" ? pending : ann.items;
  const [open, setOpen] = useState<Announcement | null>(null);
  const [creating, setCreating] = useState(false);

  return <>
    <PageHead icon={<MegaphoneOutline />} title={t("ประกาศ", "Announcements")}
      desc={isAdmin ? t("สร้างประกาศถึงทีม และดูว่าใครรับทราบแล้ว", "Post announcements to the team and track acknowledgements") : t("อ่านแล้วกด “รับทราบ” เพื่อยืนยันว่าเห็นประกาศแล้ว", "Read, then tap “Acknowledge” to confirm")}>
      {isAdmin && ann.state === "ready" && <Button variant="primary" onClick={() => setCreating(true)}>{t("สร้างประกาศ", "New announcement")}</Button>}
    </PageHead>

    {ann.state === "loading" && <div className="ox-skeleton" style={{ height: 160 }} />}
    {ann.state === "not_ready" && <EmptyState title={t("ระบบประกาศกำลังจะเปิดใช้งาน", "Announcements are coming soon")}>{t("ประกาศที่ต้องกดรับทราบจะแสดงที่นี่", "Announcements to acknowledge will show up here")}</EmptyState>}
    {ann.state === "error" && <div className="ox-alert ox-alert--danger" role="alert">{ann.error} <Button size="sm" onClick={() => void ann.reload()}>{t("โหลดใหม่", "Retry")}</Button></div>}
    {ann.state === "ready" && <>
      {ann.items.length > 0 && <div className="ls-ann-filter">
        <Segment<Filter> label={t("ตัวกรองประกาศ", "Filter")} value={shownFilter} onChange={setFilter} options={[
          { value: "PENDING", label: t(`ยังไม่รับทราบ (${pending.length})`, `To acknowledge (${pending.length})`) },
          { value: "ALL", label: t(`ทั้งหมด (${ann.items.length})`, `All (${ann.items.length})`) },
        ]} />
      </div>}
      {shown.length === 0
        ? <EmptyState title={ann.items.length === 0 ? t("ยังไม่มีประกาศ", "No announcements yet") : t("รับทราบครบทุกประกาศแล้ว", "You're all caught up")}
            action={isAdmin && ann.items.length === 0 ? <Button variant="primary" onClick={() => setCreating(true)}>{t("สร้างประกาศแรก", "Post the first announcement")}</Button> : undefined} />
        : <div className="ls-ann-list">{shown.map((a) => <AnnouncementCard key={a.id} a={a} onOpen={() => setOpen(a)} />)}</div>}
    </>}

    {open && <AnnouncementModal a={open} onClose={() => setOpen(null)} onChanged={() => void ann.reload()} />}
    {creating && <AnnouncementForm onClose={() => setCreating(false)} onCreated={() => { setFilter("ALL"); void ann.reload(); }} />}
  </>;
}
