"use client";
// ภาพรวมทั้งเดือน (วัน × ชั่วโมง) — ไว้หาช่วงเวลาที่ยังว่าง
// ช่องทึบ = มีไลฟ์ครบ · ช่องอ่อน = ว่างบางร้าน · ช่องเปล่า = ว่าง · แตะวันเพื่อดูช่วงว่างของแต่ละร้าน
import { useEffect, useMemo, useRef, useState } from "react";
import type { Member, Schedule, Shop } from "@/lib/types";
import { absInterval, addDays, dayIndex, daysInMonth, fmtLong, fromDayIndex } from "@/lib/time";
import { PlatformBadge, PlatformMark } from "./ui";

const WD = ["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"];
const pad = (n: number) => String(n).padStart(2, "0");
const hh = (h: number) => `${pad(h)}:00`;

type Lane = { id: string; label: React.ReactNode; platform?: Shop["platform"] };
type Seg = { from: number; to: number; free: boolean; items: Schedule[] };

export function MonthOverview({ month, pool, shops, shopFilter, hostFilter, hosts, fromH, toH, today, onOpen }: {
  month: string; pool: Schedule[]; shops: Shop[]; shopFilter: string; hostFilter: string;
  hosts: Map<string, Member>; fromH: number; toH: number; today: string; onOpen: (id: string) => void;
}) {
  const dates = useMemo(() => Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${pad(i + 1)}`), [month]);
  const hours = useMemo(() => Array.from({ length: Math.max(1, toH - fromH) }, (_, i) => fromH + i), [fromH, toH]);

  // ชั่วโมงที่แต่ละ "เลน" มีไลฟ์: key = laneId|date → hour → รายการไลฟ์ (รองรับไลฟ์ข้ามเที่ยงคืน)
  const { cover, laneIds } = useMemo(() => {
    const cover = new Map<string, Map<number, Schedule[]>>();
    const used = new Set<string>();
    const byHost = hostFilter !== "ALL";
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
  }, [pool, month, hostFilter]);

  // เลนที่นับ: เลือก Host = ตัว Host · เลือกร้าน = ร้านนั้น · ทุกร้าน = ร้านที่มีตารางในเดือนนี้
  const lanes: Lane[] = useMemo(() => {
    if (hostFilter !== "ALL") { const m = hosts.get(hostFilter); return [{ id: "host", label: m?.name ?? hostFilter }]; }
    const list = shopFilter !== "ALL" ? shops.filter((s) => s.id === shopFilter) : shops.filter((s) => laneIds.has(s.id));
    return list.map((s) => ({ id: s.id, platform: s.platform, label: <><PlatformMark platform={s.platform} size={16} />{s.name}</> }));
  }, [hostFilter, shopFilter, shops, hosts, laneIds]);
  const idle = hostFilter === "ALL" && shopFilter === "ALL" ? shops.filter((s) => s.active && !laneIds.has(s.id)) : [];
  const platforms = new Set(lanes.map((l) => l.platform));
  const cellColor = platforms.size === 1 && lanes[0]?.platform ? `var(--pf-${lanes[0].platform === "SHOPEE" ? "shopee" : "tiktok"})` : "var(--omnix-accent)";

  const count = (date: string, h: number) => lanes.reduce((n, l) => n + (cover.get(`${l.id}|${date}`)?.has(h) ? 1 : 0), 0);
  const N = lanes.length;
  const multi = N > 1;

  // สถิติทั้งเดือน
  const stats = useMemo(() => {
    let allFree = 0, someFree = 0;
    const freeDaysByHour = new Map<number, number>();
    for (const d of dates) for (const h of hours) {
      const c = count(d, h);
      if (c === 0) allFree++;
      if (c < N) { someFree++; freeDaysByHour.set(h, (freeDaysByHour.get(h) ?? 0) + 1); }
    }
    return { allFree, someFree, freeDaysByHour };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dates, hours, lanes, cover]);

  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => { setSel(today.startsWith(month) ? today : null); }, [month, today]);
  const detailRef = useRef<HTMLDivElement>(null);
  const pick = (d: string) => { setSel(d); requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" })); };

  if (!N) {
    return <div className="ox-empty"><div className="ox-empty__title">ยังไม่มีตารางในเดือนนี้</div><div className="ox-muted ox-xs">ทุกช่วงเวลายังว่าง — เพิ่มตารางในชีตแล้วรอรอบซิงก์</div></div>;
  }

  const segsOf = (laneId: string, date: string): Seg[] => {
    const m = cover.get(`${laneId}|${date}`);
    const out: Seg[] = [];
    for (const h of hours) {
      const items = m?.get(h) ?? [];
      const free = items.length === 0;
      const key = items.map((s) => s.id).sort().join();
      const last = out[out.length - 1];
      if (last && last.free === free && last.to === h && (free || last.items.map((s) => s.id).sort().join() === key)) last.to = h + 1;
      else out.push({ from: h, to: h + 1, free, items });
    }
    return out;
  };

  return (
    <div className="ls-mo">
      <div className="ls-mo__legend">
        <span><i className="is-full" style={{ ["--cell" as string]: cellColor }} />{multi ? `มีไลฟ์ครบ ${N} ร้าน` : "มีไลฟ์"}</span>
        {multi && <span><i className="is-part" style={{ ["--cell" as string]: cellColor }} />ว่างบางร้าน</span>}
        <span><i className="is-free" />{multi ? "ว่างทุกร้าน" : "ว่าง"}</span>
        <span className="ls-mo__stat ox-num">ว่าง {multi ? `บางร้าน ${stats.someFree} · ทุกร้าน ${stats.allFree}` : stats.allFree} ชม. ทั้งเดือน</span>
      </div>
      {idle.length > 0 && (
        <div className="ox-alert ox-alert--info ls-mo__idle">ยังไม่มีตารางเดือนนี้ (ว่างทั้งเดือน): {idle.map((s) => <span key={s.id} className="ox-row" style={{ display: "inline-flex", gap: 4, marginRight: 8 }}><PlatformMark platform={s.platform} size={14} />{s.name}</span>)}</div>
      )}

      <div className="ls-mo__wrap">
        <div className="ls-mo__grid" style={{ ["--cols" as string]: `48px repeat(${hours.length}, minmax(0, 1fr))` }} role="grid" aria-label="ภาพรวมทั้งเดือน วัน × ชั่วโมง">
          <div className="ls-mo__line ls-mo__head" role="row">
            <span className="ls-mo__corner">วัน/ชม.</span>
            {hours.map((h) => <span key={h} className={`ls-mo__hour${h % 3 === 0 ? " is-major" : ""}`}>{pad(h)}</span>)}
          </div>
          {dates.map((d) => {
            const wd = (new Date(dayIndex(d) * 86_400_000).getUTCDay() + 6) % 7;
            const free = hours.filter((h) => count(d, h) === 0).length;
            return (
              <button key={d} type="button" role="row" onClick={() => pick(d)} aria-pressed={sel === d}
                aria-label={`${fmtLong(d)} · ว่าง${multi ? "ทุกร้าน" : ""} ${free} ชม.`}
                className={`ls-mo__line ls-mo__row${sel === d ? " is-selected" : ""}${d === today ? " is-today" : ""}${wd >= 5 ? " is-weekend" : ""}`}>
                <span className="ls-mo__day"><b className="ox-num">{Number(d.slice(8))}</b><small>{WD[wd]}</small></span>
                {hours.map((h) => {
                  const c = count(d, h);
                  const state = c === 0 ? "is-free" : c === N ? "is-full" : "is-part";
                  return <span key={h} className={`ls-mo__cell ${state}`} style={{ ["--cell" as string]: cellColor }} title={`${Number(d.slice(8))} · ${pad(h)}:00–${pad(h + 1)}:00 · ${c === 0 ? "ว่าง" : multi ? `มีไลฟ์ ${c}/${N} ร้าน` : "มีไลฟ์"}`} />;
                })}
              </button>
            );
          })}
          <div className="ls-mo__line ls-mo__footline" role="row">
            <span className="ls-mo__corner ls-mo__foot-label">ว่าง(วัน)</span>
            {hours.map((h) => {
              const v = stats.freeDaysByHour.get(h) ?? 0;
              return <span key={h} className={`ls-mo__foot ox-num${v >= dates.length * 0.8 ? " is-hi" : ""}`} title={`${pad(h)}:00 ว่าง${multi ? "อย่างน้อย 1 ร้าน" : ""} ${v} วัน`}>{v || ""}</span>;
            })}
          </div>
        </div>
      </div>

      {sel && (
        <div className="ls-mo__detail ox-card" ref={detailRef}>
          <div className="ls-mo__detail-head">
            <strong>{fmtLong(sel)}</strong>
            <span className="ls-mo__nav">
              <button type="button" aria-label="วันก่อน" disabled={!addDays(sel, -1).startsWith(month)} onClick={() => pick(addDays(sel, -1))}>‹</button>
              <button type="button" aria-label="วันถัดไป" disabled={!addDays(sel, 1).startsWith(month)} onClick={() => pick(addDays(sel, 1))}>›</button>
            </span>
          </div>
          {lanes.map((l) => {
            const segs = segsOf(l.id, sel);
            const freeH = segs.filter((s) => s.free).reduce((a, s) => a + s.to - s.from, 0);
            return (
              <div key={l.id} className="ls-mo__lane">
                <div className="ls-mo__lane-head"><span className="ox-row" style={{ gap: 6 }}>{l.label}</span><span className={`ox-xs ox-num ${freeH ? "ls-free-text" : "ox-muted"}`}>{freeH ? `ว่าง ${freeH} ชม.` : "ไม่มีช่วงว่าง"}</span></div>
                <div className="ls-mo__segs">
                  {segs.map((s) => s.free ? (
                    <span key={s.from} className="ls-mo__seg is-free ox-num">{hh(s.from)}–{hh(s.to)} ว่าง</span>
                  ) : (
                    <button key={s.from} type="button" className={`ls-mo__seg pf-${s.items[0].platform}`} onClick={() => onOpen(s.items[0].id)}>
                      <span className="ox-num">{hh(s.from)}–{hh(s.to)}</span> {s.items.map((x) => hosts.get(x.hostId)?.nickname ?? x.hostName).filter((v, i, a) => a.indexOf(v) === i).join(", ")}
                      {lanes.length === 1 && l.id === "host" && <> · {s.items[0].shopName} <PlatformBadge platform={s.items[0].platform} /></>}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
