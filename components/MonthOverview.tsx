"use client";
// ภาพรวมทั้งเดือน — อ่านแบบเดียวกับชีตของทีม: 1 ตาราง = 1 ร้าน · วันที่เรียงแนวนอนด้านบน · เวลาเรียงแนวตั้งด้านซ้าย
// ช่องที่มีไลฟ์ = พื้นขาว + ชื่อ Host (ตัวเข้ม) · ช่องว่าง = เขียวอ่อน · วันที่/เวลา Sticky เลื่อนดูได้ทั้งเดือน
// Conflict (ระบบเดิม): ชื่อที่ซ้อนเวลาแสดงเป็นสีแดง · แตะชื่อเพื่อเปิดรายละเอียด
import { useEffect, useMemo, useRef } from "react";
import type { Member, Schedule, Shop } from "@/lib/types";
import { absInterval, dayIndex, daysInMonth, fromDayIndex } from "@/lib/time";
import { PlatformMark } from "./ui";

const WD = ["จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส.", "อา."];
const pad = (n: number) => String(n).padStart(2, "0");

type Lane = { id: string; name: string; platform?: Shop["platform"]; byHost: boolean };

export function MonthOverview({ month, pool, shops, shopFilter, hostFilter, hosts, fromH, toH, today, onOpen, conflictIds }: {
  month: string; pool: Schedule[]; shops: Shop[]; shopFilter: string; hostFilter: string;
  hosts: Map<string, Member>; fromH: number; toH: number; today: string; onOpen: (id: string) => void;
  conflictIds?: Map<string, string[]>;
}) {
  const dates = useMemo(() => Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${pad(i + 1)}`), [month]);
  const hours = useMemo(() => Array.from({ length: Math.max(1, toH - fromH) }, (_, i) => fromH + i), [fromH, toH]);
  const byHost = hostFilter !== "ALL";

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
    if (byHost) { const m = hosts.get(hostFilter); return [{ id: "host", name: m?.name ?? hostFilter, byHost: true }]; }
    const list = shopFilter !== "ALL" ? shops.filter((s) => s.id === shopFilter) : shops.filter((s) => laneIds.has(s.id));
    return list.map((s) => ({ id: s.id, name: s.name, platform: s.platform, byHost: false }));
  }, [byHost, hostFilter, shopFilter, shops, hosts, laneIds]);
  const idle = !byHost && shopFilter === "ALL" ? shops.filter((s) => s.active && !laneIds.has(s.id)) : [];

  if (!lanes.length) {
    return <div className="ox-empty"><div className="ox-empty__title">ยังไม่มีตารางในเดือนนี้</div><div className="ox-muted ox-xs">ทุกช่วงเวลายังว่าง — เพิ่มตารางในชีตแล้วรอรอบซิงก์</div></div>;
  }

  return (
    <div className="ls-mo2">
      <div className="ls-mo2__legend">
        <span><i className="is-live" />มีไลฟ์ (ชื่อ Host)</span>
        <span><i className="is-free" />ว่าง</span>
        <span><i className="is-conflict" />เวลาซ้อน (Conflict)</span>
        <span className="ox-muted">แตะชื่อเพื่อดูรายละเอียด</span>
      </div>
      {idle.length > 0 && (
        <div className="ox-alert ox-alert--info ls-mo2__idle">ยังไม่มีตารางเดือนนี้ (ว่างทั้งเดือน): {idle.map((s) => <span key={s.id} className="ls-mo2__idle-shop"><PlatformMark platform={s.platform} size={14} />{s.name}</span>)}</div>
      )}
      {lanes.map((l) => (
        <LaneTable key={l.id} lane={l} dates={dates} hours={hours} cover={cover} hosts={hosts} today={today} onOpen={onOpen} conflictIds={conflictIds} />
      ))}
    </div>
  );
}

function LaneTable({ lane, dates, hours, cover, hosts, today, onOpen, conflictIds }: {
  lane: Lane; dates: string[]; hours: number[]; cover: Map<string, Map<number, Schedule[]>>; hosts: Map<string, Member>;
  today: string; onOpen: (id: string) => void; conflictIds?: Map<string, string[]>;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const freeHours = dates.reduce((n, d) => n + hours.filter((h) => !cover.get(`${lane.id}|${d}`)?.has(h)).length, 0);
  // เปิดมาแล้วเลื่อนให้เห็นวันนี้ (ถ้าอยู่ในเดือนที่ดู)
  useEffect(() => {
    if (!scroller.current) return;
    const el = scroller.current.querySelector<HTMLElement>("th.is-today");
    scroller.current.scrollLeft = el ? Math.max(0, el.offsetLeft - 64 - 2 * el.offsetWidth) : 0;
    scroller.current.scrollTop = 0;
  }, [dates]);

  return (
    <section className={`ls-mo2__block${lane.platform ? ` pf-${lane.platform}` : ""}`} aria-label={`ตาราง ${lane.name}`}>
      <div className="ls-mo2__title">
        {lane.platform && <PlatformMark platform={lane.platform} size={20} />}
        <strong>{lane.name}</strong>
        <span className="ox-muted ox-num">ว่าง {freeHours.toLocaleString("th-TH")} ชม. ในเดือนนี้</span>
      </div>
      <div className="ls-mo2__scroll" ref={scroller}>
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
            {hours.map((h) => (
              <tr key={h}>
                <th scope="row" className="ls-mo2__time ox-num">{pad(h)}:00</th>
                {dates.map((d) => {
                  const items = cover.get(`${lane.id}|${d}`)?.get(h) ?? [];
                  if (!items.length) return <td key={d} className={`ls-mo2__cell is-free${d === today ? " is-today" : ""}`} aria-label={`${Number(d.slice(8))} ${pad(h)}:00 ว่าง`} />;
                  // ชื่อไม่ซ้ำในช่อง (Host เดียวกันหลายรายการ = แสดงครั้งเดียว)
                  const seen = new Set<string>();
                  const uniq = items.filter((s) => { const k = lane.byHost ? s.shopId : s.hostId; if (seen.has(k)) return false; seen.add(k); return true; });
                  return (
                    <td key={d} className={`ls-mo2__cell is-live${d === today ? " is-today" : ""}`}>
                      {uniq.map((s) => {
                        const label = lane.byHost ? s.shopName : hosts.get(s.hostId)?.nickname || hosts.get(s.hostId)?.name || s.hostName;
                        const conflict = conflictIds?.has(s.id);
                        return (
                          <button key={s.id} type="button" className={`ls-mo2__name${conflict ? " is-conflict" : ""}`} onClick={() => onOpen(s.id)}
                            title={`${s.startTime}–${s.endTime} · ${s.shopName} · ${hosts.get(s.hostId)?.name ?? s.hostName}${conflict ? " · เวลาซ้อน" : ""}`}>
                            {label}
                          </button>
                        );
                      })}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
