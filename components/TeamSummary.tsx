"use client";
// สรุปผลงานทีม (แอดมิน) — ข้อมูลการไลฟ์ล้วน ไม่มียอดขาย: จำนวนรอบ · ชั่วโมงไลฟ์ · % ไลฟ์ไม่ครบเวลา ต่อ MC
import { BarChart } from "./icons";
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { dayIndex, fmtD, fmtDY, nowBangkokMinutes, todayBangkok } from "@/lib/time";
import { partialRate, presetRange, previousRange, teamStats, type RangePreset } from "@/lib/stats";
import { PLATFORMS, type PlatformCode } from "@/lib/types";
import { ChartCard, Kpi, LineSeries, fmtH, fmtN, pct, useTokens } from "./charts";
import { Avatar, PageHead, Segment } from "./ui";

type Sort = "minutes" | "count" | "partial";

export function TeamSummary() {
  const { db, mcStartOf } = useStore();
  const today = todayBangkok();
  const [preset, setPreset] = useState<RangePreset>("month");
  const [[from, to], setRange] = useState<[string, string]>(() => presetRange("month", today));
  const [platform, setPlatform] = useState<PlatformCode | "ALL">("ALL");
  const [sort, setSort] = useState<Sort>("minutes");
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
            {PLATFORMS.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
          </select>
        </label>
        <span className="ox-filter-bar__spacer" />
        <span className="ox-filter-bar__meta">{cur.days.length} วัน · ไม่นับรอบที่ยกเลิก · เวลา Asia/Bangkok</span>
      </div>

      <div className="ox-kpi-grid">
        <Kpi label="จำนวนรอบไลฟ์" value={fmtN.format(cur.count)} delta={pct(cur.count, prev.count)} deltaLabel={cmp} note={`จบแล้ว ${fmtN.format(cur.ended)} รอบ`} />
        <Kpi label="ชั่วโมงไลฟ์" value={fmtH(cur.minutes / 60)} delta={pct(cur.minutes, prev.minutes)} deltaLabel={cmp} note={`MC ที่ไลฟ์ ${fmtN.format(cur.hosts)} คน`} />
        <Kpi label="% ไลฟ์ไม่ครบเวลา" value={rate === null ? "—" : `${rate.toFixed(1)}%`} goodWhenDown
          delta={rate !== null && prevRate !== null ? rate - prevRate : null} deltaLabel={cmp}
          note={cur.recorded ? `${fmtN.format(cur.partial)} จาก ${fmtN.format(cur.recorded)} รอบที่บันทึกผล` : "ยังไม่มีรอบที่บันทึกผล"} />
        <Kpi label="ยังไม่บันทึกผล" value={fmtN.format(cur.unrecorded)} tone={cur.unrecorded ? "danger" : undefined}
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
