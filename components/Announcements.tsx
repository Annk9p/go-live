"use client";
// ประกาศ: โหลดรายการ · การ์ด · หน้าต่างอ่าน (เปิดอ่าน ≠ รับทราบ ต้องกดปุ่ม "รับทราบ") · ฟอร์มสร้างประกาศของแอดมิน
// ข้อมูลจริงจาก supabase/012-announcements.sql · ถ้ายังไม่ได้ติดตั้ง SQL จะได้สถานะ "not_ready" แล้วหน้าแสดง Coming Soon
import { useCallback, useEffect, useState } from "react";
import { backend, errorText } from "@/lib/backend";
import { linkParts, needsAck, summaryParts, type Announcement, type AnnouncementPriority } from "@/lib/announcements";
import { useLang } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import { fmtTs } from "@/lib/time";
import { Button, Field, Modal, useToast } from "./ui";
import { CheckCircle, User } from "./icons";

export type AnnouncementsState = "loading" | "ready" | "not_ready" | "error";

export function useAnnouncements() {
  const [items, setItems] = useState<Announcement[]>([]);
  const [unacked, setUnacked] = useState(0);
  const [state, setState] = useState<AnnouncementsState>("loading");
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    const r = await backend.listAnnouncements();
    if (r.ok) { setItems(r.items); setUnacked(r.unacked); setState("ready"); setError(null); return; }
    if (r.error === "NOT_READY" || r.error === "OFF") { setState("not_ready"); return; }
    setError(errorText(r)); setState("error");
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { items, unacked, state, error, reload };
}

export function PriorityBadge({ priority }: { priority: AnnouncementPriority }) {
  const { t } = useLang();
  const label = priority === "URGENT" ? t("ด่วน", "Urgent") : priority === "IMPORTANT" ? t("สำคัญ", "Important") : t("ทั่วไป", "General");
  return <span className={`ls-ann-priority is-${priority.toLowerCase()}`}>{label}</span>;
}

/** ข้อความประกาศที่มีลิงก์ → กดได้ (เปิดแท็บใหม่) */
function Linked({ parts }: { parts: { text: string; href?: string }[] }) {
  return <>{parts.map((x, i) => x.href ? <a key={i} href={x.href} target="_blank" rel="noopener noreferrer">{x.text}</a> : <span key={i}>{x.text}</span>)}</>;
}

/** การ์ดประกาศ: ระดับ · หัวข้อ · สรุป · วันที่ · ผู้ประกาศ · ปุ่ม */
export function AnnouncementCard({ a, onOpen }: { a: Announcement; onOpen(): void }) {
  const { t } = useLang();
  const pending = needsAck(a);
  return <article className={`ls-ann-card${pending ? " is-pending" : ""} is-${a.priority.toLowerCase()}`}>
    <div className="ls-ann-card__top">
      <PriorityBadge priority={a.priority} />
      {!pending && a.requires_ack && <span className="ls-ann-acked"><CheckCircle size={13} />{t("รับทราบแล้ว", "Acknowledged")}</span>}
    </div>
    <h3>{a.title}</h3>
    {a.body.trim() && <p className="ls-ann-card__summary"><Linked parts={summaryParts(a.body)} /></p>}
    <div className="ls-ann-card__meta"><span>{fmtTs(a.publish_at)}</span><span><User size={13} />{a.author}</span>
      {a.ack_count != null && <span>{t(`รับทราบแล้ว ${a.ack_count} คน`, `${a.ack_count} acknowledged`)}</span>}</div>
    <button type="button" className={`ls-ann-card__btn${pending ? " is-primary" : ""}`} onClick={onOpen}>
      {pending ? t("อ่านและรับทราบ", "Read & acknowledge") : t("อ่านประกาศ", "Read")}
    </button>
  </article>;
}

