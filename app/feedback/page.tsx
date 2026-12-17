"use client";
// แจ้งปัญหา / ติดต่อผู้พัฒนา
// - พนักงาน: ส่งข้อความใหม่ + ดูข้อความของตัวเอง สถานะ และคำตอบจากแอดมิน
// - แอดมิน: กล่องข้อความจากทุกคน · กรองตามสถานะ · ตอบกลับ · เปลี่ยนสถานะ
import { Chat } from "@/components/icons";
import { useCallback, useEffect, useMemo, useState } from "react";
import { backend, errorText, type FeedbackItem, type FeedbackStatus } from "@/lib/backend";
import { useStore } from "@/lib/store";
import { fmtTs } from "@/lib/time";
import { FEEDBACK_KIND, FEEDBACK_STATUS, useFeedback } from "@/components/Feedback";
import { Avatar, Button, EmptyState, Modal, PageHead, Segment, useToast } from "@/components/ui";

type Filter = "OPEN" | FeedbackStatus | "ALL";

export default function FeedbackPage() {
  const { isAdmin: isAdminMode, membersById, can } = useStore();
  // supabase/034: ไม่มีสิทธิ์หมวดแจ้งปัญหา = เห็นเฉพาะของตัวเองเหมือนพนักงาน · ดูได้อย่างเดียว = ตอบ/เปลี่ยนสถานะไม่ได้
  const isAdmin = isAdminMode && can("feedback");
  const { open, sentAt, reloadCount } = useFeedback();
  const [items, setItems] = useState<FeedbackItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("OPEN");

  const load = useCallback(async () => {
    const r = await backend.listFeedback();
    if (!r.ok) { setError(errorText(r)); return; }
    setError(null); setItems(r.items);
  }, []);
  useEffect(() => { void load(); }, [load, sentAt]);

  const counts = useMemo(() => {
    const c = { NEW: 0, SEEN: 0, DONE: 0 };
    for (const x of items ?? []) c[x.status]++;
    return c;
  }, [items]);
  const shown = (items ?? []).filter((x) => !isAdmin || filter === "ALL" || (filter === "OPEN" ? x.status !== "DONE" : x.status === filter));

  return (
    <>
      <PageHead icon={<Chat />} title={isAdmin ? "ข้อความจากทีม" : "แจ้งปัญหา / ติดต่อผู้พัฒนา"}
        desc={isAdmin ? "ปัญหาการใช้งาน ข้อเสนอแนะ และข้อความถึงผู้พัฒนาจากทุกคน · ตอบกลับแล้วผู้ส่งจะเห็นในหน้านี้" : "เจอปัญหา อยากเสนอแนะ หรือมีเรื่องอยากบอก ส่งถึงผู้ดูแลระบบได้เลย · คำตอบจะแสดงที่นี่"}>
        <Button variant="primary" onClick={() => open("BUG")}>ส่งข้อความใหม่</Button>
      </PageHead>

      {isAdmin && (
        <div className="ls-fb-filter">
          <Segment<Filter> label="สถานะ" value={filter} onChange={setFilter} options={[
            { value: "OPEN", label: `ยังไม่เสร็จ (${counts.NEW + counts.SEEN})` },
            { value: "NEW", label: `ใหม่ (${counts.NEW})` },
            { value: "DONE", label: `เสร็จแล้ว (${counts.DONE})` },
            { value: "ALL", label: "ทั้งหมด" },
          ]} />
        </div>
      )}

      {error && <div className="ox-alert ox-alert--danger" role="alert">{error} <Button size="sm" variant="secondary" onClick={() => void load()}>โหลดใหม่</Button></div>}
      {!items && !error && <div className="ox-skeleton" style={{ height: 160 }} />}
      {items && shown.length === 0 && (
        <EmptyState title={isAdmin ? (filter === "OPEN" ? "ไม่มีข้อความที่รอดำเนินการ" : "ไม่มีข้อความ") : "ยังไม่เคยส่งข้อความ"}
          action={!isAdmin ? <Button variant="primary" onClick={() => open("BUG")}>ส่งข้อความแรก</Button> : undefined}>
          {isAdmin ? "เมื่อมีคนแจ้งปัญหาหรือส่งข้อเสนอแนะ จะขึ้นที่นี่" : "แจ้งปัญหาการใช้งาน เสนอแนะ หรือติดต่อผู้พัฒนาได้จากปุ่มด้านบน"}
        </EmptyState>
      )}
      <div className="ls-fb-list">
        {shown.map((x) => (
          <FeedbackCard key={x.id} item={x} admin={isAdmin} canReply={can("feedback", "manage")} color={(x.host_id && membersById.get(x.host_id)?.color) || "#8e8e93"}
            onChanged={(n) => { setItems((cur) => cur?.map((y) => (y.id === n.id ? n : y)) ?? null); reloadCount(); }} />
        ))}
      </div>
    </>
  );
}

