"use client";
// ภาพรวมทั้งเดือน — อ่านแบบเดียวกับชีตของทีม: 1 ตาราง = 1 ร้าน · วันที่เรียงแนวนอนด้านบน · เวลาเรียงแนวตั้งด้านซ้าย
// หน้าตาเดียวกับตารางในหน้าจัดตาราง: ช่องละ 1 ชม. · สีประจำ MC · หัวร้าน (ไอคอน + ชื่อ) · แถววันที่สีเข้ม
// เวลางาน 08:00–16:00 ไฮไลต์ฟ้า (ค่าเดียวกับหน้าจัดตาราง) · วันที่/เวลา Sticky เลื่อนดูได้ทั้งเดือน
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
import { isWorkHour, mcColors, WORK_HOUR_FROM, WORK_HOUR_TO } from "@/lib/schedule-export";
import { hourLabel } from "@/lib/app-schedule";

const WD = ["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"];
/** 0 = จันทร์ … 6 = อาทิตย์ */
const wdOf = (d: string) => (new Date(dayIndex(d) * 86_400_000).getUTCDay() + 6) % 7;
const COL_W = 52, TIME_W = 104; // เท่าหน้าจัดตาราง
const pad = (n: number) => String(n).padStart(2, "0");

type Lane = { id: string; name: string; platform?: Shop["platform"]; byHost: boolean; hostId?: string };

export function MonthOverview({ month, pool, shops, shopFilter, hostFilter, hosts, fromH, toH, today, onOpen, conflictIds, readOnly }: {
  month: string; pool: Schedule[]; shops: Shop[]; shopFilter: string[]; hostFilter: string;
  hosts: Map<string, Member>; fromH: number; toH: number; today: string; onOpen: (id: string) => void;
  conflictIds?: Map<string, string[]>;
  /** หน้า MC: ดูอย่างเดียว (ไม่มีปุ่มซ่อน/แสดงร้าน) + ไฮไลต์ชื่อตัวเองเป็นสีแดงทึบ */
  readOnly?: boolean;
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
  const [sized, setSized] = useState(false);   // รู้ขนาดจริงของเครื่องแล้ว → เลื่อนไปวันนี้ใหม่ (ไม่งั้นตำแหน่งคิดจากขนาดกลาง)
  useEffect(() => {
    const q = matchMedia("(max-width: 767px)");
    const saved = storage.get<number>("live-schedule:mo-zoom");
    setNarrow(q.matches);
    setZoom(saved === 1 || saved === 2 || saved === 3 ? saved : q.matches ? 1 : 2);
    setSized(true);
    const f = () => setNarrow(q.matches);
    q.addEventListener("change", f);
    return () => q.removeEventListener("change", f);
  }, []);
  const changeZoom = (z: number) => { const v = Math.min(3, Math.max(1, z)) as 1 | 2 | 3; setZoom(v); storage.set("live-schedule:mo-zoom", v); };

  // ชั่วโมงที่แต่ละตาราง (ร้าน หรือ MC ที่เลือก) มีไลฟ์: key = laneId|date → hour → รายการ (รองรับไลฟ์ข้ามเที่ยงคืน)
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

  // ตารางที่แสดง: เลือก MC = ตารางของ MC นั้น · เลือกร้าน = ร้านนั้น · ทุกร้าน = ทุกร้านที่มีตารางในเดือนนี้
  const lanes: Lane[] = useMemo(() => {
    if (byHost) { const m = hosts.get(hostFilter); return [{ id: "host", name: m?.name ?? hostFilter, byHost: true, hostId: hostFilter }]; }
    const list = shopFilter.length ? shops.filter((s) => shopFilter.includes(s.id)) : shops.filter((s) => laneIds.has(s.id));
    return list.map((s) => ({ id: s.id, name: s.name, platform: s.platform, byHost: false }));
  }, [byHost, hostFilter, shopFilter, shops, hosts, laneIds]);
  const idle = !byHost && shopFilter.length === 0 ? shops.filter((s) => s.active && !laneIds.has(s.id)) : [];

  if (!lanes.length) {
    return <div className="ox-empty"><div className="ox-empty__title">ยังไม่มีตารางในเดือนนี้</div><div className="ox-muted ox-xs">{readOnly ? "ตารางจะขึ้นที่นี่เมื่อแอดมินเผยแพร่แล้ว" : "ทุกช่วงเวลายังว่าง — เพิ่มตารางในชีตแล้วรอรอบซิงก์"}</div></div>;
  }

  return (
    <div className={`ls-mo2 z-${zoom}${readOnly ? " is-mc" : ""}`}>
      <div className="ls-mo2__bar">
        <details className="ls-mo2__legend-wrap" open={!narrow} key={narrow ? "m" : "d"}>
          <summary>คำอธิบายสี</summary>
          <div className="ls-mo2__legend">
            <span><i className="is-live" />มีไลฟ์ (สีประจำ MC)</span>
            {me.isHost && <span><i className="is-mine" />รอบของฉัน ({readOnly ? "ช่องสีแดง" : "กรอบแดง"})</span>}
            <span><i className="is-work" />เวลางาน {String(WORK_HOUR_FROM).padStart(2, "0")}:00–{WORK_HOUR_TO}:00</span>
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
        <LaneTable key={l.id} sized={sized} pz={zoom === 1 ? 0.8 : zoom === 2 ? 1 : 1.25} lane={l} dates={dates} hours={hours} cover={cover} hosts={hosts} today={today} onOpen={onOpen} conflictIds={conflictIds} meId={me.id}
          collapsed={collapsed.has(l.id)} onToggleCollapse={() => toggleCollapse(l.id)}
          admin={isAdmin && !readOnly && !l.byHost ? { hidden: hiddenShops.has(l.id), onToggle: (hide) => void toggleHidden(l.id, l.name, hide) } : undefined} />
      ))}
    </div>
  );
}


