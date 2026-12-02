"use client";
// ภาษาของหน้าเว็บ (TH / EN) — จำไว้ในเครื่องของผู้ใช้ · ค่าเริ่มต้น = ไทย
// ใช้: const { t, lang } = useLang(); t("หน้าหลัก", "Home")
// รอบแรกแปลเมนู (Sidebar / Header / แถบล่าง) + หน้าหลักแอดมิน · หน้าอื่นยังเป็นภาษาไทย
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { storage } from "./storage";
import { dayIndex } from "./time";

export type Lang = "th" | "en";
const KEY = "live-schedule:lang";

const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: "th", setLang: () => {} });

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>("th");
  useEffect(() => { if (storage.get<Lang>(KEY) === "en") setLangState("en"); }, []);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const setLang = useCallback((l: Lang) => { storage.set(KEY, l); setLangState(l); }, []);
  return <Ctx.Provider value={{ lang, setLang }}>{children}</Ctx.Provider>;
}

export function useLang() {
  const { lang, setLang } = useContext(Ctx);
  const t = useCallback((th: string, en: string) => (lang === "en" ? en : th), [lang]);
  return { lang, setLang, t };
}

/* ---------- วันที่ตามภาษา ---------- */
const loc = (lang: Lang) => (lang === "en" ? "en-GB" : "th-TH-u-ca-gregory");
const asDate = (date: string) => new Date(dayIndex(date) * 86_400_000);
const cache = new Map<string, Intl.DateTimeFormat>();
const fmt = (lang: Lang, kind: "long" | "ts", opts: Intl.DateTimeFormatOptions) => {
  const k = `${lang}:${kind}`;
  if (!cache.has(k)) cache.set(k, new Intl.DateTimeFormat(loc(lang), opts));
  return cache.get(k)!;
};
/** วันพุธที่ 2 ธันวาคม 2026 · Wednesday, 2 December 2026 */
export const fmtLongIn = (lang: Lang, date: string) =>
  fmt(lang, "long", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(asDate(date));
/** 2 ธ.ค. 2026 13:28 · 2 Dec 2026, 13:28 */
export const fmtTsIn = (lang: Lang, iso: string | null | undefined) =>
  iso ? fmt(lang, "ts", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" }).format(new Date(iso)) : "—";

/** เวลาที่ผ่านมา: เมื่อสักครู่ · 12 นาทีที่แล้ว · 3 ชม.ที่แล้ว · เกิน 1 วัน = วันเวลาเต็ม */
export const fmtAgoIn = (lang: Lang, iso: string, nowMs: number) => {
  const min = Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 60_000));
  if (min < 1) return lang === "en" ? "just now" : "เมื่อสักครู่";
  if (min < 60) return lang === "en" ? `${min} min ago` : `${min} นาทีที่แล้ว`;
  if (min < 1440) { const h = Math.floor(min / 60); return lang === "en" ? `${h} h ago` : `${h} ชม.ที่แล้ว`; }
  return fmtTsIn(lang, iso);
};

/** ปุ่มสลับภาษา TH | EN */
export function LangToggle({ className = "" }: { className?: string }) {
  const { lang, setLang } = useLang();
  return (
    <div className={`ls-lang ${className}`} role="group" aria-label={lang === "en" ? "Language" : "ภาษา"}>
      {(["th", "en"] as const).map((l) => (
        <button key={l} type="button" className={lang === l ? "is-active" : undefined} aria-pressed={lang === l} onClick={() => setLang(l)}
          lang={l} title={l === "th" ? "ภาษาไทย" : "English"} aria-label={l === "th" ? "ภาษาไทย" : "English"}>{l.toUpperCase()}</button>
      ))}
    </div>
  );
}
