"use client";
// แอดมิน: ตั้งค่าค่าคอมมิชชัน (supabase/015 + 016)
// - รออนุมัติค่าคอมพิเศษ (MC ลงชื่อแทน slot ที่ยกเลิก)
// - อัตรา % ตามแพลตฟอร์ม × ประเภท MC + ขั้นยอดนอกเวลา + ค่าคอมพิเศษ · ช่วงเวลาค่าคอมพิเศษ
// - ประเภท MC ใน / MC นอก + วัน-เวลาทำงาน รายคน (เลือกหลายคนแล้วตั้งทีเดียวได้)
// - วันหยุดพิเศษ นอกเหนือจากวันทำงานปกติ (supabase/019) · ทั้งทีม หรือเลือก MC
// - คำนวณค่าคอมใหม่ของรอบที่บันทึกแล้ว
import { useCallback, useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { backend, errorText } from "@/lib/backend";
import { bonusKey, COMMISSION_PLATFORMS, commissionFor, configToSettings, DEFAULT_SCHEDULE, fmtClock, fmtRate, GLOBAL_KEYS, MIN_KEYS, minBahtOf, minShopKey, TIER_MODE, tierShopKey, MC_TYPE_LABEL, MC_TYPES, parseClock, round2, ruleKey, validSchedule, validValue, WORK_DAYS, WORK_DAYS_LABEL, WORK_DAYS_SHORT, type McType, type WorkSchedule } from "@/lib/commission";
import { countedMinutes, fmtBaht, fmtMin } from "@/lib/live-report";
import { addDays, fmtD, fmtDY, todayBangkok } from "@/lib/time";
import { HOLIDAY_NAME_MAX, holidayDays, MAX_HOLIDAY_DAYS, validHoliday, type Holiday } from "@/lib/holidays";
import { PLATFORMS, type PlatformCode } from "@/lib/types";
import { Avatar, Button, Card, Field, PlatformMark, SectionTitle, useToast } from "./ui";
import { BonusDecision, useCommission } from "./LiveReport";
import { CalendarWeek, Time } from "./icons";
import { GiftIcon, SaveBar, SettingsBox, SettingsPanel, WalletIcon } from "./SettingsKit";

const platformName = (p: PlatformCode) => PLATFORMS.find((x) => x.code === p)?.name ?? p;
const cleanNum = (s: string, dp: number) => {
  const t = s.replace(/[^\d.]/g, "");
  if (dp === 0) return t.replace(/\./g, "").slice(0, 8);
  const [a, b] = t.split(".");
  return b === undefined ? a.slice(0, 3) : `${a.slice(0, 3)}.${b.slice(0, dp)}`;
};
const CLOCK_KEYS = new Set<string>(Object.values(GLOBAL_KEYS));

type CommSub = "rates" | "mc" | "bonus";
const COMM_SUBS: { id: CommSub; label: string }[] = [
  { id: "rates", label: "อัตราค่าคอม" },
  { id: "mc", label: "ประเภท MC และเวลางาน" },
  { id: "bonus", label: "อนุมัติและคำนวณใหม่" },
];

/** แท็บ "วันหยุด" ในหน้าตั้งค่า (supabase/019) */
export function HolidaysTab() {
  const c = useCommission();
  return (
    <SettingsPanel icon={<CalendarWeek size={26} />} title="วันหยุด" desc="วันหยุดพิเศษนอกเหนือจากวันทำงานปกติ · ใช้กับทั้งทีม หรือเลือก MC · รอบที่ไลฟ์ในวันหยุด = นอกเวลาทั้งวัน">
      {c.loaded && !c.installed
        ? <div className="ox-alert ox-alert--warning">ฐานข้อมูลยังไม่ได้ติดตั้งค่าคอมแบบแยกแพลตฟอร์ม — รัน supabase/015-commission-platform.sql ใน Supabase ก่อน</div>
        : <div className="ls-set-sub"><HolidayEditor /></div>}
    </SettingsPanel>
  );
}

/** แท็บ "ค่าคอมมิชชัน MC" ในหน้าตั้งค่า · หมวดย่อยทุกหมวดยังโหลดค้างไว้ (สลับหมวดย่อยแล้วค่าที่แก้ไม่หาย) */
export function CommissionTab({ onDirty }: { onDirty(d: boolean): void }) {
  const c = useCommission();
  const { schedulesById } = useStore();
  const [sub, setSub] = useState<CommSub>("rates");
  const [ratesDirty, setRatesDirty] = useState(false);
  const pending = useMemo(() => [...schedulesById.values()].filter((s) => s.report?.bonusClaim && s.report.bonusStatus === "PENDING").length, [schedulesById]);
  const markDirty = useCallback((d: boolean) => { setRatesDirty(d); onDirty(d); }, [onDirty]);
  return (
    <SettingsPanel icon={<WalletIcon size={26} />} title="ค่าคอมมิชชัน MC" desc="อัตราค่าคอมแยกแพลตฟอร์ม ช่วงเวลาค่าคอมพิเศษ ประเภท MC และเวลางาน">
      {c.loaded && !c.installed ? (
        <div className="ox-alert ox-alert--warning">ฐานข้อมูลยังไม่ได้ติดตั้งค่าคอมแบบแยกแพลตฟอร์ม — รัน supabase/015-commission-platform.sql ใน Supabase ก่อน · ระหว่างนี้ MC จะยังไม่เห็นค่าคอม</div>
      ) : (
        <>
          <div className="ls-set-subnav" role="tablist" aria-label="หมวดย่อยค่าคอม">
            {COMM_SUBS.map((s) => (
              <button key={s.id} type="button" role="tab" aria-selected={sub === s.id} className={`ls-set-subnav__item${sub === s.id ? " is-active" : ""}`} onClick={() => setSub(s.id)}>
                {s.label}
                {s.id === "rates" && ratesDirty && <span className="ls-set-dot" title="ยังไม่ได้บันทึก" aria-label="ยังไม่ได้บันทึก" />}
                {s.id === "bonus" && pending > 0 && <span className="ls-comm-count is-on">{pending}</span>}
              </button>
            ))}
          </div>
          <div hidden={sub !== "rates"}><RatesEditor onDirty={markDirty} /></div>
          <div hidden={sub !== "mc"} className="ls-set-sub"><McTypeTable /></div>
          <div hidden={sub !== "bonus"} className="ls-set-sub"><BonusQueue /><Recalc /></div>
        </>
      )}
    </SettingsPanel>
  );
}

/* ---------- รออนุมัติค่าคอมพิเศษ ---------- */
function BonusQueue() {
  const { schedulesById, shopsById } = useStore();
  const c = useCommission();
  const items = useMemo(() => [...schedulesById.values()]
    .filter((s) => s.report?.bonusClaim && s.report.bonusStatus === "PENDING")
    .sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime)), [schedulesById]);
  return (
    <div className="ls-comm-admin__block">
      <h3 className="ls-comm-admin__h">รออนุมัติค่าคอมพิเศษ <span className={`ls-comm-count${items.length ? " is-on" : ""}`}>{items.length}</span></h3>
      {items.length === 0 ? <p className="ox-xs ox-muted">ไม่มีคำขอค้าง · MC ติ๊ก "ลงชื่อแทน slot ที่ถูกยกเลิก" ตอนบันทึกผล แล้วคำขอจะมาขึ้นที่นี่</p> : (
        <ul className="ls-bonus-list">
          {items.map((s) => {
            const r = s.report!;
            const type = c.typeOf(r.liveHostId);
            const after = r.sales != null ? commissionFor(s, r.sales, type, c.config, c.scheduleOf(r.liveHostId), true, { shopId: s.shopId, minutes: countedMinutes(s, r) }) : null;
            return (
              <li key={s.id}>
                <PlatformMark platform={s.platform} size={18} />
                <div className="ls-bonus-list__main">
                  <strong>{r.liveHostName}</strong>
                  <span className="ox-xs ox-muted ox-num">{s.date.slice(8)}/{s.date.slice(5, 7)} · {s.startTime}–{s.endTime} · {shopsById.get(s.shopId)?.name ?? s.shopName}</span>
                </div>
                {r.sales != null && <div className="ls-bonus-list__num ox-num">
                  <span>{fmtBaht(r.sales)}</span>
                  {after && <small className="ox-muted">ค่าคอม {fmtBaht(r.commission ?? 0)} → {fmtBaht(after.amount)}</small>}
                </div>}
                <BonusDecision r={r} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/* ---------- อัตรา % ---------- */
function RatesEditor({ onDirty }: { onDirty(d: boolean): void }) {
  const c = useCommission();
  const toast = useToast();
  const { db } = useStore();
  // ขั้นต่ำรายร้าน (037): แสดงค่าที่ใช้อยู่จริงของทุกร้าน (ร้านที่ไม่ได้ตั้งแยก = ค่าของร้านใหม่)
  const minShops = useMemo(() => COMMISSION_PLATFORMS.flatMap((p) => db.shops.filter((x) => x.platform === p && validValue(minShopKey(x.id), 0))), [db.shops]);
  const shopIds = minShops.map((x) => x.id).join();
  const saved: Record<string, number> = { ...configToSettings(c.config), ...Object.fromEntries(minShops.map((x) => [minShopKey(x.id), minBahtOf(c.config, x.id)])), ...Object.fromEntries(minShops.map((x) => [tierShopKey(x.id), c.config.shopTier[x.id] ?? TIER_MODE.WHOLE])) };
  const init = () => Object.fromEntries(Object.entries(saved).map(([k, v]) => [k, CLOCK_KEYS.has(k) ? fmtClock(v) : String(v)]));
  const [draft, setDraft] = useState<Record<string, string>>(init);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  useEffect(() => setDraft(init()), [c.config, shopIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: string, v: string) => { setError(null); setDraft((d) => ({ ...d, [k]: v })); };
  const parse = (k: string, raw: string) => CLOCK_KEYS.has(k) ? parseClock(raw, k === GLOBAL_KEYS.bonusEnd) : raw.trim() === "" ? NaN : Number(raw);
  const bad = new Set(Object.entries(draft).filter(([k, raw]) => !validValue(k, parse(k, raw))).map(([k]) => k));
  const dirty = Object.entries(draft).some(([k, v]) => v !== (CLOCK_KEYS.has(k) ? fmtClock(saved[k]) : String(saved[k])));
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);

  async function save() {
    if (bad.size) { setError("แก้ช่องที่มีกรอบแดงก่อน"); return; }
    const values: Record<string, number> = {};
    for (const [k, raw] of Object.entries(draft)) { const n = parse(k, raw); if (n !== saved[k]) values[k] = n; }
    // แก้ค่าของ "ร้านที่เพิ่มใหม่" แล้วร้านเดิมต้องไม่เปลี่ยนตาม → บันทึกค่าของทุกร้านไปด้วย
    if (MIN_KEYS.baht in values) for (const x of minShops) values[minShopKey(x.id)] = Number(draft[minShopKey(x.id)]);
    if (!Object.keys(values).length) return;
    setBusy(true);
    setError(null);
    const r = await backend.setCommissionConfig(values);
    if (!r.ok) { setBusy(false); setError(errorText(r)); toast("danger", errorText(r)); return; }
    await c.reload();
    setBusy(false);
    setSavedAt(new Date().toISOString());
    toast("success", `บันทึกอัตราค่าคอมแล้ว (${Object.keys(values).length} ค่า)`);
  }

  const pct = (k: string, label: string) => (
    <span className="ls-pct"><input aria-label={label} aria-invalid={bad.has(k) || undefined} className={`ox-control ox-num${bad.has(k) ? " is-invalid" : ""}`} inputMode="decimal" value={draft[k] ?? ""} onChange={(e) => set(k, cleanNum(e.target.value, 2))} /><span aria-hidden>%</span></span>
  );
  const baht = (k: string, label: string) => (
    <span className="ls-baht"><span aria-hidden>฿</span><input aria-label={label} aria-invalid={bad.has(k) || undefined} className={`ox-control ox-num${bad.has(k) ? " is-invalid" : ""}`} inputMode="numeric" value={draft[k] ?? ""} onChange={(e) => set(k, cleanNum(e.target.value, 0))} /></span>
  );
  const num = (k: string) => Number(draft[k]) || 0;
  const bs = draft[GLOBAL_KEYS.bonusStart] || "—", be = draft[GLOBAL_KEYS.bonusEnd] || "—";
  const tkBonus = num(bonusKey("TIKTOK"));

  return (
    <div className="ls-set-rates">
      <p className="ox-xs ox-muted">ค่าคอม = ยอดขายของรอบ × % (บางร้านมีขั้นต่ำต่อไลฟ์) · รีไลฟ์ใช้ยอดรวม 2 รอบ · MC เห็นเฉพาะของตัวเอง · แก้อัตราแล้วมีผลกับรอบที่บันทึกหลังจากนี้ (รอบเก่าใช้ "คำนวณค่าคอมใหม่" ในหมวดอนุมัติและคำนวณใหม่)</p>

      <SettingsBox icon={<Time size={18} />} title="ช่วงเวลาค่าคอมพิเศษ">
        <div className="ls-set-grid2">
          <Field label="เวลาเริ่มต้น" htmlFor="cm-bs">
            <input id="cm-bs" type="time" className={`ox-control ox-num${bad.has(GLOBAL_KEYS.bonusStart) ? " is-invalid" : ""}`} value={draft[GLOBAL_KEYS.bonusStart] ?? ""} onChange={(e) => set(GLOBAL_KEYS.bonusStart, e.target.value)} />
          </Field>
          <Field label="เวลาสิ้นสุด" htmlFor="cm-be">
            <input id="cm-be" type="time" className={`ox-control ox-num${bad.has(GLOBAL_KEYS.bonusEnd) ? " is-invalid" : ""}`} value={draft[GLOBAL_KEYS.bonusEnd] ?? ""} onChange={(e) => set(GLOBAL_KEYS.bonusEnd, e.target.value)} />
          </Field>
        </div>
        <p className="ox-help">slot ต้องอยู่ในช่วงนี้ทั้ง slot จึงขอค่าคอมพิเศษได้ · เวลาสิ้นสุด 00:00 = เที่ยงคืน (จบวัน) · slot ที่ไลฟ์ข้ามเที่ยงคืน เช่น 22:00–02:00 จะอยู่นอกช่วงนี้</p>
      </SettingsBox>

      {COMMISSION_PLATFORMS.map((p) => {
        const showTier = p === "TIKTOK" || MC_TYPES.some((t) => num(ruleKey(p, t, "tierAt")) > 0 || saved[ruleKey(p, t, "tierAt")] > 0);
        const name = platformName(p);
        const tiered = MC_TYPES.some((t) => num(ruleKey(p, t, "tierAt")) > 0);
        const shops = minShops.filter((x) => x.platform === p);
        const namesOf = (m: number) => shops.filter((x) => draft[tierShopKey(x.id)] === String(m)).map((x) => x.name).join(", ");
        const excess = namesOf(TIER_MODE.EXCESS), noTier = namesOf(TIER_MODE.NONE);
        const exT = MC_TYPES.find((t) => num(ruleKey(p, t, "tierAt")) > 0);
        const ex = exT && { at: num(ruleKey(p, exT, "tierAt")), out: num(ruleKey(p, exT, "out")), high: num(ruleKey(p, exT, "outHigh")), sales: num(ruleKey(p, exT, "tierAt")) + 5000 };
        return (
          <section key={p} className={`ls-set-plat is-${p.toLowerCase()}`} aria-label={`ค่าคอม ${name}`}>
            <header className="ls-set-plat__head"><PlatformMark platform={p} size={24} /><strong>{name}</strong><span className="ls-set-plat__tag">ค่าคอมปกติ</span></header>
            <div className="ls-set-plat__scroll">
              <table className={`ls-set-rate${showTier ? " has-tier" : ""}`}>
                <thead><tr>
                  <th scope="col">ประเภท MC</th><th scope="col">ในเวลางาน</th><th scope="col">นอกเวลางาน</th>
                  {showTier && <><th scope="col">นอกเวลา · ยอดขายตั้งแต่</th><th scope="col">อัตรา</th></>}
                </tr></thead>
                <tbody>
                  {MC_TYPES.map((t) => {
                    const tk = ruleKey(p, t, "tierAt");
                    const label = `${name} ${MC_TYPE_LABEL[t]}`;
                    return (
                      <tr key={t}>
                        <th scope="row"><span className={`ls-mctype is-${t.toLowerCase()}`}>{MC_TYPE_LABEL[t]}</span></th>
                        <td>{t === "INTERNAL" ? pct(ruleKey(p, t, "in"), `${label} ในเวลางาน %`) : <span className="ox-xs ox-muted">ไม่ใช้ · นับนอกเวลาทุกรอบ</span>}</td>
                        <td>{pct(ruleKey(p, t, "out"), `${label} นอกเวลางาน %`)}</td>
                        {showTier && <>
                          <td>{baht(tk, `${label} ยอดขายตั้งแต่ (บาท · 0 = ไม่มีขั้น)`)}</td>
                          <td>{num(tk) > 0 ? pct(ruleKey(p, t, "outHigh"), `${label} อัตราเมื่อยอดถึงขั้น %`) : <span className="ox-xs ox-muted">ไม่มีขั้น</span>}</td>
                        </>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {tiered && c.minPay && (
              <fieldset className="ls-split">
                <legend>เมื่อยอดถึงขั้น คิดแบบไหน</legend>
                {shops.map((x) => (
                  <label key={x.id}><span>{x.name}</span>
                    <select className="ox-control" value={draft[tierShopKey(x.id)] ?? "0"} onChange={(e) => set(tierShopKey(x.id), e.target.value)}>
                      <option value={TIER_MODE.WHOLE}>{ex ? fmtRate(ex.high) : "ขั้นสูง"} ทั้งยอด</option>
                      <option value={TIER_MODE.EXCESS}>{ex ? fmtRate(ex.high) : "ขั้นสูง"} เฉพาะส่วนเกิน</option>
                      <option value={TIER_MODE.NONE}>{ex ? fmtRate(ex.out) : "นอกเวลา"} ทั้งยอด (ไม่มีขั้น)</option>
                    </select>
                  </label>
                ))}
              </fieldset>
            )}
            <ul className="ls-set-rules">
              <li>ในเวลา / นอกเวลา นับเฉพาะ MC ใน: ดูจากวันและเวลาเริ่ม slot เทียบกับวัน-เวลางานของคนนั้น · วันที่ไม่ใช่วันทำงาน (เช่น ส.–อา. ของคนที่ทำ จ–ศ) และวันหยุดพิเศษ = นอกเวลาทั้งวัน · MC นอก = นอกเวลาทุกรอบ</li>
              {MC_TYPES.filter((t) => num(ruleKey(p, t, "tierAt")) > 0).map((t) => (
                <li key={t}>{MC_TYPE_LABEL[t]}: นอกเวลาและยอดตั้งแต่ <b className="ox-num">฿{num(ruleKey(p, t, "tierAt")).toLocaleString("th-TH")}</b> ขึ้นไป (รวมยอดเท่ากับพอดี) ได้ <b className="ox-num">{fmtRate(num(ruleKey(p, t, "outHigh")))}</b> ของยอดทั้งรอบ</li>
              ))}
              {tiered && noTier && <li>ยกเว้น <b>{noTier}</b>: ไม่ใช้ขั้นยอด ใช้อัตรานอกเวลาทั้งยอด ไม่ว่ายอดเท่าไหร่</li>}
              {tiered && excess && <li>ยกเว้น <b>{excess}</b>: ยอดถึงขั้นแล้ว อัตราขั้นสูงใช้เฉพาะ<b>ส่วนที่เกิน</b> ส่วนแรกใช้อัตรานอกเวลาตามปกติ{ex && <> · เช่น ยอด <span className="ox-num">฿{ex.sales.toLocaleString("th-TH")}</span> = <span className="ox-num">{ex.at.toLocaleString("th-TH")} × {fmtRate(ex.out)} + {(ex.sales - ex.at).toLocaleString("th-TH")} × {fmtRate(ex.high)} = {fmtBaht(round2((ex.at * ex.out + (ex.sales - ex.at) * ex.high) / 100))}</span></>}</li>}
              {showTier && <li>ยอดขายตั้งแต่ 0 = ไม่มีขั้น (ใช้อัตรานอกเวลาตามปกติ)</li>}
            </ul>
          </section>
        );
      })}

      <SettingsBox icon={<WalletIcon size={18} />} title="ค่าคอมขั้นต่ำต่อไลฟ์ (รายร้าน)">
        {!c.minPay ? <div className="ox-alert ox-alert--warning">ฐานข้อมูลยังไม่ได้ติดตั้งค่าคอมขั้นต่ำ — รัน supabase/037-commission-shop-rules.sql ใน Supabase ก่อน</div> : <>
          <div className="ls-min-time">
            <label htmlFor="cm-min">ไลฟ์จริงอย่างน้อย</label>
            <div className="ls-unit-input"><input id="cm-min" className={`ox-control ox-num${bad.has(MIN_KEYS.minutes) ? " is-invalid" : ""}`} aria-invalid={bad.has(MIN_KEYS.minutes) || undefined} inputMode="numeric" value={draft[MIN_KEYS.minutes] ?? ""} onChange={(e) => set(MIN_KEYS.minutes, cleanNum(e.target.value, 0).slice(0, 4))} /><span aria-hidden>นาที</span></div>
            {num(MIN_KEYS.minutes) > 0 && <span className="ox-xs ox-muted ox-num">= {fmtMin(num(MIN_KEYS.minutes))}</span>}
          </div>
          <ul className="ls-min-shops">
            {minShops.map((x) => (
              <li key={x.id}><PlatformMark platform={x.platform} size={20} /><span>{x.name}</span>{num(minShopKey(x.id)) === 0 && <small className="ox-muted">ไม่ใช้</small>}{baht(minShopKey(x.id), `${x.name} ${platformName(x.platform)} ค่าคอมขั้นต่ำต่อไลฟ์ (บาท · 0 = ไม่มี)`)}</li>
            ))}
            <li className="is-new"><span>ร้านที่เพิ่มใหม่ภายหลัง</span>{num(MIN_KEYS.baht) === 0 && <small className="ox-muted">ไม่ใช้</small>}{baht(MIN_KEYS.baht, "ร้านที่เพิ่มใหม่ ค่าคอมขั้นต่ำต่อไลฟ์ (บาท · 0 = ไม่มี)")}</li>
          </ul>
          <label className="ls-min-in"><input type="checkbox" checked={draft[MIN_KEYS.inHours] === "1"} onChange={(e) => set(MIN_KEYS.inHours, e.target.checked ? "1" : "0")} /><span>ใช้กับรอบในเวลางานของ MC ใน ด้วย</span></label>
          <ul className="ls-set-rules">
            <li>ไลฟ์ครบเวลานี้ ได้ค่าคอมอย่างน้อยเท่าขั้นต่ำของร้าน · ถ้ายอดขาย × % ได้มากกว่า จ่ายตาม % (เช่น ขั้นต่ำ ฿150 ที่ 3% = ยอดเกิน ฿5,000)</li>
            <li>ไลฟ์ไม่ถึงเวลานี้ จ่ายตามยอดขาย × % อย่างเดียว</li>
            <li>นับ 1 ขั้นต่ำต่อการบันทึกผล 1 ครั้ง (ไลฟ์ต่อเนื่อง 4 ชม. = ขั้นต่ำครั้งเดียว) · ใส่ 0 = ร้านนั้นไม่มีขั้นต่ำ</li>
          </ul>
        </>}
      </SettingsBox>

      <section className="ls-set-bonus" aria-label="ค่าคอมพิเศษ">
        <header className="ls-set-bonus__head">
          <span className="ls-set-bonus__icon"><GiftIcon size={22} /></span>
          <div><strong>ค่าคอมพิเศษเมื่อรับ slot ที่ถูกยกเลิก</strong><p className="ox-xs ox-muted">แยกจากค่าคอมปกติ · บวกเพิ่มเป็นจุดเปอร์เซ็นต์ · ใช้ทั้ง MC ใน และ MC นอก</p></div>
        </header>
        <div className="ls-set-bonus__rows">
          {COMMISSION_PLATFORMS.map((p) => {
            const k = bonusKey(p);
            const show = p === "TIKTOK" || saved[k] > 0 || num(k) > 0;
            return (
              <div key={p} className={`ls-set-bonus__row${show ? "" : " is-off"}`}>
                <PlatformMark platform={p} size={18} /><span>{platformName(p)}</span>
                {show ? <><b aria-hidden>+</b>{pct(k, `${platformName(p)} ค่าคอมพิเศษ %`)}</> : <span className="ox-xs ox-muted">ไม่มีค่าคอมพิเศษ</span>}
              </div>
            );
          })}
        </div>
        <ul className="ls-set-rules">
          <li>MC ติ๊ก &quot;ลงชื่อแทน slot ที่ถูกยกเลิก&quot; ตอนบันทึกผล แล้วแอดมินตรวจว่ารับช่วงต่อจาก slot ที่ถูกยกเลิกจริงก่อนอนุมัติ</li>
          <li>slot ต้องอยู่ในช่วงเวลาค่าคอมพิเศษทั้ง slot (<span className="ox-num">{bs}–{be}</span>)</li>
          {tkBonus > 0 && <li>ตัวอย่าง TikTok +{fmtRate(tkBonus)}: {[1, 3, 4].map((x) => `${fmtRate(x)} → ${fmtRate(round2(x + tkBonus))}`).join(" · ")}</li>}
        </ul>
      </section>

      {bad.size > 0 && <div className="ox-alert ox-alert--danger" role="alert">ช่องที่มีกรอบแดงไม่ถูกต้อง · % ต้องอยู่ระหว่าง 0–50 (ค่าคอมพิเศษ 0–10) ทศนิยมไม่เกิน 2 ตำแหน่ง · ยอดขายเป็นจำนวนเต็ม · เวลาต้องกรอกให้ครบ</div>}
      <SaveBar dirty={dirty} busy={busy} disabled={!c.loaded || bad.size > 0} error={error} savedAt={savedAt} onSave={() => void save()} onReset={() => { setError(null); setDraft(init()); }} />
    </div>
  );
}

/* ---------- วัน-เวลาทำงาน: เลือกวัน (จ–ศ / จ–ส) + เวลาเริ่ม-เลิก ---------- */
function ScheduleEditor({ value, busy, cta, onSave, onCancel }: { value: WorkSchedule; busy: boolean; cta: string; onSave(s: WorkSchedule): void; onCancel?(): void }) {
  const toast = useToast();
  const [days, setDays] = useState(value.days);
  const [start, setStart] = useState(fmtClock(value.start));
  const [end, setEnd] = useState(fmtClock(value.end));
  function save() {
    const s: WorkSchedule = { days, start: parseClock(start), end: parseClock(end, true) };
    if (!validSchedule(s)) { toast("danger", "กรอกเวลาให้ครบ และเวลาเริ่มต้องก่อนเวลาเลิกงาน"); return; }
    onSave(s);
  }
  return (
    <div className="ls-sched-edit">
      <div className="ls-seg-mini" role="radiogroup" aria-label="วันทำงาน">
        {WORK_DAYS.map((d) => (
          <button key={d} type="button" role="radio" aria-checked={days === d} className={days === d ? "is-active is-days" : ""} onClick={() => setDays(d)}>{WORK_DAYS_LABEL[d]}</button>
        ))}
      </div>
      <div className="ls-time-range ls-sched-edit__time">
        <input type="time" className="ox-control ox-num" aria-label="เวลาเริ่มงาน" value={start} onChange={(e) => setStart(e.target.value)} />
        <span>–</span>
        <input type="time" className="ox-control ox-num" aria-label="เวลาเลิกงาน (00:00 = เที่ยงคืน)" value={end} onChange={(e) => setEnd(e.target.value)} />
      </div>
      <Button size="sm" variant="primary" disabled={busy} onClick={save}>{cta}</Button>
      {onCancel && <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>ยกเลิก</Button>}
    </div>
  );
}
const schedText = (s: WorkSchedule) => `${WORK_DAYS_SHORT[s.days]} ${fmtClock(s.start)}–${fmtClock(s.end)}`;

/* ---------- ประเภท MC + วัน-เวลาทำงาน รายคน (เลือกหลายคน) ---------- */
function McTypeTable() {
  const { db } = useStore();
  const c = useCommission();
  const toast = useToast();
  const hosts = useMemo(() => db.members.filter((m) => m.isHost && m.active && !m.isDemo).sort((a, b) => a.name.localeCompare(b.name, "th")), [db.members]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"ALL" | McType>("ALL");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const counts = { INTERNAL: 0, FREELANCE: 0 } as Record<McType, number>;
  for (const h of hosts) counts[c.typeOf(h.id)]++;
  const shown = hosts.filter((h) => (filter === "ALL" || c.typeOf(h.id) === filter) && (!q.trim() || `${h.name} ${h.nickname}`.toLowerCase().includes(q.trim().toLowerCase())));
  const allShown = shown.length > 0 && shown.every((h) => sel.has(h.id));
  const toggle = (id: string) => setSel((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = () => setSel((x) => { const n = new Set(x); for (const h of shown) if (allShown) n.delete(h.id); else n.add(h.id); return n; });

  async function apply(ids: string[], type: McType) {
    if (!ids.length) return;
    setBusy(true);
    const r = await backend.setMcType(ids, type);
    if (!r.ok) { setBusy(false); toast("danger", errorText(r)); return; }
    await c.reload();
    setBusy(false);
    setSel(new Set());
    toast("success", ids.length === 1 ? `ตั้ง ${hosts.find((h) => h.id === ids[0])?.name ?? ""} เป็น ${MC_TYPE_LABEL[type]} แล้ว` : `ตั้ง ${ids.length} คนเป็น ${MC_TYPE_LABEL[type]} แล้ว`);
  }

  async function applySchedule(ids: string[], sched: WorkSchedule) {
    if (!ids.length) return;
    setBusy(true);
    const r = await backend.setMcSchedule(ids, sched);
    if (!r.ok) { setBusy(false); toast("danger", errorText(r)); return; }
    await c.reload();
    setBusy(false);
    setEditing(null);
    if (ids.length > 1) setSel(new Set());
    toast("success", `ตั้งเวลางาน ${schedText(sched)} ให้ ${ids.length === 1 ? hosts.find((h) => h.id === ids[0])?.name ?? "" : `${ids.length} คน`} แล้ว`);
  }

  return (
    <div className="ls-comm-admin__block">
      <div className="ls-comm-admin__bar">
        <h3 className="ls-comm-admin__h">ประเภท MC และเวลางานรายคน</h3>
        <div className="ls-seg-mini" role="radiogroup" aria-label="กรองตามประเภท">
          {(["ALL", ...MC_TYPES] as const).map((f) => (
            <button key={f} type="button" role="radio" aria-checked={filter === f} className={filter === f ? "is-active is-filter" : ""} onClick={() => setFilter(f)}>
              {f === "ALL" ? `ทั้งหมด ${hosts.length}` : `${MC_TYPE_LABEL[f]} ${counts[f]}`}
            </button>
          ))}
        </div>
        <input className="ox-control ls-comm-admin__search" type="search" placeholder="ค้นหา MC" aria-label="ค้นหา MC" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <div className={`ls-bulk${sel.size ? " is-on" : ""}`} role="region" aria-label="ตั้งค่าหลายคน">
        <label className="ls-check"><input type="checkbox" checked={allShown} onChange={toggleAll} disabled={!shown.length} /><span>เลือกทั้งหมด{q || filter !== "ALL" ? "ที่แสดง" : ""}</span></label>
        {sel.size > 0 ? <>
          <strong className="ls-bulk__n">เลือก {sel.size} คน</strong>
          <span className="ox-xs ox-muted">ตั้งเป็น</span>
          {MC_TYPES.map((t) => <Button key={t} size="sm" variant="primary" className={`ls-bulk__btn is-${t.toLowerCase()}`} disabled={busy} onClick={() => void apply([...sel], t)}>{MC_TYPE_LABEL[t]}</Button>)}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setSel(new Set())}>ล้างการเลือก</Button>
          {c.schedules && (
            <div className="ls-bulk__sched">
              <span className="ox-xs ox-muted">วัน-เวลาทำงาน</span>
              <ScheduleEditor key={[...sel].join()} value={DEFAULT_SCHEDULE} busy={busy} cta={`ตั้งเวลางาน ${sel.size} คน`} onSave={(x) => void applySchedule([...sel], x)} />
            </div>
          )}
        </> : <span className="ox-xs ox-muted">ติ๊กเลือก MC หลายคน แล้วตั้งประเภทหรือวัน-เวลาทำงานทีเดียว</span>}
      </div>
      {!c.schedules && c.loaded && <div className="ox-alert ox-alert--warning ox-xs">ยังตั้งวัน-เวลาทำงานรายคนไม่ได้ — รัน supabase/016-mc-work-schedule.sql ใน Supabase ก่อน</div>}

      {hosts.length === 0 ? <p className="ox-muted">ยังไม่มี MC ในระบบ</p> : shown.length === 0 ? <p className="ox-muted ox-xs">ไม่พบ MC ตามที่ค้นหา</p> : (
        <div className="ls-type-list">
          {shown.map((h) => {
            const t = c.typeOf(h.id);
            const sc = c.scheduleOf(h.id);
            return (
              <div key={h.id} className={`ls-type-row${sel.has(h.id) ? " is-sel" : ""}`}>
                <label className="ls-type-row__who">
                  <input type="checkbox" checked={sel.has(h.id)} onChange={() => toggle(h.id)} aria-label={`เลือก ${h.name}`} />
                  <Avatar member={h} /><span>{h.name}</span>
                </label>
                <div className="ls-seg-mini" role="radiogroup" aria-label={`ประเภทของ ${h.name}`}>
                  {MC_TYPES.map((x) => (
                    <button key={x} type="button" role="radio" aria-checked={t === x} disabled={busy} className={`is-${x.toLowerCase()}${t === x ? " is-active" : ""}`} onClick={() => t !== x && void apply([h.id], x)}>{MC_TYPE_LABEL[x]}</button>
                  ))}
                </div>
                {c.schedules && (editing === h.id ? (
                  <ScheduleEditor value={sc} busy={busy} cta="บันทึก" onSave={(x) => void applySchedule([h.id], x)} onCancel={() => setEditing(null)} />
                ) : t === "INTERNAL" ? (
                  <button type="button" className="ls-sched-chip" disabled={busy} onClick={() => setEditing(h.id)} aria-label={`แก้วัน-เวลาทำงานของ ${h.name}`}>
                    <span className="ox-muted">เวลางาน</span> <strong className="ox-num">{schedText(sc)}</strong> <span className="ls-sched-chip__edit">แก้</span>
                  </button>
                ) : (
                  <span className="ls-sched-chip is-na ox-muted">MC นอก · ไม่ใช้เวลางาน</span>
                ))}
              </div>
            );
          })}
        </div>
      )}
      <p className="ox-xs ox-muted">MC ที่ยังไม่ได้ตั้ง = MC ใน · เวลางาน จันทร์–ศุกร์ 08:00–16:00 · ในเวลา = วันทำงานและเริ่มไลฟ์ตั้งแต่เวลาเริ่มงานจนก่อนเวลาเลิกงาน · วันหยุดพิเศษตั้งได้ที่แท็บ "วันหยุด"</p>
    </div>
  );
}


/* ---------- วันหยุดพิเศษ (supabase/019) ---------- */
const holidayRange = (h: Pick<Holiday, "from" | "to">) =>
  h.from === h.to ? fmtDY(h.from) : h.from.slice(0, 7) === h.to.slice(0, 7) ? `${fmtD(h.from).split(" ")[0]}–${fmtDY(h.to)}` : `${fmtD(h.from)} – ${fmtDY(h.to)}`;

function HolidayEditor() {
  const { db } = useStore();
  const c = useCommission();
  const toast = useToast();
  const today = todayBangkok();
  const hosts = useMemo(() => db.members.filter((m) => m.isHost && m.active && !m.isDemo).sort((a, b) => a.name.localeCompare(b.name, "th")), [db.members]);
  const nameOf = (id: string) => { const m = db.members.find((x) => x.id === id); return m ? m.nickname || m.name : id; };
  const blank = { id: undefined as string | undefined, from: today, to: today, name: "", all: true, hostIds: [] as string[] };
  const [form, setForm] = useState(blank);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPast, setShowPast] = useState(false);

  const list = c.holidays ?? [];
  const upcoming = list.filter((h) => h.to >= today);
  const past = list.filter((h) => h.to < today).reverse();
  const shownHosts = hosts.filter((h) => !q.trim() || `${h.name} ${h.nickname}`.toLowerCase().includes(q.trim().toLowerCase()));
  const draft = { from: form.from, to: form.to, name: form.name, hostIds: form.all ? [] : form.hostIds };
  const err = !form.from || !form.to ? "เลือกวันที่ให้ครบ"
    : form.to < form.from ? "วันสุดท้ายต้องไม่ก่อนวันแรก"
    : holidayDays(draft) > MAX_HOLIDAY_DAYS ? `ตั้งได้ครั้งละไม่เกิน ${MAX_HOLIDAY_DAYS} วัน`
    : !form.name.trim() ? "ใส่ชื่อวันหยุด"
    : !form.all && !form.hostIds.length ? "เลือก MC อย่างน้อย 1 คน" : null;

  function edit(h: Holiday) {
    setForm({ id: h.id, from: h.from, to: h.to, name: h.name, all: !h.hostIds.length, hostIds: h.hostIds });
    setQ(""); setOpen(true);
  }
  async function save() {
    if (err || !validHoliday(draft)) { toast("danger", err ?? "ข้อมูลไม่ถูกต้อง"); return; }
    setBusy(true);
    const r = await backend.saveHoliday({ ...draft, id: form.id });
    if (!r.ok) { setBusy(false); toast("danger", errorText(r)); return; }
    await c.reload();
    setBusy(false); setOpen(false); setForm(blank);
    toast("success", `${form.id ? "แก้" : "เพิ่ม"}วันหยุด “${draft.name.trim()}” แล้ว${draft.from <= today ? " · รอบที่บันทึกแล้วกด “คำนวณค่าคอมใหม่” ด้านล่าง" : ""}`);
  }
  async function remove(h: Holiday) {
    if (!window.confirm(`ลบวันหยุด “${h.name}” (${holidayRange(h)})?`)) return;
    setBusy(true);
    const r = await backend.deleteHoliday(h.id);
    if (!r.ok) { setBusy(false); toast("danger", errorText(r)); return; }
    await c.reload();
    setBusy(false);
    toast("success", `ลบวันหยุด “${h.name}” แล้ว${h.from <= today ? " · รอบที่บันทึกแล้วกด “คำนวณค่าคอมใหม่” ด้านล่าง" : ""}`);
  }
  const row = (h: Holiday) => (
    <li key={h.id} className={`ls-hol-row${h.to < today ? " is-past" : ""}`}>
      <span className="ls-hol-row__date ox-num">{holidayRange(h)}{h.from !== h.to && <small className="ox-muted"> · {holidayDays(h)} วัน</small>}</span>
      <span className="ls-hol-row__name"><strong>{h.name}</strong>
        <small className="ox-muted">{h.hostIds.length ? `เฉพาะ ${h.hostIds.length <= 3 ? h.hostIds.map(nameOf).join(", ") : `${h.hostIds.slice(0, 3).map(nameOf).join(", ")} และอีก ${h.hostIds.length - 3} คน`}` : "MC ทุกคน"}</small></span>
      <span className="ls-hol-row__btns">
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => edit(h)}>แก้</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove(h)}>ลบ</Button>
      </span>
    </li>
  );

  return (
    <div className="ls-comm-admin__block ls-hol">
      <div className="ls-comm-admin__bar">
        <h3 className="ls-comm-admin__h">วันหยุดพิเศษ <span className={`ls-comm-count${upcoming.length ? " is-on" : ""}`}>{upcoming.length}</span></h3>
        {c.holidays && !open && <Button size="sm" variant="primary" onClick={() => { setForm(blank); setQ(""); setOpen(true); }}>เพิ่มวันหยุด</Button>}
      </div>
      <p className="ox-xs ox-muted">วันหยุดนอกเหนือจากวันทำงานปกติ (จ–ศ / จ–ส) เช่น วันหยุดนักขัตฤกษ์ หรือวันลาของ MC บางคน · รอบที่เริ่มในวันหยุดของ MC คนที่ไลฟ์ = <strong>นอกเวลา</strong> · อัตรา % ไม่เปลี่ยน · MC เห็นเฉพาะวันหยุดของตัวเองในปฏิทิน</p>
      {c.loaded && !c.holidays ? <div className="ox-alert ox-alert--warning ox-xs">ยังตั้งวันหยุดพิเศษไม่ได้ — รัน supabase/019-holidays.sql ใน Supabase ก่อน</div> : <>
        {open && (
          <div className="ls-hol-form" role="group" aria-label={form.id ? "แก้วันหยุด" : "เพิ่มวันหยุด"}>
            <div className="ls-hol-form__dates">
              <Field label="ตั้งแต่วันที่" htmlFor="hol-from">
                <input id="hol-from" type="date" className="ox-control ox-num" value={form.from} onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, from: v, to: f.to < v || f.to === f.from ? v : f.to })); }} />
              </Field>
              <Field label="ถึงวันที่" htmlFor="hol-to">
                <input id="hol-to" type="date" className="ox-control ox-num" value={form.to} min={form.from} max={form.from ? addDays(form.from, MAX_HOLIDAY_DAYS - 1) : undefined} onChange={(e) => setForm((f) => ({ ...f, to: e.target.value }))} />
              </Field>
              <Field label="ชื่อวันหยุด" htmlFor="hol-name">
                <input id="hol-name" className="ox-control" maxLength={HOLIDAY_NAME_MAX} placeholder="เช่น วันสิ้นปี" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
              </Field>
            </div>
            <div className="ls-seg-mini" role="radiogroup" aria-label="ใช้กับ">
              <button type="button" role="radio" aria-checked={form.all} className={form.all ? "is-active is-filter" : ""} onClick={() => setForm((f) => ({ ...f, all: true }))}>MC ทุกคน</button>
              <button type="button" role="radio" aria-checked={!form.all} className={!form.all ? "is-active is-filter" : ""} onClick={() => setForm((f) => ({ ...f, all: false }))}>เลือก MC{!form.all && form.hostIds.length ? ` (${form.hostIds.length})` : ""}</button>
            </div>
            {!form.all && (
              <div className="ls-hol-pick">
                <input className="ox-control" type="search" placeholder="ค้นหา MC" aria-label="ค้นหา MC" value={q} onChange={(e) => setQ(e.target.value)} />
                <div className="ls-hol-pick__list">
                  {shownHosts.map((h) => (
                    <label key={h.id} className="ls-check">
                      <input type="checkbox" checked={form.hostIds.includes(h.id)} onChange={(e) => { const on = e.target.checked; setForm((f) => ({ ...f, hostIds: on ? [...f.hostIds, h.id] : f.hostIds.filter((x) => x !== h.id) })); }} />
                      <Avatar member={h} /><span>{h.nickname || h.name}</span>
                    </label>
                  ))}
                  {!shownHosts.length && <p className="ox-xs ox-muted">ไม่พบ MC</p>}
                </div>
              </div>
            )}
            {err && <p className="ox-xs ls-hol-form__err" role="alert">{err}</p>}
            <div className="ox-row">
              <Button variant="primary" disabled={busy || !!err} onClick={() => void save()}>{busy ? "กำลังบันทึก…" : form.id ? "บันทึกการแก้ไข" : `เพิ่มวันหยุด${holidayDays(draft) > 1 && !err ? ` ${holidayDays(draft)} วัน` : ""}`}</Button>
              <Button variant="ghost" disabled={busy} onClick={() => { setOpen(false); setForm(blank); }}>ยกเลิก</Button>
            </div>
          </div>
        )}
        {upcoming.length === 0 ? <p className="ox-xs ox-muted">ยังไม่มีวันหยุดพิเศษที่กำลังจะถึง</p> : <ul className="ls-hol-list">{upcoming.map(row)}</ul>}
        {past.length > 0 && <>
          <button type="button" className="ls-hol-more" onClick={() => setShowPast((v) => !v)} aria-expanded={showPast}>{showPast ? "ซ่อนวันหยุดที่ผ่านมา" : `ดูวันหยุดที่ผ่านมา (${past.length})`}</button>
          {showPast && <ul className="ls-hol-list">{past.map(row)}</ul>}
        </>}
      </>}
    </div>
  );
}

/* ---------- คำนวณใหม่ ---------- */
function Recalc() {
  const { refreshReports } = useStore();
  const toast = useToast();
  const [from, setFrom] = useState(() => `${todayBangkok().slice(0, 7)}-01`);
  const [busy, setBusy] = useState(false);
  async function run() {
    if (!window.confirm(`คำนวณค่าคอมใหม่ของทุกรอบตั้งแต่ ${from} ด้วยอัตรา ประเภท MC และเวลางานปัจจุบัน? ค่าคอมเดิมของรอบเหล่านั้นจะถูกแทนที่`)) return;
    setBusy(true);
    const r = await backend.recalcCommission(from);
    setBusy(false);
    if (!r.ok) { toast("danger", errorText(r)); return; }
    await refreshReports();
    toast("success", `คำนวณใหม่แล้ว ${(r as { count: number }).count} รอบ`);
  }
  return (
    <div className="ls-comm-admin__block">
      <h3 className="ls-comm-admin__h">คำนวณค่าคอมใหม่</h3>
      <p className="ox-xs ox-muted">ใช้หลังแก้อัตรา ตั้งประเภท MC เวลางาน หรือวันหยุดพิเศษ · คิดใหม่ทุกรอบที่มียอดตั้งแต่วันที่เลือก (ค่าคอมพิเศษที่อนุมัติแล้วยังนับ)</p>
      <div className="ox-row">
        <input type="date" className="ox-control ox-num ls-recalc__date" aria-label="ตั้งแต่วันที่" value={from} max={todayBangkok()} onChange={(e) => setFrom(e.target.value)} />
        <Button variant="secondary" disabled={busy || !from} onClick={() => void run()}>{busy ? "กำลังคำนวณ…" : "คำนวณค่าคอมใหม่"}</Button>
      </div>
    </div>
  );
}

