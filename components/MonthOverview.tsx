"use client";
// ภาพรวมทั้งเดือน — อ่านแบบเดียวกับชีตของทีม: 1 ตาราง = 1 ร้าน · วันที่เรียงแนวนอนด้านบน · เวลาเรียงแนวตั้งด้านซ้าย
// ช่องที่มีไลฟ์ = กรอบขาว + ชื่อ Host (ชื่อเดียวกันต่อกันรวมเป็นกรอบเดียว) · รอบของฉัน = สีแดง · ช่องว่าง = เขียวอ่อน
// เวลางาน 08:00-18:00 เน้นในคอลัมน์เวลา · เสาร์–อาทิตย์แรเงา · วันที่/เวลา Sticky เลื่อนดูได้ทั้งเดือน
// Conflict (ระบบเดิม): ชื่อที่ซ้อนเวลาแสดงเป็นสีแดง · แตะชื่อเพื่อเปิดรายละเอียด
import { useEffect, useMemo, useRef, useState } from "react";
import { storage } from "@/lib/storage";
import { useToast } from "./ui";

const COLLAPSE_KEY = "live-schedule:mo-collapsed";
import type { Member, Schedule, Shop } from "@/lib/types";
import { absInterval, dayIndex, daysInMonth, fromDayIndex } from "@/lib/time";
import { PlatformMark } from "./ui";
import { ChevronDown } from "./icons";
import { useStore } from "@/lib/store";

const WD = ["จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส.", "อา."];
const pad = (n: number) => String(n).padStart(2, "0");

type Lane = { id: string; name: string; platform?: Shop["platform"]; byHost: boolean; hostId?: string };

