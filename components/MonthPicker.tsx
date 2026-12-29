"use client";
// เลือกเดือน/ปีจากปุ่มชื่อเดือน — ใช้ร่วมกัน: หน้าจัดตาราง (แอดมิน) และหน้าตารางไลฟ์ (MC)
import { useEffect, useRef, useState } from "react";
import { fmtMonthName } from "@/lib/time";
import { Button } from "./ui";
import { ChevronDown, ChevronLeft, ChevronRight } from "./icons";

const TH_MONTH_SHORT = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat("th-TH", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2027, i, 1))));

/** ปุ่มชื่อเดือน → กดแล้วเลือกเดือน/ปีได้ทันที (แทนการกดลูกศรทีละเดือน) */
export function MonthPicker({ month, thisMonth, isApp, onPick, plain }: { month: string; thisMonth: string; /** เดือนไหนทำในแอป · null = ไม่แสดง */ isApp: ((m: string) => boolean) | null; onPick: (m: string) => void; /** ไม่บอกที่มาของตาราง (หน้า MC) */ plain?: boolean }) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(Number(month.slice(0, 4)));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div className="ls-mpick" ref={ref}>
      <button type="button" className="ls-mpick__btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => { setYear(Number(month.slice(0, 4))); setOpen(!open); }}>
        <strong>{fmtMonthName(month)}</strong><ChevronDown size={16} />
      </button>
      {open && <div className="ls-mpick__pop" role="dialog" aria-label="เลือกเดือน">
        <div className="ls-mpick__year">
          <Button variant="ghost" icon size="sm" aria-label="ปีก่อนหน้า" onClick={() => setYear(year - 1)}><ChevronLeft size={16} /></Button>
          <strong className="ox-num">{year}</strong>
          <Button variant="ghost" icon size="sm" aria-label="ปีถัดไป" onClick={() => setYear(year + 1)}><ChevronRight size={16} /></Button>
        </div>
        <div className="ls-mpick__grid">
          {TH_MONTH_SHORT.map((label, i) => {
            const m = `${year}-${String(i + 1).padStart(2, "0")}`;
            const app = !!isApp?.(m);
            return <button key={m} type="button" className={`ls-mpick__m${m === month ? " is-active" : ""}${m === thisMonth ? " is-now" : ""}${app ? " is-app" : ""}`}
              aria-current={m === month ? "true" : undefined} title={plain ? undefined : app ? "ทำตารางในแอป" : "ตารางจาก Google Sheets (ดูอย่างเดียว)"}
              onClick={() => { setOpen(false); if (m !== month) onPick(m); }}>{label}</button>;
          })}
        </div>
        <div className="ls-mpick__foot ox-xs ox-muted">
          {isApp && <span><i className="ls-mpick__dot" />ทำในแอป</span>}
          {month !== thisMonth && <button type="button" className="ls-mpick__now" onClick={() => { setOpen(false); onPick(thisMonth); }}>ไปเดือนนี้</button>}
        </div>
      </div>}
    </div>
  );
}
