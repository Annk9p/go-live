"use client";
// การแจ้งเตือนในแถบบน — คำนวณจากข้อมูลจริงในระบบ (ไม่มีรายการปลอม)
// MC: ไลฟ์ถัดไปของตัวเอง · ทุกคน: Conflict ที่ยังไม่ถึงเวลา (MC เห็นเฉพาะที่เกี่ยวกับตัวเอง) · Admin: ผลการนำเข้า / Auto Sync
import { useCallback, useEffect, useMemo, useState } from "react";
import { useStore } from "./store";
import { useVisibility } from "./visibility";
import { absInterval, addDays, dayIndex, fmtD, nowBangkokMinutes, todayBangkok } from "./time";
import { storage } from "./storage";
import { conflictKey, REASON_LABEL } from "./conflicts";
import { CANCEL_KIND_LABEL, CANCEL_LEAD_SHORT } from "./slot-actions";
import { adminTasks, mcTasks, type LiveTask } from "./live-tasks";
import { isFinished } from "./live-report";
import type { Schedule } from "./types";

export type NotiTone = "info" | "danger" | "warning" | "success";
export interface Noti { id: string; tone: NotiTone; title: string; detail: string; at: string; href: string }

const pfName = (p: string) => (p === "SHOPEE" ? "Shopee" : "TikTok");

/** ข้อความของรายการที่ต้องจัดการ (ใช้ทั้งกระดิ่งและ Pop-up) */
export function taskText(t: LiveTask, today: string, shopName: (s: Schedule) => string, who: (s: Schedule) => string): { tone: NotiTone; title: string; detail: string } {
  const s = t.s;
  const when = `${s.date === today ? "วันนี้" : fmtD(s.date)} ${s.startTime}–${s.endTime} · ${pfName(s.platform)} · ${shopName(s)}`;
  switch (t.kind) {
    case "CONFIRM": return (t.minutes ?? 0) > 0
      ? { tone: "warning", title: `อีก ${t.minutes} นาทีถึงเวลาไลฟ์ — ยังไม่กดยืนยัน`, detail: when }
      : { tone: "danger", title: "ถึงเวลาไลฟ์แล้ว — ยังไม่กดยืนยัน", detail: `${when} · กดยืนยันได้จนจบรอบ ไม่ยืนยัน = ขาดไลฟ์` };
    case "HANDOVER_IN": return { tone: "warning", title: `${s.action?.ownerName ?? "MC"} ขอให้คุณไลฟ์แทน`, detail: `${when} — กดรับ/ไม่รับที่หน้าแรก` };
    case "MISSED": return { tone: "danger", title: "ขาดไลฟ์ — ไม่ได้กดยืนยัน", detail: `${when} · ถ้าไลฟ์จริง ให้บันทึกยอดขาย` };
    case "REPORT": return { tone: "warning", title: "จบไลฟ์แล้ว — ยังไม่บันทึกยอดขาย", detail: when };
    case "OPEN_SLOT": return { tone: "info", title: "มี Slot ว่างให้จอง", detail: `${when} · เดิมของ ${s.action?.ownerName ?? s.hostName}` };
    case "ADMIN_LATE": return { tone: "danger", title: `${who(s)} ยังไม่ยืนยัน — เลยเวลาเริ่ม ${t.minutes} นาที`, detail: `${when} · ตรวจสอบว่า MC อยู่ไหม` };
    case "ADMIN_HANDOVER": return { tone: "info", title: `${s.action?.ownerName ?? who(s)} ขอให้ ${s.action?.handoverToName ?? ""} ไลฟ์แทน (รอตอบ)`, detail: `${when}${s.action?.note ? ` · “${s.action.note}”` : ""}` };
    case "ADMIN_MISSED": return { tone: "danger", title: `${who(s)} ขาดไลฟ์ (ไม่ยืนยัน · ไม่บันทึกผล)`, detail: when };
  }
}

/** รายการที่ต้องจัดการตอนนี้ — MC (โหมด MC) หรือแอดมิน (โหมดแอดมิน) · คำนวณใหม่ทุก 30 วินาที */
export function useLiveTasks() {
  const { db, me, isAdmin, myPlatforms, dismissedSlots, slotActionsState, reportsState } = useStore();
  const [tick, setTick] = useState(0);
  useEffect(() => { const id = setInterval(() => setTick((t) => t + 1), 30_000); return () => clearInterval(id); }, []);
  return useMemo(() => {
    void tick;
    const today = todayBangkok();
    const nowAbs = dayIndex(today) * 1440 + nowBangkokMinutes();
    const actionsOn = slotActionsState === "ready";
    const tasks = isAdmin ? adminTasks(db.schedules, nowAbs, actionsOn)
      : me.isHost ? mcTasks(me.id, db.schedules, nowAbs, { platforms: myPlatforms, dismissed: dismissedSlots, actionsOn, reportsOn: reportsState === "ready" }) : [];
    return { tasks, today, nowAbs };
  }, [tick, db.schedules, me.id, me.isHost, isAdmin, myPlatforms, dismissedSlots, slotActionsState, reportsState]);
}

