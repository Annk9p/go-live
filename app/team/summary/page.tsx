"use client";
// สรุปผลงาน — กรองตามช่วงวันที่ (สัปดาห์นี้ / เดือนนี้ / เดือนก่อน / 30 วันล่าสุด / กำหนดเอง) · เทียบกับช่วงก่อนหน้าที่ยาวเท่ากัน
// ยอดขายเป็นข้อมูลส่วนตัว: เห็นหลังใส่ PIN (Host เห็นของตัวเอง · แอดมินเห็นของทุกคน)
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { addDays, addMonths, dayIndex, daysInMonth, fmtD, fmtDY, nowBangkokMinutes, startOfWeek, todayBangkok } from "@/lib/time";
import { previousRange, rangeStats } from "@/lib/stats";
import { fmtBaht } from "@/lib/live-report";
import { platformByCode, type PlatformCode } from "@/lib/types";
import { BarH, ChartCard, Kpi, LineSeries, fmtBahtShort, fmtH, fmtN, pct, useTokens } from "@/components/charts";
import { Avatar, EmptyState, PageHead, Segment } from "@/components/ui";
import { SalesUnlock } from "@/components/LiveReport";

type Preset = "week" | "month" | "lastMonth" | "last30" | "custom";

function presetRange(p: Exclude<Preset, "custom">, today: string): [string, string] {
  const month = today.slice(0, 7);
  if (p === "week") { const s = startOfWeek(today); return [s, addDays(s, 6)]; }
  if (p === "month") return [`${month}-01`, `${month}-${String(daysInMonth(month)).padStart(2, "0")}`];
  if (p === "lastMonth") { const m = addMonths(month, -1); return [`${m}-01`, `${m}-${String(daysInMonth(m)).padStart(2, "0")}`]; }
  return [addDays(today, -29), today];
}

