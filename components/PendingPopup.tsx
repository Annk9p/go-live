"use client";
// Pop-up รายการที่ค้างอยู่ (อนุมัติ 2026-12-10) — เด้งเมื่อเปิดแอป และเมื่อมีรายการใหม่ระหว่างเปิดแอปอยู่
// MC: ยังไม่กดยืนยันพร้อมไลฟ์ · คำขอไลฟ์แทน · ขาดไลฟ์ · ยังไม่บันทึกยอด · แอดมิน: MC ยังไม่ยืนยันหลังเริ่ม 10 นาที · ขาดไลฟ์
// ปิดแล้วไม่เด้งซ้ำรายการเดิมจนกว่าจะเปิดแอปใหม่ (จำในแท็บนี้เท่านั้น) · รายการยังอยู่ที่กระดิ่งแจ้งเตือน
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useStore } from "@/lib/store";
import { taskText, useLiveTasks } from "@/lib/notifications";
import { POPUP_KINDS } from "@/lib/live-tasks";
import { Button, Modal, PlatformMark } from "./ui";
import { EventModal } from "./ScheduleBoard";
import { useSlotAction } from "./SlotActions";
import type { Schedule } from "@/lib/types";

const SHOWN_KEY = "live-schedule:popup-shown";
const readShown = (): Set<string> => { try { return new Set(JSON.parse(sessionStorage.getItem(SHOWN_KEY) ?? "[]") as string[]); } catch { return new Set(); } };
const writeShown = (s: Set<string>) => { try { sessionStorage.setItem(SHOWN_KEY, JSON.stringify([...s].slice(-300))); } catch { /* ไม่มี sessionStorage */ } };

export function PendingPopup() {
  const { isAdmin, shopsById, membersById } = useStore();
  const { tasks, today } = useLiveTasks();
  const router = useRouter();
  const { busy, run } = useSlotAction();
  const list = useMemo(() => tasks.filter((t) => POPUP_KINDS.has(t.kind)), [tasks]);
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<{ id: string; edit: boolean } | null>(null);

  useEffect(() => {
    const shown = readShown();
    if (list.some((t) => !shown.has(t.key))) setOpen(true);
  }, [list]);

  const close = () => { const shown = readShown(); for (const t of list) shown.add(t.key); writeShown(shown); setOpen(false); };
  const shopName = (s: Schedule) => shopsById.get(s.shopId)?.name ?? s.shopName;
  const who = (s: Schedule) => membersById.get(s.hostId)?.nickname || s.hostName;

  if (detail) return <EventModal id={detail.id} startEditing={detail.edit} onClose={() => setDetail(null)} onOpen={(id) => setDetail({ id, edit: false })} />;
  if (!open || !list.length) return null;
  return <Modal title={<>{isAdmin ? "รายการที่ต้องตรวจสอบ" : "รายการที่ต้องจัดการ"} <span className="ox-muted ox-num">({list.length})</span></>} onClose={close}
    foot={<Button variant="primary" onClick={close}>รับทราบ</Button>}>
    <ul className="ls-pending-list">
      {list.slice(0, 8).map((t) => {
        const x = taskText(t, today, shopName, who);
        return <li key={t.key} className={`is-${x.tone}`}>
          <PlatformMark platform={t.s.platform} size={28} />
          <span className="ls-pending-list__info"><strong>{x.title}</strong><small className="ox-num">{x.detail}</small></span>
          <span className="ls-pending-list__act">
            {t.kind === "CONFIRM" && <Button size="sm" variant="primary" disabled={busy} onClick={() => void run(t.s, "CONFIRM", {}, "ยืนยันพร้อมไลฟ์แล้ว")}>ยืนยันพร้อมไลฟ์</Button>}
            {(t.kind === "REPORT" || t.kind === "MISSED") && <Button size="sm" variant="primary" onClick={() => { close(); setDetail({ id: t.s.id, edit: true }); }}>บันทึกยอด</Button>}
            {t.kind === "HANDOVER_IN" && <Button size="sm" onClick={() => { close(); router.push("/schedule/me"); }}>ไปตอบรับ</Button>}
            {(t.kind === "ADMIN_LATE" || t.kind === "ADMIN_MISSED") && <Button size="sm" onClick={() => { close(); setDetail({ id: t.s.id, edit: false }); }}>ดูรอบ</Button>}
          </span>
        </li>;
      })}
    </ul>
    {list.length > 8 && <p className="ox-xs ox-muted">ยังมีอีก {list.length - 8} รายการ — ดูทั้งหมดที่กระดิ่งแจ้งเตือน</p>}
  </Modal>;
}