export function useNotifications() {
  const { db, me, isAdmin, conflicts, schedulesById, shopsById, membersById } = useStore();
  const { schedules } = useVisibility();
  const live = useLiveTasks();
  const [tick, setTick] = useState(0);
  useEffect(() => { const id = setInterval(() => setTick((t) => t + 1), 60_000); return () => clearInterval(id); }, []);

  const items = useMemo<Noti[]>(() => {
    void tick;
    const today = todayBangkok();
    const nowAbs = dayIndex(today) * 1440 + nowBangkokMinutes();
    const horizon = dayIndex(addDays(today, 7)) * 1440;
    const out: Noti[] = [];
    const shopName = (id: string, fallback: string) => shopsById.get(id)?.name ?? fallback;

    if (me.isHost) {
      const next = schedules
        .filter((s) => s.hostId === me.id && s.status !== "CANCELLED" && !isFinished(s, nowAbs))
        .sort((a, b) => absInterval(a)[0] - absInterval(b)[0])[0];
      if (next) {
        const live = absInterval(next)[0] <= nowAbs;
        out.push({
          id: `next:${next.id}`, tone: live ? "success" : "info",
          title: live ? "คุณกำลังไลฟ์อยู่ตอนนี้" : "ไลฟ์ถัดไปของคุณ",
          detail: `${next.date === today ? "วันนี้" : fmtD(next.date)} ${next.startTime}–${next.endTime} · ${pfName(next.platform)} · ${shopName(next.shopId, next.shopName)}`,
          at: `${next.date}T${next.startTime}`, href: `/schedule/me?date=${next.date}&open=${next.id}`,
        });
      }
    }

    // รายการที่ต้องจัดการ (supabase/017 · 018 · 024): ยืนยันพร้อมไลฟ์ · คำขอไลฟ์แทน · ขาดไลฟ์ · บันทึกยอด · Slot ว่าง · MC ไม่ยืนยัน (แอดมิน)
    // ใช้ตารางทั้งหมด ไม่กรองตามสิทธิ์การมองเห็น เพราะเป็นรายการถึงฉัน/รอบของฉัน
    const who = (s: Schedule) => membersById.get(s.hostId)?.nickname || s.hostName;
    for (const t of live.tasks) {
      const x = taskText(t, today, (s) => shopName(s.shopId, s.shopName), who);
      const s = t.s;
      const href = t.kind === "HANDOVER_IN" || t.kind === "OPEN_SLOT" || t.kind === "CONFIRM" ? "/schedule/me"
        : isAdmin ? `/schedule/team?date=${s.date}&open=${s.id}` : `/schedule/me?date=${s.date}&open=${s.id}`;
      out.push({ id: t.key, ...x, at: t.kind === "HANDOVER_IN" ? s.action?.handoverAt ?? "" : `${s.date}T${s.startTime}`, href });
    }

    const pairs = conflicts.pairs
      .map(([a, b]) => [schedulesById.get(a), schedulesById.get(b)] as const)
      .filter((x): x is readonly [NonNullable<typeof x[0]>, NonNullable<typeof x[1]>] => !!x[0] && !!x[1])
      .filter(([a, b]) => Math.max(absInterval(a)[1], absInterval(b)[1]) > nowAbs && Math.min(absInterval(a)[0], absInterval(b)[0]) < horizon)
      .filter(([a, b]) => isAdmin || a.hostId === me.id || b.hostId === me.id)
      .sort((x, y) => absInterval(x[0])[0] - absInterval(y[0])[0]);
    for (const [a, b] of pairs.slice(0, 6)) {
      const who = (s: typeof a) => membersById.get(s.hostId)?.nickname || s.hostName;
      out.push({
        id: `conflict:${a.id}|${b.id}`, tone: "danger", title: REASON_LABEL[conflicts.reasons.get(conflictKey(a.id, b.id)) ?? "HOST"],
        detail: `${fmtD(a.date)} ${a.startTime}–${a.endTime} ${pfName(a.platform)} ${shopName(a.shopId, a.shopName)} (${who(a)}) ซ้อนกับ ${b.startTime}–${b.endTime} ${pfName(b.platform)} ${shopName(b.shopId, b.shopName)} (${who(b)})`,
        at: `${a.date}T${a.startTime}`, href: `/schedule/team?date=${a.date}&open=${a.id}`,
      });
    }
    if (pairs.length > 6) {
      out.push({ id: `conflict-more:${pairs.length}`, tone: "danger", title: `Conflict อีก ${pairs.length - 6} คู่ใน 7 วันข้างหน้า`, detail: "ดูรายการทั้งหมดที่หน้าภาพรวมระบบ", at: "", href: isAdmin ? "/admin/dashboard" : "/schedule/team" });
    }

    if (isAdmin) {
      // MC ยกเลิก / ส่งต่อรอบใน 3 วันที่ผ่านมา
      const since = new Date(Date.now() - 3 * 86400_000).toISOString();
      const recent = db.schedules.filter((s) => s.action?.cancelKind && s.action.cancelKind !== "NO_SHOW" && (s.action.cancelledAt ?? "") >= since)
        .sort((a, b) => (b.action!.cancelledAt ?? "").localeCompare(a.action!.cancelledAt ?? ""));
      for (const s of recent.slice(0, 8)) {
        const a = s.action!;
        out.push({
          id: `cancel:${s.id}:${a.cancelledAt}`, tone: a.cancelLead === "UNDER_4H" ? "danger" : "warning",
          title: `${a.ownerName} ${CANCEL_KIND_LABEL[a.cancelKind!]}${a.cancelKind === "HANDOVER" ? ` → ${a.handoverToName}` : ""} (${a.cancelLead ? CANCEL_LEAD_SHORT[a.cancelLead] : ""})`,
          detail: `${fmtD(s.date)} ${s.startTime}–${s.endTime} · ${pfName(s.platform)} · ${shopName(s.shopId, s.shopName)}${a.note ? ` · “${a.note}”` : ""}`,
          at: a.cancelledAt ?? "", href: "/admin/reports",
        });
      }
      // MC จอง Slot ว่าง (supabase/018)
      for (const s of db.schedules.filter((x) => x.action?.bookedBy && (x.action.bookedAt ?? "") >= since).slice(0, 8)) {
        const a = s.action!;
        out.push({
          id: `booked:${s.id}:${a.bookedAt}`, tone: "success", title: `${a.bookedByName ?? a.bookedBy} จอง Slot ว่าง (เดิมของ ${a.ownerName})`,
          detail: `${fmtD(s.date)} ${s.startTime}–${s.endTime} · ${pfName(s.platform)} · ${shopName(s.shopId, s.shopName)}`,
          at: a.bookedAt ?? "", href: "/admin/reports",
        });
      }
      const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
      for (const b of db.imports.filter((x) => x.createdAt >= weekAgo).slice(0, 5)) {
        if (b.status === "SKIPPED_NO_CHANGE") continue;
        const scope = `${b.scope.month} · ${pfName(b.scope.platform)} · ${b.scope.shopId === "ALL" ? "ทุกร้าน" : shopName(b.scope.shopId, b.scope.shopId)}`;
        out.push(b.status === "REJECTED"
          ? { id: `import:${b.id}`, tone: "danger", title: "นำเข้าไม่สำเร็จ — ข้อมูลเดิมไม่ถูกแทนที่", detail: `${b.sourceName} · ${scope} · ${b.errorCount} ข้อผิดพลาด`, at: b.createdAt, href: "/admin/import?tab=errors" }
          : { id: `import:${b.id}:${b.status}`, tone: b.status === "ROLLED_BACK" ? "warning" : "success", title: b.status === "ROLLED_BACK" ? "ย้อนกลับการนำเข้าแล้ว" : "นำเข้าข้อมูลสำเร็จ", detail: `${b.sourceName} · ${scope} · +${b.added} −${b.removed}`, at: b.createdAt, href: "/admin/import?tab=history" });
      }
      for (const src of db.sources.filter((s) => s.enabled && s.lastStatus && /ล้มเหลว|ไม่ผ่าน/.test(s.lastStatus))) {
        out.push({ id: `sync:${src.id}:${src.lastSyncedAt}`, tone: "warning", title: "Auto Sync มีปัญหา", detail: `${src.name} · ${src.lastStatus}`, at: src.lastSyncedAt ?? "", href: "/admin/import?tab=sync" });
      }
    }
    return out;
  }, [tick, db.imports, db.sources, db.schedules, me, isAdmin, schedules, conflicts, schedulesById, shopsById, membersById, live]);

  const key = `live-schedule:noti-seen:${me.id}`;
  const [seen, setSeen] = useState<string[]>([]);
  useEffect(() => { setSeen(storage.get<string[]>(key) ?? []); }, [key]);
  const unread = items.filter((n) => !seen.includes(n.id)).length;
  const markAll = useCallback(() => { const ids = items.map((n) => n.id); storage.set(key, ids); setSeen(ids); }, [items, key]);
  const markOne = useCallback((id: string) => { setSeen((prev) => { const next = prev.includes(id) ? prev : [...prev, id].slice(-200); storage.set(key, next); return next; }); }, [key]);
  return { items, unread, seen, markAll, markOne };
}