export default function MySummaryPage() {
  const { db, me, isAdmin, shopsById, sales, reportsState } = useStore();
  const [hostId, setHostId] = useState(me.isHost ? me.id : db.members.find((m) => m.isHost)?.id ?? me.id);
  const subjectId = isAdmin ? hostId : me.id; // Employee ดูได้เฉพาะของตัวเอง
  const subject = db.members.find((m) => m.id === subjectId) ?? me;
  const today = todayBangkok();
  const [preset, setPreset] = useState<Preset>("month");
  const [[from, to], setRange] = useState<[string, string]>(() => presetRange("month", today));
  const t = useTokens();

  const choosePreset = (p: Preset) => { setPreset(p); if (p !== "custom") setRange(presetRange(p, today)); };
  const setFrom = (v: string) => { if (!v) return; setPreset("custom"); setRange(([, b]) => [v, v > b ? v : b]); };
  const setTo = (v: string) => { if (!v) return; setPreset("custom"); setRange(([a]) => [v < a ? v : a, v]); };

  // ยอดขายเห็นได้เมื่อปลดล็อกด้วย PIN ของเจ้าตัว หรือ PIN แอดมิน
  const showSales = !!sales && (sales.isAdmin || sales.hostId === subjectId);
  const nowAbs = dayIndex(today) * 1440 + nowBangkokMinutes();
  const mine = useMemo(() => db.schedules.filter((s) => s.hostId === subjectId), [db.schedules, subjectId]);
  const cur = useMemo(() => rangeStats(mine, from, to, nowAbs), [mine, from, to, nowAbs]);
  const prev = useMemo(() => { const [a, b] = previousRange(from, to); return rangeStats(mine, a, b); }, [mine, from, to]);
  const cancelRate = cur.count + cur.cancelled ? (cur.cancelled / (cur.count + cur.cancelled)) * 100 : null;
  const perHour = cur.salesN && cur.minutes ? cur.sales / (cur.minutes / 60) : null;

  const rangeLabel = from === to ? fmtDY(from) : `${fmtD(from)} – ${fmtDY(to)}`;
  const label = (d: string) => (cur.days.length > 62 ? d.slice(5).replace("-", "/") : String(Number(d.slice(8))));
  const daily = cur.days.map((d, i) => ({ label: label(d), hours: +(cur.byDay[i] / 60).toFixed(2), sales: cur.salesByDay[i] }));
  const byShop = [...cur.byShop.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => (showSales ? b.sales - a.sales : 0) || b.minutes - a.minutes);
  const pfColor = (p: PlatformCode) => (t ? (p === "SHOPEE" ? t["--pf-shopee"] : t["--pf-tiktok"]) : undefined);
  const shopName = (id: string) => { const x = shopsById.get(id); return x ? `${x.name} · ${x.platform === "SHOPEE" ? "Shopee" : "TikTok"}` : id; };
  const cmp = "เทียบช่วงก่อนหน้า";

  return (
    <>
      <PageHead title="สรุปผลงานของฉัน" desc={<span className="ox-row"><Avatar member={subject} />{subject.name} · {rangeLabel}</span>} />
      <div className="ox-filter-bar ls-sum-filter" role="group" aria-label="ตัวกรอง">
        {isAdmin && (
          <label className="ls-filter-field"><span className="ox-label">Host</span>
            <select className="ox-control" value={hostId} onChange={(e) => setHostId(e.target.value)}>
              {db.members.filter((m) => m.isHost).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
        )}
        <Segment<Preset> label="ช่วงเวลา" value={preset} onChange={choosePreset} options={[
          { value: "week", label: "สัปดาห์นี้" }, { value: "month", label: "เดือนนี้" }, { value: "lastMonth", label: "เดือนก่อน" },
          { value: "last30", label: "30 วันล่าสุด" }, { value: "custom", label: "กำหนดเอง" },
        ]} />
        <div className="ls-sum-dates">
          <label className="ls-filter-field"><span className="ox-label">ตั้งแต่</span><input type="date" className="ox-control" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="ls-filter-field"><span className="ox-label">ถึง</span><input type="date" className="ox-control" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <span className="ox-filter-bar__spacer" />
        <span className="ox-filter-bar__meta">{cur.days.length} วัน · นับเฉพาะรายการที่ไม่ถูกยกเลิก · เวลา Asia/Bangkok</span>
      </div>

      {!subject.isHost ? <EmptyState title="บัญชีนี้ไม่ได้เป็น Host">สรุปผลงานแสดงเฉพาะพนักงานที่เป็น Host</EmptyState> : (
        <>
          {!showSales && reportsState !== "off" && (
            <div className="ox-card ls-sales">
              <SalesUnlock
                title={isAdmin ? "ใส่ PIN แอดมินเพื่อดูยอดขาย" : "ใส่ PIN เพื่อดูยอดขายของคุณ"}
                desc={isAdmin ? `แสดงยอดขายของ ${subject.name} ในช่วงที่เลือก` : "ยอดขายเป็นข้อมูลส่วนตัว คนอื่นในทีมมองไม่เห็น"} />
            </div>
          )}
          <div className={`ox-kpi-grid${showSales ? " ls-kpi-5" : ""}`}>
            {showSales && <Kpi label="ยอดขายรวม" value={fmtBaht(cur.sales)} delta={pct(cur.sales, prev.sales)} deltaLabel={cmp}
              note={cur.unrecorded ? `ยังไม่บันทึกยอด ${cur.unrecorded} รอบ` : `บันทึกแล้ว ${cur.salesN} รอบ`} />}
            {showSales && <Kpi label="ยอดขายต่อชั่วโมงไลฟ์" value={perHour == null ? "—" : fmtBaht(Math.round(perHour))} note={cur.salesN ? `เฉลี่ย ${fmtBaht(Math.round(cur.sales / cur.salesN))}/รอบ` : "ยังไม่มียอดที่บันทึก"} />}
            <Kpi label="ชั่วโมงไลฟ์" value={fmtH(cur.minutes / 60)} delta={pct(cur.minutes, prev.minutes)} deltaLabel={cmp} />
            <Kpi label="จำนวนไลฟ์" value={fmtN.format(cur.count)} delta={pct(cur.count, prev.count)} deltaLabel={cmp} />
            {showSales
              ? <Kpi label="อัตรายกเลิก" value={cancelRate === null ? "—" : `${cancelRate.toFixed(1)}%`} note={`${cur.cancelled} รายการ`} />
              : <>
                  <Kpi label="ไลฟ์เสร็จแล้ว" value={fmtN.format(cur.done)} note={`จาก ${fmtN.format(cur.count)} รายการ`} />
                  <Kpi label="อัตรายกเลิก" value={cancelRate === null ? "—" : `${cancelRate.toFixed(1)}%`} note={`${cur.cancelled} รายการ`} />
                </>}
          </div>

          {showSales && (
            <ChartCard wide title="ยอดขายรายวัน" sub={rangeLabel} empty={cur.salesN ? null : `ยังไม่มียอดขายที่บันทึกในช่วง ${rangeLabel}`}>
              <LineSeries data={daily} series={[{ key: "sales", name: "ยอดขาย", color: t?.["--omnix-chart-2"] ?? "" }]} fmt={(v) => fmtBaht(v)} tickFmt={fmtBahtShort} />
            </ChartCard>
          )}
          <ChartCard wide title="ชั่วโมงไลฟ์รายวัน" sub={rangeLabel} empty={cur.minutes ? null : `ไม่มีข้อมูลในช่วง ${rangeLabel}`}>
            <LineSeries data={daily} series={[{ key: "hours", name: "ชั่วโมง", color: t?.["--omnix-chart-1"] ?? "" }]} fmt={fmtH} />
          </ChartCard>
          <div className="ox-chart-grid">
            <ChartCard title="ชั่วโมงตาม Platform" empty={cur.minutes ? null : "ไม่มีข้อมูล"}>
              <BarH data={[...cur.byPlatform.entries()].map(([p, m]) => ({ name: platformByCode(p as PlatformCode).name, value: +(m / 60).toFixed(1), color: pfColor(p as PlatformCode) }))} fmt={fmtH} />
            </ChartCard>
            {showSales ? (
              <ChartCard title="ยอดขายตามร้าน" sub="เรียงจากมากไปน้อย" empty={cur.salesN ? null : "ยังไม่มียอดที่บันทึก"}>
                <BarH data={byShop.filter((s) => s.salesN).slice(0, 8).map((s) => ({ name: shopName(s.id), value: s.sales }))} fmt={fmtBahtShort} />
              </ChartCard>
            ) : (
              <ChartCard title="ชั่วโมงตามร้าน" sub="เรียงจากมากไปน้อย" empty={cur.minutes ? null : "ไม่มีข้อมูล"}>
                <BarH data={byShop.slice(0, 8).map((s) => ({ name: shopName(s.id), value: +(s.minutes / 60).toFixed(1) }))} fmt={fmtH} />
              </ChartCard>
            )}
          </div>
          <div className="ox-table-wrap">
            <table className="ox-table ox-table--data">
              <thead><tr>
                <th>ร้าน</th><th>Platform</th><th className="is-num">จำนวนไลฟ์</th><th className="is-num">ชั่วโมง</th>
                {showSales && <><th className="is-num">ยอดขาย</th><th className="is-num">บันทึกแล้ว</th></>}
                <th>สัดส่วน{showSales ? "ยอดขาย" : "ชั่วโมง"}</th>
              </tr></thead>
              <tbody>
                {byShop.map((s) => {
                  const shop = shopsById.get(s.id);
                  const p = showSales ? (cur.sales ? (s.sales / cur.sales) * 100 : 0) : cur.minutes ? (s.minutes / cur.minutes) * 100 : 0;
                  return (
                    <tr key={s.id}>
                      <td>{shop?.name ?? s.id}</td><td>{shop ? platformByCode(shop.platform).name : "—"}</td>
                      <td className="is-num">{fmtN.format(s.count)}</td><td className="is-num">{fmtH(s.minutes / 60)}</td>
                      {showSales && <><td className="is-num">{s.salesN ? fmtBaht(s.sales) : "—"}</td><td className="is-num">{s.salesN}/{s.count}</td></>}
                      <td><span className="ox-bar" style={{ width: Math.max(2, p * 1.4) }} /> <span className="ox-num ox-xs">{p.toFixed(1)}%</span></td>
                    </tr>
                  );
                })}
                {byShop.length === 0 && <tr><td colSpan={showSales ? 7 : 5} className="ox-muted">ไม่มีข้อมูลในช่วง {rangeLabel}</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