function FeedbackCard({ item: x, admin, canReply = admin, color, onChanged }: { item: FeedbackItem; admin: boolean; canReply?: boolean; color: string; onChanged: (x: FeedbackItem) => void }) {
  const toast = useToast();
  const [reply, setReply] = useState(x.reply);
  const [busy, setBusy] = useState(false);
  const [image, setImage] = useState<string | null>(null);
  const member = { id: x.host_id ?? `user:${x.username}`, name: x.display_name, nickname: x.display_name, color };

  async function update(status: FeedbackStatus, withReply: boolean) {
    setBusy(true);
    const text = withReply ? reply.trim() : null;
    const r = await backend.updateFeedback(x.id, status, text);
    setBusy(false);
    if (!r.ok) { toast("danger", errorText(r)); return; }
    onChanged({ ...x, status, ...(text === null ? {} : { reply: text, replied_at: new Date().toISOString() }) });
    toast("success", withReply ? "ส่งคำตอบแล้ว" : `เปลี่ยนสถานะเป็น “${FEEDBACK_STATUS[status]}” แล้ว`);
  }
  async function showImage() {
    const r = await backend.feedbackImage(x.id);
    if (r.ok && r.image) setImage(r.image); else toast("danger", "เปิดรูปไม่ได้");
  }

  return (
    <article className={`ls-fb-card is-${x.status.toLowerCase()}`}>
      <header className="ls-fb-card__head">
        <Avatar member={member} />
        <div className="ls-fb-card__who">
          <strong className="ls-truncate">{admin ? x.display_name : FEEDBACK_KIND[x.kind]}</strong>
          <span className="ox-xs ox-muted">{fmtTs(x.created_at)}{admin && ` · @${x.username}`}</span>
        </div>
        <span className="ls-fb-badges">
          {admin && <span className={`ox-badge ls-fb-kind is-${x.kind.toLowerCase()}`}>{FEEDBACK_KIND[x.kind]}</span>}
          <span className={`ox-badge ls-fb-status is-${x.status.toLowerCase()}`}>{FEEDBACK_STATUS[x.status]}</span>
        </span>
      </header>
      <p className="ls-fb-card__msg">{x.message}</p>
      {(x.has_image || admin) && (
        <div className="ls-fb-card__meta ox-xs ox-muted">
          {x.has_image && <button type="button" className="ls-linkbtn" onClick={() => void showImage()}>ดูรูปที่แนบ</button>}
          {admin && x.page && <span>หน้า {x.page}</span>}
          {admin && x.device && <span>{x.device}</span>}
          {admin && x.app_version && <span>เวอร์ชัน {x.app_version}</span>}
        </div>
      )}
      {!admin && x.reply && (
        <div className="ls-fb-reply"><div className="ox-xs ox-muted">คำตอบจากผู้ดูแลระบบ{x.replied_at ? ` · ${fmtTs(x.replied_at)}` : ""}</div><p>{x.reply}</p></div>
      )}
      {admin && !canReply && x.reply && (
        <div className="ls-fb-reply"><div className="ox-xs ox-muted">คำตอบจากผู้ดูแลระบบ{x.replied_at ? ` · ${fmtTs(x.replied_at)}` : ""}</div><p>{x.reply}</p></div>
      )}
      {admin && canReply && (
        <div className="ls-fb-admin">
          <textarea className="ox-control" rows={2} maxLength={2000} placeholder="ตอบกลับผู้ส่ง (ผู้ส่งเห็นข้อความนี้)" value={reply} onChange={(e) => setReply(e.target.value)} aria-label="ตอบกลับ" />
          <div className="ls-fb-admin__actions">
            {x.status === "NEW" && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void update("SEEN", false)}>กำลังดำเนินการ</Button>}
            {x.status !== "DONE"
              ? <Button size="sm" variant="secondary" disabled={busy} onClick={() => void update("DONE", false)}>เสร็จแล้ว</Button>
              : <Button size="sm" variant="ghost" disabled={busy} onClick={() => void update("SEEN", false)}>เปิดใหม่</Button>}
            <Button size="sm" variant="primary" disabled={busy || !reply.trim() || reply.trim() === x.reply} onClick={() => void update(x.status === "NEW" ? "SEEN" : x.status, true)}>ส่งคำตอบ</Button>
          </div>
        </div>
      )}
      {image && <Modal title="รูปที่แนบ" onClose={() => setImage(null)} wide><img src={image} alt="รูปที่แนบ" className="ls-fb-full" /></Modal>}
    </article>
  );
}