export function MonthOverview({ month, pool, shops, shopFilter, hostFilter, hosts, fromH, toH, today, onOpen, conflictIds }: {
  month: string; pool: Schedule[]; shops: Shop[]; shopFilter: string[]; hostFilter: string;
  hosts: Map<string, Member>; fromH: number; toH: number; today: string; onOpen: (id: string) => void;
  conflictIds?: Map<string, string[]>;
}) {
  const { me, isAdmin, hiddenShops, setShopHidden } = useStore();
  const toast = useToast();
  // ย่อ/ขยายตารางแต่ละร้าน (ของแต่ละคน จำไว้ในเครื่อง)
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  useEffect(() => { setCollapsed(new Set(storage.get<string[]>(COLLAPSE_KEY) ?? [])); }, []);
  const saveCollapsed = (n: Set<string>) => { setCollapsed(n); storage.set(COLLAPSE_KEY, [...n]); };
  const toggleCollapse = (id: string) => { const n = new Set(collapsed); if (n.has(id)) n.delete(id); else n.add(id); saveCollapsed(n); };
  const toggleHidden = async (id: string, name: string, hide: boolean) => {
    const ok = await setShopHidden(id, hide);
    toast(ok ? "success" : "danger", ok ? (hide ? `ซ่อนตาราง ${name} จากพนักงานแล้ว` : `แสดงตาราง ${name} ให้พนักงานเห็นแล้ว`) : "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง");
  };
  const dates = useMemo(() => Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${pad(i + 1)}`), [month]);
  const hours = useMemo(() => Array.from({ length: Math.max(1, toH - fromH) }, (_, i) => fromH + i), [fromH, toH]);
  const byHost = hostFilter !== "ALL";

  // ขนาดตาราง (ย่อ/ขยาย) 1 = เล็ก · 2 = กลาง · 3 = ใหญ่ — มือถือเริ่มที่เล็ก · จำค่าที่เลือกไว้ในเครื่อง
  const [zoom, setZoom] = useState<1 | 2 | 3>(2);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const q = matchMedia("(max-width: 767px)");
    const saved = storage.get<number>("live-schedule:mo-zoom");
    setNarrow(q.matches);
    setZoom(saved === 1 || saved === 2 || saved === 3 ? saved : q.matches ? 1 : 2);
    const f = () => setNarrow(q.matches);
    q.addEventListener("change", f);
    return () => q.removeEventListener("change", f);
  }, []);
  const changeZoom = (z: number) => { const v = Math.min(3, Math.max(1, z)) as 1 | 2 | 3; setZoom(v); storage.set("live-schedule:mo-zoom", v); };

  // ชั่วโมงที่แต่ละตาราง (ร้าน หรือ Host ที่เลือก) มีไลฟ์: key = laneId|date → hour → รายการ (รองรับไลฟ์ข้ามเที่ยงคืน)
  const { cover, laneIds } = useMemo(() => {
    const cover = new Map<string, Map<number, Schedule[]>>();
    const used = new Set<string>();
    for (const s of pool) {
      if (s.status === "CANCELLED") continue;
      const [a, b] = absInterval(s);
      for (let h = Math.floor(a / 60); h < Math.ceil(b / 60); h++) {
        const date = fromDayIndex(Math.floor(h / 24));
        if (!date.startsWith(month)) continue;
        const lane = byHost ? "host" : s.shopId;
        used.add(lane);
        const k = `${lane}|${date}`;
        const m = cover.get(k) ?? cover.set(k, new Map()).get(k)!;
        (m.get(h % 24) ?? m.set(h % 24, []).get(h % 24)!).push(s);
      }
    }
    return { cover, laneIds: used };
  }, [pool, month, byHost]);

  // ตารางที่แสดง: เลือก Host = ตารางของ Host นั้น · เลือกร้าน = ร้านนั้น · ทุกร้าน = ทุกร้านที่มีตารางในเดือนนี้
  const lanes: Lane[] = useMemo(() => {
    if (byHost) { const m = hosts.get(hostFilter); return [{ id: "host", name: m?.name ?? hostFilter, byHost: true, hostId: hostFilter }]; }
    const list = shopFilter.length ? shops.filter((s) => shopFilter.includes(s.id)) : shops.filter((s) => laneIds.has(s.id));
    return list.map((s) => ({ id: s.id, name: s.name, platform: s.platform, byHost: false }));
  }, [byHost, hostFilter, shopFilter, shops, hosts, laneIds]);
  const idle = !byHost && shopFilter.length === 0 ? shops.filter((s) => s.active && !laneIds.has(s.id)) : [];

  if (!lanes.length) {
    return <div className="ox-empty"><div className="ox-empty__title">ยังไม่มีตารางในเดือนนี้</div><div className="ox-muted ox-xs">ทุกช่วงเวลายังว่าง — เพิ่มตารางในชีตแล้วรอรอบซิงก์</div></div>;
  }

  return (
    <div className={`ls-mo2 z-${zoom}`}>
      <div className="ls-mo2__bar">
        <details className="ls-mo2__legend-wrap" open={!narrow} key={narrow ? "m" : "d"}>
          <summary>คำอธิบายสี</summary>
          <div className="ls-mo2__legend">
            <span><i className="is-live" />มีไลฟ์ (ชื่อ Host)</span>
            {me.isHost && <span><i className="is-mine" />รอบของฉัน</span>}
            <span><i className="is-free" />ว่าง</span>
            <span><i className="is-work" />เวลางาน 08:00-18:00</span>
            <span><i className="is-weekend" />เสาร์–อาทิตย์</span>
            <span><i className="is-conflict" />เวลาซ้อน (Conflict)</span>
            <span className="ox-muted">แตะชื่อเพื่อดูรายละเอียด</span>
          </div>
        </details>
        {lanes.length > 1 && (
          <button type="button" className="ls-mo2__allbtn" onClick={() => saveCollapsed(lanes.every((l) => collapsed.has(l.id)) ? new Set() : new Set(lanes.map((l) => l.id)))}>
            {lanes.every((l) => collapsed.has(l.id)) ? "ขยายทุกร้าน" : "ย่อทุกร้าน"}
          </button>
        )}
        <div className="ls-mo2__zoom" role="group" aria-label="ขนาดตาราง">
          <button type="button" onClick={() => changeZoom(zoom - 1)} disabled={zoom === 1} aria-label="ย่อตาราง">−</button>
          <span aria-live="polite">{zoom === 1 ? "เล็ก" : zoom === 2 ? "กลาง" : "ใหญ่"}</span>
          <button type="button" onClick={() => changeZoom(zoom + 1)} disabled={zoom === 3} aria-label="ขยายตาราง">+</button>
        </div>
      </div>
      {idle.length > 0 && (
        <div className="ox-alert ox-alert--info ls-mo2__idle">ยังไม่มีตารางเดือนนี้ (ว่างทั้งเดือน): {idle.map((s) => <span key={s.id} className="ls-mo2__idle-shop"><PlatformMark platform={s.platform} size={14} />{s.name}</span>)}</div>
      )}
      {lanes.map((l) => (
        <LaneTable key={l.id} lane={l} dates={dates} hours={hours} cover={cover} hosts={hosts} today={today} onOpen={onOpen} conflictIds={conflictIds} meId={me.id}
          collapsed={collapsed.has(l.id)} onToggleCollapse={() => toggleCollapse(l.id)}
          admin={isAdmin && !l.byHost ? { hidden: hiddenShops.has(l.id), onToggle: (hide) => void toggleHidden(l.id, l.name, hide) } : undefined} />
      ))}
    </div>
  );
}

/** ช่วงชั่วโมงที่ชื่อเดียวกันต่อกัน (รวมเป็นกรอบเดียว) */
interface Seg { start: number; len: number; names: { key: string; label: string; first: Schedule; conflict: boolean; mine: boolean }[] }

const WORK_FROM = 8, WORK_TO = 18; // เวลางาน 08:00–18:00
const slotLabel = (h: number) => `${pad(h)}:00-${pad((h + 1) % 24)}:00`;

function LaneTable({ lane, dates, hours, cover, hosts, today, onOpen, conflictIds, meId, collapsed, onToggleCollapse, admin }: {
  collapsed: boolean; onToggleCollapse: () => void;
  /** แอดมิน: ซ่อน/แสดงตารางร้านนี้ให้พนักงาน */
  admin?: { hidden: boolean; onToggle: (hide: boolean) => void };
  lane: Lane; dates: string[]; hours: number[]; cover: Map<string, Map<number, Schedule[]>>; hosts: Map<string, Member>;
  today: string; onOpen: (id: string) => void; conflictIds?: Map<string, string[]>; meId: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const freeHours = dates.reduce((n, d) => n + hours.filter((h) => !cover.get(`${lane.id}|${d}`)?.has(h)).length, 0);
  // เปิดมาแล้วเลื่อนให้เห็นวันนี้ (ถ้าอยู่ในเดือนที่ดู)
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const el = box.querySelector<HTMLElement>("th.is-today");
    const corner = box.querySelector<HTMLElement>("th.ls-mo2__corner")?.offsetWidth ?? 64;
    box.scrollLeft = el ? Math.max(0, el.offsetLeft - corner - 2 * el.offsetWidth) : 0;
    box.scrollTop = 0;
  }, [dates, collapsed]);

  // ต่อวัน: รวมชั่วโมงที่ติดกันและมีชื่อชุดเดียวกันเป็น 1 กรอบ (rowSpan)
  const segs = useMemo(() => {
    const out = new Map<string, Map<number, Seg>>(); // date → index เริ่ม → Seg
    const covered = new Set<string>(); // date|index ที่ถูกรวมเข้ากรอบด้านบนแล้ว
    for (const d of dates) {
      const m = new Map<number, Seg>();
      let cur: (Seg & { sig: string }) | null = null;
      hours.forEach((h, i) => {
        const items = cover.get(`${lane.id}|${d}`)?.get(h) ?? [];
        const byKey = new Map<string, Seg["names"][number]>();
        for (const s of items) {
          const key = lane.byHost ? s.shopId : s.hostId;
          const conflict = !!conflictIds?.has(s.id);
          const x = byKey.get(key);
          if (x) { x.conflict ||= conflict; continue; }
          const label = lane.byHost ? s.shopName : hosts.get(s.hostId)?.nickname || hosts.get(s.hostId)?.name || s.hostName;
          byKey.set(key, { key, label, first: s, conflict, mine: lane.byHost ? lane.id === "host" && meId === lane.hostId : s.hostId === meId });
        }
        const sig = [...byKey.keys()].sort().join("|");
        if (sig && cur && cur.sig === sig && cur.start + cur.len === i) {
          cur.len++;
          covered.add(`${d}|${i}`);
          for (const n of byKey.values()) { const c = cur.names.find((x) => x.key === n.key); if (c) c.conflict ||= n.conflict; }
        } else if (sig) {
          cur = { start: i, len: 1, names: [...byKey.values()], sig };
          m.set(i, cur);
        } else cur = null;
      });
      out.set(d, m);
    }
    return { out, covered };
  }, [dates, hours, cover, lane, hosts, conflictIds, meId]);

  return (
    <section className={`ls-mo2__block${lane.platform ? ` pf-${lane.platform}` : ""}${collapsed ? " is-collapsed" : ""}${admin?.hidden ? " is-hidden-shop" : ""}`} aria-label={`ตาราง ${lane.name}`}>
      <div className="ls-mo2__title">
        <button type="button" className="ls-mo2__collapse" onClick={onToggleCollapse} aria-expanded={!collapsed} aria-label={collapsed ? `ขยายตาราง ${lane.name}` : `ย่อตาราง ${lane.name}`}>
          <ChevronDown size={18} />
        </button>
        <button type="button" className="ls-mo2__name-btn" onClick={onToggleCollapse}>
          {lane.platform && <PlatformMark platform={lane.platform} size={20} />}
          <strong>{lane.name}</strong>
        </button>
        {admin?.hidden && <span className="ox-badge ls-mo2__hidden-badge">ซ่อนจากพนักงาน</span>}
        <span className="ox-muted ox-num ls-mo2__free">ว่าง {freeHours.toLocaleString("th-TH")} ชม. ในเดือนนี้</span>
        {admin && (
          <button type="button" className={`ls-mo2__vis${admin.hidden ? " is-hidden" : ""}`} onClick={() => admin.onToggle(!admin.hidden)}
            title={admin.hidden ? "พนักงานไม่เห็นตารางร้านนี้ · กดเพื่อแสดง" : "พนักงานเห็นตารางร้านนี้ · กดเพื่อซ่อน"}>
            {admin.hidden ? "แสดงให้พนักงาน" : "ซ่อนจากพนักงาน"}
          </button>
        )}
      </div>
      {!collapsed && <div className="ls-mo2__scroll" ref={scroller}>
        <table className="ls-mo2__table">
          <thead>
            <tr>
              <th className="ls-mo2__corner" scope="col">เวลา</th>
              {dates.map((d) => {
                const wd = (new Date(dayIndex(d) * 86_400_000).getUTCDay() + 6) % 7;
                return (
                  <th key={d} scope="col" className={`ls-mo2__date${d === today ? " is-today" : ""}${wd >= 5 ? " is-weekend" : ""}`}>
                    <small>{WD[wd]}</small><b className="ox-num">{Number(d.slice(8))}</b>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {hours.map((h, i) => {
              const work = h >= WORK_FROM && h < WORK_TO;
              return (
                <tr key={h} className={work ? "is-work" : "is-off"}>
                  <th scope="row" className={`ls-mo2__time ox-num${work ? " is-work" : ""}`} aria-label={slotLabel(h)}>
                    <span className="t-a">{pad(h)}:00</span><span className="t-sep">-</span><span className="t-b">{pad((h + 1) % 24)}:00</span>
                  </th>
                  {dates.map((d) => {
                    if (segs.covered.has(`${d}|${i}`)) return null;
                    const wd = (new Date(dayIndex(d) * 86_400_000).getUTCDay() + 6) % 7;
                    const base = `ls-mo2__cell${d === today ? " is-today" : ""}${wd >= 5 ? " is-weekend" : ""}${work ? " is-work" : " is-off"}`;
                    const seg = segs.out.get(d)?.get(i);
                    if (!seg) return <td key={d} className={`${base} is-free`} aria-label={`${Number(d.slice(8))} ${slotLabel(h)} ว่าง`} />;
                    const span = `${pad(h)}:00-${pad((h + seg.len) % 24)}:00`;
                    const mine = seg.names.some((n) => n.mine);
                    return (
                      <td key={d} rowSpan={seg.len} className={`${base} is-live`}>
                        <div className={`ls-mo2__box${mine ? " is-mine" : ""}${seg.names.some((n) => n.conflict) ? " is-conflict" : ""}`}>
                          {seg.names.map((n) => (
                            <button key={n.key} type="button" className={`ls-mo2__name${n.mine ? " is-mine" : ""}${n.conflict ? " is-conflict" : ""}`} onClick={() => onOpen(n.first.id)}
                              title={`${span} · ${n.first.shopName} · ${hosts.get(n.first.hostId)?.name ?? n.first.hostName}${n.conflict ? " · เวลาซ้อน" : ""}`}>
                              {n.label}
                            </button>
                          ))}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>}
    </section>
  );
}