/** หน้าต่างอ่านประกาศ — เปิดแล้วบันทึกว่า "อ่านแล้ว" เท่านั้น ต้องกดปุ่มรับทราบเอง */
export function AnnouncementModal({ a, onClose, onChanged }: { a: Announcement; onClose(): void; onChanged(): void }) {
  const { t } = useLang();
  const { isAdmin: isAdminMode, can } = useStore();
  const isAdmin = isAdminMode && can("announcements", "manage");
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!a.read_at) void backend.readAnnouncement(a.id); }, [a.id, a.read_at]);
  const ack = async () => {
    setBusy(true);
    const r = await backend.ackAnnouncement(a.id);
    setBusy(false);
    if (!r.ok) { toast("danger", errorText(r)); return; }
    toast("success", t("บันทึกการรับทราบแล้ว", "Acknowledged"));
    onChanged(); onClose();
  };
  const archive = async () => {
    if (!window.confirm(t("เก็บประกาศนี้เข้าคลัง? ทุกคนจะไม่เห็นประกาศนี้อีก", "Archive this announcement? Nobody will see it any more."))) return;
    setBusy(true);
    const r = await backend.archiveAnnouncement(a);
    setBusy(false);
    if (!r.ok) { toast("danger", errorText(r)); return; }
    toast("success", t("เก็บประกาศเข้าคลังแล้ว", "Announcement archived"));
    onChanged(); onClose();
  };
  return <Modal title={<span className="ls-ann-modal__title"><PriorityBadge priority={a.priority} />{a.title}</span>} onClose={onClose}
    foot={<>
      {isAdmin && <Button variant="ghost" disabled={busy} onClick={() => void archive()}>{t("เก็บเข้าคลัง", "Archive")}</Button>}
      <span style={{ flex: 1 }} />
      {needsAck(a)
        ? <Button variant="primary" disabled={busy} onClick={() => void ack()}><CheckCircle size={16} />{t("รับทราบ", "Acknowledge")}</Button>
        : <Button onClick={onClose}>{t("ปิด", "Close")}</Button>}
    </>}>
    <div className="ls-ann-modal">
      <div className="ls-ann-card__meta"><span>{fmtTs(a.publish_at)}</span><span><User size={13} />{a.author}</span></div>
      {a.body.trim() ? <p className="ls-ann-modal__body"><Linked parts={linkParts(a.body)} /></p> : <p className="ox-muted">{t("ไม่มีรายละเอียดเพิ่มเติม", "No further details")}</p>}
      {a.acked_at && <p className="ls-ann-acked"><CheckCircle size={14} />{t(`รับทราบแล้วเมื่อ ${fmtTs(a.acked_at)}`, `Acknowledged ${fmtTs(a.acked_at)}`)}</p>}
      {isAdmin && a.ack_count != null && <p className="ox-muted ox-xs">{t(`รับทราบแล้ว ${a.ack_count} คน`, `${a.ack_count} people acknowledged`)}</p>}
    </div>
  </Modal>;
}

/** แอดมิน: สร้างประกาศใหม่ (เผยแพร่ทันที) */
export function AnnouncementForm({ onClose, onCreated }: { onClose(): void; onCreated(): void }) {
  const { t } = useLang();
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [priority, setPriority] = useState<AnnouncementPriority>("NORMAL");
  const [requiresAck, setRequiresAck] = useState(true);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!title.trim()) { toast("danger", t("กรุณาใส่หัวข้อประกาศ", "Please enter a title")); return; }
    setBusy(true);
    const r = await backend.createAnnouncement({ title: title.trim(), body: body.trim(), priority, requires_ack: requiresAck });
    setBusy(false);
    if (!r.ok) { toast("danger", errorText(r)); return; }
    toast("success", t("เผยแพร่ประกาศแล้ว", "Announcement published"));
    onCreated(); onClose();
  };
  return <Modal title={t("สร้างประกาศ", "New announcement")} onClose={onClose}
    foot={<><Button onClick={onClose}>{t("ยกเลิก", "Cancel")}</Button><Button variant="primary" disabled={busy} onClick={() => void save()}>{t("เผยแพร่ประกาศ", "Publish")}</Button></>}>
    <div className="ox-stack">
      <Field label={t("หัวข้อ", "Title")} required htmlFor="ann-title">
        <input id="ann-title" className="ox-control" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </Field>
      <Field label={t("รายละเอียด", "Details")} htmlFor="ann-body">
        <textarea id="ann-body" className="ox-control" rows={6} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <Field label={t("ระดับความสำคัญ", "Priority")} htmlFor="ann-priority">
        <select id="ann-priority" className="ox-control" value={priority} onChange={(e) => setPriority(e.target.value as AnnouncementPriority)}>
          <option value="URGENT">{t("ด่วน", "Urgent")}</option>
          <option value="IMPORTANT">{t("สำคัญ", "Important")}</option>
          <option value="NORMAL">{t("ทั่วไป", "General")}</option>
        </select>
      </Field>
      <label className="ox-check"><input type="checkbox" checked={requiresAck} onChange={(e) => setRequiresAck(e.target.checked)} />{t("ทุกคนต้องกดรับทราบ", "Everyone must acknowledge")}</label>
    </div>
  </Modal>;
}
