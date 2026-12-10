"use client";
// สรุปผลงานทีม (แอดมิน) — ข้อมูลการไลฟ์ล้วน ไม่มียอดขาย: จำนวนรอบ · ชั่วโมงไลฟ์ · % ไลฟ์ไม่ครบเวลา ต่อ MC
import { BarChart, Edit, Time, Video } from "./icons";
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { absInterval, dayIndex, durationMinutes, fmtD, fmtDY, nowBangkokMinutes, todayBangkok } from "@/lib/time";
import { partialRate, presetRange, previousRange, teamRows, teamStats, type RangePreset, type TeamRowKind } from "@/lib/stats";
import { PLATFORMS, type PlatformCode, type Schedule } from "@/lib/types";
import { REPORT_LABEL, actualMinutes } from "@/lib/live-report";
import { ChartCard, LineSeries, fmtH, fmtN, pct, useTokens } from "./charts";
import { Avatar, EmptyState, KpiCard, Modal, PageHead, PlatformMark, Segment } from "./ui";
import { EventModal } from "./ScheduleBoard";

type Sort = "minutes" | "count" | "partial";

export function TeamSummary() {
  const { db, mcStartOf, myPlatforms } = useStore();
  const today = todayBangkok();
  const [preset, setPreset] = useState<RangePreset>("month");
  const [[from, to], setRange] = useState<[string, string]>(() => presetRange("month", today));
  const [platform, setPlatform] = useState<PlatformCode | "ALL">("ALL");
  const [sort, setSort] = useState<Sort>("minutes");
  const [detail, setDetail] = useState<TeamRowKind | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const t = useTokens();

  const choosePreset = (p: RangePreset) => { setPreset(p); if (p !== "custom") setRange(presetRange(p, today)); };
  const setFrom = (v: string) => { if (!v) return; setPreset("custom"); setRange(([, b]) => [v, v > b ? v : b]); };
  const setTo = (v: string) => { if (!v) return; setPreset("custom"); setRange(([a]) => [v < a ? v : a, v]); };

  const nowAbs = dayIndex(today) * 1440 + nowBangkokMinutes();
  const pool = useMemo(() => db.schedules.filter((s) => platform === "ALL" || s.platform === platform), [db.schedules, platform]);
  const cur = useMemo(() => teamStats(pool, from, to, nowAbs), [pool, from, to, nowAbs]);
  const prev = useMemo(() => { const [a, b] = previousRange(from, to); return teamStats(pool, a, b, nowAbs); }, [pool, from, to, nowAbs]);
  const rate = partialRate(cur), prevRate = partialRate(prev);

  const rangeLabel = from === to ? fmtDY(from) : `${fmtD(from)} – ${fmtDY(to)}`;
  const cmp = "เทียบช่วงก่อนหน้า";
  const label = (d: string) => (cur.days.length > 62 ? d.slice(5).replace("-", "/") : String(Number(d.slice(8))));
  const daily = cur.days.map((d, i) => ({ label: label(d), hours: +(cur.byDay[i] / 60).toFixed(2) }));

  const members = new Map(db.members.map((m) => [m.id, m]));
  const rows = [...cur.byHost.entries()].map(([id, v]) => ({ id, m: members.get(id), ...v, rate: partialRate(v) }))
    .sort((a, b) => sort === "count" ? b.count - a.count || b.minutes - a.minutes
      : sort === "partial" ? (b.rate ?? -1) - (a.rate ?? -1) || b.partial - a.partial
      : b.minutes - a.minutes);
  const maxMin = Math.max(1, ...rows.map((r) => r.minutes));

  return (
    <>
      <PageHead icon={<BarChart />} title="สรุปผลงานทีม" desc={`ข้อมูลการไลฟ์ของ MC ทุกคน · ${rangeLabel} · ไม่แสดงยอดขาย`} />
      <div className="ox-filter-bar ls-sum-filter" role="group" aria-label="ตัวกรอง">
        <Segment<RangePreset> label="ช่วงเวลา" value={preset} onChange={choosePreset} options={[
          { value: "week", label: "สัปดาห์นี้" }, { value: "month", label: "เดือนนี้" }, { value: "lastMonth", label: "เดือนก่อน" },
          { value: "last30", label: "30 วันล่าสุด" }, { value: "custom", label: "กำหนดเอง" },
        ]} />
        <div className="ls-sum-dates">
          <label className="ls-filter-field"><span className="ox-label">ตั้งแต่</span><input type="date" className="ox-control" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="ls-filter-field"><span className="ox-label">ถึง</span><input type="date" className="ox-control" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <label className="ls-filter-field"><span className="ox-label">Platform</span>
          <select className="ox-control" value={platform} onChange={(e) => setPlatform(e.target.value as PlatformCode | "ALL")}>
            <option value="ALL">ทั้งหมด</option>
            {PLATFORMS.filter((p) => myPlatforms.includes(p.code)).map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
          </select>
        </label>
        <span className="ox-filter-bar__spacer" />
        <span className="ox-filter-bar__meta">{cur.days.length} วัน · ไม่นับรอบที่ยกเลิก · เวลา Asia/Bangkok</span>
      </div>

      <div className="ls-kpis">
        <KpiCard onClick={() => setDetail("count")} tone="primary" icon={<Video size={22} />} label="จำนวนรอบไลฟ์" value={fmtN.format(cur.count)} delta={pct(cur.count, prev.count)} deltaLabel={cmp} digits={1} note={`จบแล้ว ${fmtN.format(cur.ended)} รอบ`} />
        <KpiCard onClick={() => setDetail("minutes")} tone="blue" icon={<Time size={22} />} label="ชั่วโมงไลฟ์" value={fmtH(cur.minutes / 60)} delta={pct(cur.minutes, prev.minutes)} deltaLabel={cmp} digits={1} note={`MC ที่ไลฟ์ ${fmtN.format(cur.hosts)} คน`} />
        <KpiCard onClick={() => setDetail("partial")} tone="amber" icon={<BarChart size={22} />} label="% ไลฟ์ไม่ครบเวลา" value={rate === null ? "—" : `${rate.toFixed(1)}%`} goodWhenDown
          delta={rate !== null && prevRate !== null ? rate - prevRate : null} deltaLabel={cmp} digits={1}
          note={cur.recorded ? `${fmtN.format(cur.partial)} จาก ${fmtN.format(cur.recorded)} รอบที่บันทึกผล` : "ยังไม่มีรอบที่บันทึกผล"} />
        <KpiCard onClick={() => setDetail("unrecorded")} tone={cur.unrecorded ? "danger" : "ok"} icon={<Edit size={22} />} label="ยังไม่บันทึกผล" value={fmtN.format(cur.unrecorded)}
          note={cur.ended ? `จาก ${fmtN.format(cur.ended)} รอบที่จบแล้ว` : "ยังไม่มีรอบที่จบ"} />
      </div>

      <ChartCard wide title="ชั่วโมงไลฟ์รายวันของทีม" sub={rangeLabel} empty={cur.minutes ? null : `ไม่มีข้อมูลในช่วง ${rangeLabel}`}>
        <LineSeries data={daily} series={[{ key: "hours", name: "ชั่วโมง", color: t?.["--omnix-chart-1"] ?? "" }]} fmt={fmtH} />
      </ChartCard>

      <div className="ls-team-sum__head">
        <h2>ราย MC</h2>
        <Segment<Sort> label="เรียงตาม" value={sort} onChange={setSort} options={[
          { value: "minutes", label: "ชั่วโมงมากสุด" }, { value: "count", label: "รอบมากสุด" }, { value: "partial", label: "% ไม่ครบสูงสุด" },
        ]} />
      </div>
      <div className="ox-table-wrap">
        <table className="ox-table ox-table--data">
          <thead><tr>
            <th>MC</th><th className="is-num">รอบไลฟ์</th><th className="is-num">ชั่วโมงไลฟ์</th><th>สัดส่วนชั่วโมง</th>
            <th className="is-num">ไลฟ์ไม่ครบ</th><th className="is-num">% ไม่ครบ</th><th className="is-num">ยังไม่บันทึก</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><span className="ox-row" style={{ flexWrap: "nowrap", gap: 8 }}>
                  {r.m && <Avatar member={r.m} />}
                  <span className="ls-team-sum__who">
                    <span className="ls-truncate">{r.m?.name ?? r.id}</span>
                    <StartNote at={mcStartOf(r.id)} />
                  </span>
                </span></td>
                <td className="is-num">{fmtN.format(r.count)}</td>
                <td className="is-num">{fmtH(r.minutes / 60)}</td>
                <td><span className="ox-bar" style={{ width: Math.max(2, (r.minutes / maxMin) * 120) }} /> <span className="ox-num ox-xs">{cur.minutes ? ((r.minutes / cur.minutes) * 100).toFixed(1) : "0.0"}%</span></td>
                <td className="is-num">{r.recorded ? `${fmtN.format(r.partial)}/${fmtN.format(r.recorded)}` : "—"}</td>
                <td className={`is-num${r.rate !== null && r.rate >= 20 ? " ls-team-sum__warn" : ""}`}>{r.rate === null ? "—" : `${r.rate.toFixed(1)}%`}</td>
                <td className={`is-num${r.unrecorded ? " ls-team-sum__warn" : ""}`}>{r.unrecorded ? fmtN.format(r.unrecorded) : "—"}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={7} className="ox-muted">ไม่มีข้อมูลในช่วง {rangeLabel}</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="ox-xs ox-muted ls-team-sum__note">% ไม่ครบ = รอบที่บันทึกว่า “ไลฟ์ไม่ครบเวลา” ÷ รอบที่บันทึกผลแล้ว · ไลฟ์ไม่ครบแสดงเป็น ไม่ครบ/บันทึกแล้ว · สีแดง = ไม่ครบตั้งแต่ 20% หรือมีรอบที่ยังไม่บันทึก · นับ “ยังไม่บันทึก” เฉพาะรอบที่จบหลัง MC เริ่มใช้แอป ไม่นับย้อนหลัง</p>
      {detail && (
        // ซ่อนไว้ (ไม่ปิด) ตอนเปิดรายละเอียดรอบ เพื่อกลับมาที่ตำแหน่งเดิมในรายการ
        <div hidden={!!openId}>
          <KpiDetail kind={detail} rows={teamRows(pool, from, to, nowAbs, detail)} rangeLabel={rangeLabel} nowAbs={nowAbs}
            onClose={() => { if (!openId) setDetail(null); }} onOpen={setOpenId} />
        </div>
      )}
      {openId && <EventModal id={openId} onClose={() => setOpenId(null)} onOpen={setOpenId} />}
    </>
  );
}

/** วันที่ MC เริ่มใช้แอป — รอบก่อนหน้านั้นไม่นับว่ายังไม่บันทึก */
function StartNote({ at }: { at: string | null | undefined }) {
  if (at === undefined) return null;
  if (at === null) return <span className="ox-xs ox-muted">ยังไม่เคยเข้าใช้แอป</span>;
  const d = new Date(Date.parse(at) + 7 * 3600_000).toISOString().slice(0, 10);
  return <span className="ox-xs ox-muted">เริ่มใช้แอป {fmtDY(d)}</span>;
}

/* ---------- รายการเบื้องหลังตัวเลขในการ์ด ---------- */
const DETAIL: Record<TeamRowKind, { title: string; empty: string; hint: string }> = {
  count: { title: "รอบไลฟ์ทั้งหมด", empty: "ไม่มีรอบไลฟ์", hint: "ไม่นับรอบที่ยกเลิก" },
  minutes: { title: "ชั่วโมงไลฟ์ตามตาราง", empty: "ไม่มีรอบไลฟ์", hint: "ชั่วโมงตามตารางของแต่ละรอบ · ไม่นับรอบที่ยกเลิก" },
  partial: { title: "รอบที่ไลฟ์ไม่ครบเวลา", empty: "ไม่มีรอบที่บันทึกว่าไลฟ์ไม่ครบเวลา", hint: "เวลาที่ไลฟ์จริงตามที่ MC บันทึก" },
  unrecorded: { title: "รอบที่ยังไม่บันทึกผล", empty: "บันทึกผลครบทุกรอบแล้ว", hint: "เฉพาะรอบที่จบหลัง MC เริ่มใช้แอป · กดที่รอบเพื่อดูรายละเอียด" },
};

const fmtDur = (m: number) => { const h = Math.floor(m / 60), r = m % 60; return h ? (r ? `${h} ชม. ${r} น.` : `${h} ชม.`) : `${r} น.`; };

function KpiDetail({ kind, rows, rangeLabel, nowAbs, onClose, onOpen }: { kind: TeamRowKind; rows: Schedule[]; rangeLabel: string; nowAbs: number; onClose: () => void; onOpen: (id: string) => void }) {
  const { membersById } = useStore();
  const d = DETAIL[kind];
  const total = rows.reduce((t, s) => t + durationMinutes(s), 0);
  const summary = kind === "minutes" ? `${fmtH(total / 60)} จาก ${fmtN.format(rows.length)} รอบ` : `${fmtN.format(rows.length)} รอบ`;
  return (
    <Modal wide onClose={onClose} title={<span className="ls-kd__title">{d.title}<span className="ox-xs ox-muted">{summary} · {rangeLabel}</span></span>}>
      <p className="ox-xs ox-muted ls-kd__hint">{d.hint}</p>
      {rows.length === 0 ? <EmptyState title={d.empty}>ในช่วง {rangeLabel}</EmptyState> : (
        <ul className="ls-kd">
          {rows.map((s) => {
            const m = membersById.get(s.hostId);
            const dur = durationMinutes(s);
            const act = kind === "partial" && s.report ? actualMinutes(s.report) : null;
            const ended = absInterval(s)[1] <= nowAbs;
            return (
              <li key={s.id}>
                <button type="button" className="ls-kd__row" onClick={() => onOpen(s.id)}>
                  <span className="ls-kd__when"><strong>{fmtD(s.date)}</strong><span className="ox-num">{s.startTime}–{s.endTime}</span></span>
                  <span className="ls-kd__who">
                    {m ? <Avatar member={m} /> : null}
                    <span className="ls-kd__names">
                      <span className="ls-truncate">{m?.name ?? s.hostName}</span>
                      <span className="ls-kd__shop ox-xs ox-muted"><PlatformMark platform={s.platform} size={14} /><span className="ls-truncate">{s.shopName}</span></span>
                    </span>
                  </span>
                  <span className="ls-kd__end">
                    {act != null
                      ? <span className="ox-num ls-kd__dur">ไลฟ์จริง {fmtDur(act)} <span className="ox-muted">/ {fmtDur(dur)}</span></span>
                      : <span className="ox-num ls-kd__dur">{fmtDur(dur)}</span>}
                    {kind !== "partial" && <StatusChip s={s} ended={ended} />}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}

function StatusChip({ s, ended }: { s: Schedule; ended: boolean }) {
  if (s.report) return <span className={`ox-badge${s.report.status === "DONE" ? " ox-badge--success" : s.report.status === "PARTIAL" ? " ox-badge--warning" : " ox-badge--info"}`}>{REPORT_LABEL[s.report.status]}</span>;
  if (!ended) return <span className="ox-badge">ยังไม่ถึงเวลา</span>;
  if (s.beforeStart) return <span className="ox-badge">ก่อนเริ่มใช้แอป</span>;
  return <span className="ox-badge ox-badge--danger">ยังไม่บันทึก</span>;
}