const slotLabel = (h: number) => `${pad(h)}:00-${pad((h + 1) % 24)}:00`;

function LaneTable({ sized, pz, lane, dates, hours, cover, hosts, today, onOpen, conflictIds, meId, collapsed, onToggleCollapse, admin }: {
  sized: boolean; pz: number; collapsed: boolean; onToggleCollapse: () => void;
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
    const corner = box.querySelector<HTMLElement>("th.ls-mo2__pcorner")?.offsetWidth ?? 64;
    box.scrollLeft = el ? Math.max(0, el.offsetLeft - corner - 2 * el.offsetWidth) : 0;
    box.scrollTop = 0;
  }, [dates, collapsed, sized]);

  // สีประจำ MC แบบเดียวกับหน้าจัดตาราง (พื้นอ่อน + ตัวอักษรเข้ม + แถบสีซ้าย)
  const colorOf = useMemo(() => {
    const cache = new Map<string, { c: string; bg: string; fg: string }>();
    return (hostId: string) => {
      let v = cache.get(hostId);
      if (!v) { const c = hosts.get(hostId)?.color ?? ""; v = { c: c || "#999", ...mcColors(c) }; cache.set(hostId, v); }
      return v;
    };
  }, [hosts]);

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
        {/* หน้าตาเดียวกับตารางในหน้าจัดตาราง (ls-plan-grid) · อ่านอย่างเดียว · แตะชื่อเพื่อดูรายละเอียด */}
        <table className="ls-plan-grid ls-mo2__grid" style={{ width: `max(100%, ${Math.round(TIME_W * pz) + dates.length * Math.round(COL_W * pz)}px)`, ["--pz" as string]: pz }}>
          <colgroup><col style={{ width: Math.round(TIME_W * pz) }} />{dates.map((d) => <col key={d} />)}</colgroup>
          <thead>
            <tr>
              <th className="ls-plan-grid__corner ls-mo2__pcorner" rowSpan={2} scope="col">
                <span className="ls-plan-grid__corner-in">{lane.platform && <PlatformMark platform={lane.platform} size={20} />}{lane.name.toUpperCase()}</span>
              </th>
              {dates.map((d) => <th key={d} scope="col" className={`${wdOf(d) >= 5 ? "is-weekend" : ""}${d === today ? " is-today" : ""}`}>{WD[wdOf(d)]}</th>)}
            </tr>
            <tr className="ls-plan-daterow">
              {dates.map((d) => <th key={d} scope="col" className={`ox-num${wdOf(d) >= 5 ? " is-weekend" : ""}${d === today ? " is-today" : ""}`}>{d.slice(8, 10)}</th>)}
            </tr>
          </thead>
          <tbody>
            {hours.map((h) => {
              const work = isWorkHour(h);
              return (
                <tr key={h} className={work ? "is-work" : undefined}>
                  <th scope="row" className={`ls-plan-grid__time ox-num${work ? " is-work" : ""}`}>{hourLabel(h)}</th>
                  {dates.map((d) => {
                    const items = cover.get(`${lane.id}|${d}`)?.get(h) ?? [];
                    const today_ = d === today ? " is-today" : "";
                    if (!items.length) return <td key={d} className={`ls-plan-cell${work ? " is-work" : ""}${today_}`} aria-label={`${Number(d.slice(8))} ${slotLabel(h)} ว่าง`} />;
                    // ชื่อที่ไลฟ์ชั่วโมงนี้ (ไม่ซ้ำ) · เลือกร้าน = ชื่อ MC · เลือก MC = ชื่อร้าน
                    const uniq = [...new Map(items.map((s) => [lane.byHost ? s.shopId : s.hostId, s])).values()];
                    const first = uniq[0];
                    const label = (s: Schedule) => lane.byHost ? s.shopName : hosts.get(s.hostId)?.nickname || hosts.get(s.hostId)?.name || s.hostName;
                    const conflict = uniq.length > 1 || items.some((s) => conflictIds?.has(s.id));
                    const mine = items.some((s) => s.hostId === meId) || (lane.byHost && meId === lane.hostId);
                    const col = colorOf(first.hostId);
                    return (
                      <td key={d} className={`ls-plan-cell is-filled ls-mo2__hit${work ? " is-work" : ""}${conflict ? " is-clash" : ""}${mine ? " is-mine" : ""}${today_}`}
                        style={{ ["--c" as string]: col.c, ["--bg" as string]: col.bg, ["--fg" as string]: col.fg }}>
                        <button type="button" onClick={() => onOpen(first.id)}
                          title={`${Number(d.slice(8))} ${slotLabel(h)} · ${uniq.map((s) => `${label(s)} (${s.startTime}–${s.endTime}${lane.byHost ? "" : ` · ${s.shopName}`})`).join(" / ")}${conflict ? " · เวลาซ้อน" : ""}`}>
                          {uniq.map((s) => label(s).toUpperCase().slice(0, 8)).join("/")}
                        </button>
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
