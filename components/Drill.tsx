"use client";
// กดการ์ดตัวเลขเพื่อดูข้อมูลเบื้องหลัง — แสดงเฉพาะรายการที่การ์ดนั้นนับอยู่แล้ว (ไม่ดึงข้อมูลเพิ่ม ไม่เปลี่ยนวิธีนับ)
// ใช้คู่กับ EventModal: กดรายการ → เปิดรายละเอียดรอบ → ปิดแล้วกลับมาที่รายการเดิม
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { useStore } from "@/lib/store";
import { durationMinutes, fmtD, fmtHours, fmtWd, roundsOf, sumRounds } from "@/lib/time";
import type { Schedule } from "@/lib/types";
import { ChevronLeft, ChevronRight } from "./icons";
import { Avatar, Modal, PlatformMark } from "./ui";

export interface DrillItem { s: Schedule; chip?: { label: string; color: string }; sub?: ReactNode }
export interface DrillGroup { key: string; label: string; memberId?: string; shopPlatform?: Schedule["platform"]; items: DrillItem[]; sub?: string }
export type Drill =
  /** byItem = นับเป็นรายการ ไม่ใช่รอบ (เช่น Conflict) */
  | { title: string; note?: ReactNode; items: DrillItem[]; empty?: string; byItem?: boolean }
  | { title: string; note?: ReactNode; groups: DrillGroup[]; empty?: string; unit?: string };

/** การ์ดที่เป็น div เดิม → กดได้ (คงคลาส/เลย์เอาต์เดิม เพิ่มแค่ role/คีย์บอร์ด) */
export function drillProps(onClick: () => void, label: string) {
  return {
    role: "button" as const, tabIndex: 0, "aria-label": `${label} · ดูรายการ`, "data-drill": "",
    onClick,
    onKeyDown: (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } },
  };
}

const sum = (items: DrillItem[]) => items.reduce((a, x) => a + (x.s.status === "CANCELLED" ? 0 : durationMinutes(x.s)), 0);

/** จำนวนรอบของรายการ (4 ชม. = 2 รอบ) — ตรงกับตัวเลขบนการ์ด */
const rounds = (items: DrillItem[]) => sumRounds(items.map((x) => x.s));

/** hidden = ซ่อนไว้ขณะเปิดรายละเอียดรอบ (คงกลุ่มที่เลือกไว้ ปิดรายละเอียดแล้วกลับมาที่เดิม) */
export function DrillModal({ drill, hidden, onClose, onOpen }: { drill: Drill; hidden?: boolean; onClose(): void; onOpen(id: string): void }) {
  const [group, setGroup] = useState<string | null>(null);
  if (hidden) return null;
  const g = "groups" in drill && group ? drill.groups.find((x) => x.key === group) ?? null : null;
  const items = g ? g.items : "items" in drill ? drill.items : null;
  const title = g ? <><button type="button" className="ls-drill__back" aria-label="กลับ" onClick={() => setGroup(null)}><ChevronLeft size={18} /></button>{g.label}</> : drill.title;
  const byItem = "items" in drill && !!drill.byItem;
  const count = items ? (byItem ? items.length : rounds(items)) : "groups" in drill ? drill.groups.length : 0;
  return <Modal title={<span className="ls-drill__title">{title} <span className="ox-muted ox-num">({count.toLocaleString("th-TH")})</span></span>} onClose={onClose}>
    {!g && drill.note && <p className="ls-drill__note">{drill.note}</p>}
    {items ? <SlotList items={items} byItem={byItem} onOpen={onOpen} empty={drill.empty} />
      : "groups" in drill && <GroupList groups={drill.groups} unit={drill.unit} onPick={setGroup} empty={drill.empty} />}
  </Modal>;
}

function SlotList({ items, byItem, onOpen, empty }: { items: DrillItem[]; byItem?: boolean; onOpen(id: string): void; empty?: string }) {
  const { shopsById, membersById } = useStore();
  if (!items.length) return <p className="ox-muted">{empty ?? "ไม่มีรายการ"}</p>;
  return <>
    {items.length > 1 && <p className="ls-drill__sum ox-num">รวม {(byItem ? items.length : rounds(items)).toLocaleString("th-TH")} {byItem ? "รายการ" : "รอบ"} · {fmtHours(sum(items))}</p>}
    <ul className="ls-drill">
      {items.map(({ s, chip, sub }) => {
        const shop = shopsById.get(s.shopId)?.name ?? s.shopName;
        const m = membersById.get(s.hostId);
        const n = byItem ? 1 : roundsOf(s);
        return <li key={s.id}><button type="button" onClick={() => onOpen(s.id)} aria-label={`ดูรายละเอียด ${fmtD(s.date)} ${s.startTime} ${shop}`}>
          <span className="ls-drill__when"><strong>{fmtD(s.date)}</strong><span>{fmtWd(s.date)}</span><span className="ox-num">{s.startTime}–{s.endTime}</span></span>
          <span className="ls-drill__body">
            <span className="ls-drill__shop"><PlatformMark platform={s.platform} size={16} /><span className="ls-truncate">{shop}</span></span>
            <span className="ls-drill__mc">{m && <Avatar member={m} />}<span className="ls-truncate">{m ? m.nickname || m.name : s.hostName}</span></span>
            {n > 1 && <span className="ls-drill__sub">นับ {n} รอบ</span>}
            {sub && <span className="ls-drill__sub">{sub}</span>}
          </span>
          {chip && <span className="ls-tp-chip" style={{ "--c": chip.color } as React.CSSProperties}>{chip.label}</span>}
          <ChevronRight size={16} aria-hidden />
        </button></li>;
      })}
    </ul>
  </>;
}

function GroupList({ groups, unit = "รอบ", onPick, empty }: { groups: DrillGroup[]; unit?: string; onPick(k: string): void; empty?: string }) {
  const { membersById } = useStore();
  if (!groups.length) return <p className="ox-muted">{empty ?? "ไม่มีรายการ"}</p>;
  return <ul className="ls-drill">
    {groups.map((g) => { const m = g.memberId ? membersById.get(g.memberId) : undefined; return <li key={g.key}>
      <button type="button" onClick={() => onPick(g.key)} disabled={!g.items.length}>
        <span className="ls-drill__group">
          {m ? <Avatar member={m} /> : g.shopPlatform ? <PlatformMark platform={g.shopPlatform} size={22} /> : null}
          <span className="ls-drill__glabel"><strong className="ls-truncate">{g.label}</strong>{g.sub && <small>{g.sub}</small>}</span>
        </span>
        <span className="ls-drill__gval ox-num"><span><strong>{rounds(g.items).toLocaleString("th-TH")}</strong> {unit}</span><small>{fmtHours(sum(g.items))}</small></span>
        <ChevronRight size={16} aria-hidden />
      </button>
    </li>; })}
  </ul>;
}

/** จัดกลุ่มรอบตาม MC (คนไลฟ์) หรือร้าน · เรียงจำนวนรอบมาก→น้อย */
export function groupBy(items: DrillItem[], by: "host" | "shop", label: (id: string, s: Schedule) => string): DrillGroup[] {
  const map = new Map<string, DrillItem[]>();
  for (const x of items) { const k = by === "host" ? x.s.hostId : x.s.shopId; map.set(k, [...(map.get(k) ?? []), x]); }
  return [...map.entries()]
    .map(([k, list]) => ({ key: k, label: label(k, list[0].s), items: list, ...(by === "host" ? { memberId: k } : { shopPlatform: list[0].s.platform }) }))
    .sort((a, b) => rounds(b.items) - rounds(a.items) || a.label.localeCompare(b.label, "th"));
}
