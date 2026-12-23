// อ่านไฟล์ตารางไลฟ์จากแหล่งอื่น (.xlsx / .csv) แล้วแยกเป็น วันที่ · เวลา · Platform · ร้าน · MC
// รองรับ 3 กลุ่ม: (1) ชีตของทีม (lib/sheet-matrix)  (2) แบบรายการ 1 แถว = 1 ไลฟ์
// (3) แบบตาราง — วันที่/เวลา/ร้าน เป็นหัวคอลัมน์ก็ได้ เป็นหัวแถวก็ได้ · ปฏิทิน · ตารางกะ (แถว = MC, ช่อง = เวลา)
// อ่านอย่างเดียว ไม่เดาแทนผู้ใช้: อะไรที่ไฟล์ไม่บอก (Platform / ร้าน) คืนเป็น null · อะไรที่อ่านไม่ได้ใส่ใน issues
import type { PlatformCode } from "./types.ts";
import { mergeSlots, parseMatrixTab } from "./sheet-matrix.ts";
import { addDays, dayIndex, daysInMonth } from "./time.ts";

export interface SourceSheet { name: string; rows: string[][]; merges?: [number, number, number, number][] } // [แถวแรก, คอลัมน์แรก, แถวสุดท้าย, คอลัมน์สุดท้าย]
export interface ReadEntry { row: number; platform: PlatformCode | null; shop: string | null; date: string; startTime: string; endTime: string; host: string }
export interface ReadIssue { row: number; message: string }
export type SheetKind = "TEAM" | "LIST" | "GRID" | "NONE";
export interface SheetResult {
  name: string; kind: SheetKind; entries: ReadEntry[]; issues: ReadIssue[];
  cover: { from: string; to: string } | null; // ช่วงวันที่ที่ไฟล์พูดถึง (ใช้ตอนแทนที่ของเดิม)
  cancelled: number;     // แถวที่ไฟล์ระบุว่ายกเลิก — ไม่นำเข้า
  assumedMonth: boolean; // ไฟล์มีแค่เลขวันที่ ไม่บอกเดือน → ใช้เดือนที่ผู้ใช้เลือก
  assumedEnd: boolean;   // ไฟล์มีแต่เวลาเริ่ม → ถือว่าจบเมื่อเริ่มช่วงถัดไป
}
export interface ReadCtx { month: string; fileName: string; shops: readonly { platform: PlatformCode; name: string }[]; hosts: readonly string[] }

type Pf = PlatformCode | "OTHER" | null;
interface Range { s: number; e: number } // นาทีจากเที่ยงคืน · e <= s = ข้ามเที่ยงคืน

/* ---------- ข้อความพื้นฐาน ---------- */
const pad = (n: number) => String(n).padStart(2, "0");
const thaiDigits = (s: string) => s.replace(/[๐-๙]/g, (d) => String(d.charCodeAt(0) - 0x0e50));
const clean = (v: string | undefined) => thaiDigits(v ?? "").replace(/[\u00a0\u200b\ufeff]/g, " ").replace(/[ \t]+/g, " ").trim();
const flat = (v: string | undefined) => clean(v).replace(/\s+/g, " ");
/** เทียบชื่อโดยไม่สนตัวพิมพ์ เว้นวรรค และเครื่องหมาย */
export const normName = (s: string) => thaiDigits(s).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");

const MONTHS: string[][] = [
  ["มกราคม", "ม.ค.", "ม.ค", "january", "jan"], ["กุมภาพันธ์", "ก.พ.", "ก.พ", "february", "feb"], ["มีนาคม", "มี.ค.", "มี.ค", "march", "mar"],
  ["เมษายน", "เม.ย.", "เม.ย", "april", "apr"], ["พฤษภาคม", "พ.ค.", "พ.ค", "may"], ["มิถุนายน", "มิ.ย.", "มิ.ย", "june", "jun"],
  ["กรกฎาคม", "ก.ค.", "ก.ค", "july", "jul"], ["สิงหาคม", "ส.ค.", "ส.ค", "august", "aug"], ["กันยายน", "ก.ย.", "ก.ย", "september", "sept", "sep"],
  ["ตุลาคม", "ต.ค.", "ต.ค", "october", "oct"], ["พฤศจิกายน", "พ.ย.", "พ.ย", "november", "nov"], ["ธันวาคม", "ธ.ค.", "ธ.ค", "december", "dec"],
];
const MONTH_OF = new Map(MONTHS.flatMap((l, i) => l.map((n) => [n, i + 1] as const)));
const MONTH_RE = [...MONTH_OF.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/\./g, "\\.")).join("|");
const WEEKDAYS: string[][] = [
  ["อาทิตย์", "อา", "sunday", "sun"], ["จันทร์", "จ", "monday", "mon"], ["อังคาร", "อ", "tuesday", "tue", "tues"], ["พุธ", "พ", "wednesday", "wed"],
  ["พฤหัสบดี", "พฤหัส", "พฤ", "thursday", "thu", "thur", "thurs"], ["ศุกร์", "ศ", "friday", "fri"], ["เสาร์", "ส", "saturday", "sat"],
];
const WD_OF = new Map(WEEKDAYS.flatMap((l, i) => l.map((n) => [n, i] as const)));
const WD_RE = [...WD_OF.keys()].sort((a, b) => b.length - a.length).join("|");
/** ทั้งช่องเป็นชื่อวัน → 0 = อาทิตย์ */
function weekday(v: string): number | null {
  const t = flat(v).toLowerCase().replace(/^วัน/, "").replace(/\.$/, "").trim();
  return WD_OF.get(t) ?? null;
}
const wdOfDate = (date: string) => (dayIndex(date) + 4) % 7;
const WD_LEAD = new RegExp(`^(?:วัน)?(?:${WD_RE})(?:\\.(?![คย])|,|\\s|(?=\\d|ที่))\\s*(?:ที่\\s*)?`, "i");
const WD_TAIL = new RegExp(`(?:\\s*\\(\\s*|\\s+)(?:วัน)?(?:${WD_RE})\\.?\\s*\\)?$`, "i");
const stripWeekday = (v: string) => flat(v).replace(WD_LEAD, "").replace(WD_TAIL, "").replace(/^วันที่\s*/, "").replace(/^\((.*)\)$/, "$1").trim();

const fixYear = (y: number) => (y >= 2400 ? y - 543 : y >= 100 ? y : y >= 60 ? 2500 + y - 543 : 2000 + y); // 70 = พ.ศ. 2570 · 27 = ค.ศ. 2027
const iso = (y: number, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && y >= 2000 && y < 2100 && d <= daysInMonth(`${y}-${pad(m)}`) ? `${y}-${pad(m)}-${pad(d)}` : null);
const addMonth = (month: string, n: number) => { const x = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n; return `${Math.floor(x / 12)}-${pad((x % 12) + 1)}`; };
/** ไม่มีปี → ปีที่ทำให้ใกล้เดือนอ้างอิงที่สุด */
function nearYear(m: number, ref: string) {
  const y = Number(ref.slice(0, 4)), rm = Number(ref.slice(5, 7));
  return m - rm > 6 ? y - 1 : rm - m > 6 ? y + 1 : y;
}

/** วันที่แบบมีเดือน: 2027-01-05 · 5/1/2570 · 5/1 · 5 ม.ค. 70 · Jan 5 · เลขวันที่ของ Excel */
export function parseFlexDate(v: string, ref: string, mdy = false): string | null {
  const t = stripWeekday(v).toLowerCase();
  if (!t) return null;
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[t ].*)?$/);
  if (m) return iso(fixYear(+m[1]), +m[2], +m[3]);
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?: .*)?$/);
  if (m) { const [d, mo] = mdy ? [+m[2], +m[1]] : [+m[1], +m[2]]; return iso(fixYear(+m[3]), mo, d); }
  m = t.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (m) { const [d, mo] = mdy ? [+m[2], +m[1]] : [+m[1], +m[2]]; return mo > 12 ? null : iso(nearYear(mo, ref), mo, d); }
  m = t.match(new RegExp(`^(\\d{1,2})[\\s\\-/]*(${MONTH_RE})[\\s\\-/,]*(\\d{4}|\\d{2})?$`));
  if (m) { const mo = MONTH_OF.get(m[2])!; return iso(m[3] ? fixYear(+m[3]) : nearYear(mo, ref), mo, +m[1]); }
  m = t.match(new RegExp(`^(${MONTH_RE})[\\s\\-/]*(\\d{1,2})(?:[\\s,]+(\\d{4}))?$`));
  if (m) { const mo = MONTH_OF.get(m[1])!; return iso(m[3] ? fixYear(+m[3]) : nearYear(mo, ref), mo, +m[2]); }
  if (/^\d{5}(\.\d+)?$/.test(t) && +t >= 40179 && +t < 73051) return addDays("1899-12-30", Math.floor(+t)); // 2010–2099
  return null;
}
/** เลขวันที่ล้วน (มีชื่อวันกำกับได้) เช่น "5", "จ. 5" */
const dayToken = (v: string): number | null => { const t = stripWeekday(v); return /^\d{1,2}$/.test(t) && +t >= 1 && +t <= 31 ? +t : null; };

/** เดือน + ปี ในชื่อแท็บ / หัวเรื่อง / ชื่อไฟล์ */
export function monthInText(v: string, ref: string): string | null {
  const t = flat(v).toLowerCase();
  let m = t.match(/(?<![\d/.\-])(\d{1,2})\s*[/\-.]\s*(\d{4})(?!\d)/);
  if (m && +m[1] >= 1 && +m[1] <= 12) return `${fixYear(+m[2])}-${pad(+m[1])}`;
  m = t.match(/(?<!\d)(\d{4})[-/._](\d{1,2})(?![\d]|[-/._]\d)/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${fixYear(+m[1])}-${pad(+m[2])}`;
  m = t.match(new RegExp(`(?<![a-z\\u0e00-\\u0e7f])(${MONTH_RE})(?![a-z\\u0e00-\\u0e7f])[\\s\\-_/,']*(\\d{4}|\\d{2})?(?!\\d)`));
  if (m) { const mo = MONTH_OF.get(m[1])!; return `${m[2] ? fixYear(+m[2]) : nearYear(mo, ref)}-${pad(mo)}`; }
  return null;
}

/* ---------- เวลา ---------- */
const T = "(\\d{1,2})(?:[:.](\\d{2})(?::\\d{2})?)?\\s*(am|pm|น\\.?|นาฬิกา|โมง)?";
const RANGE = new RegExp(`(?<![\\d:./])${T}\\s*(?:-|–|—|~|to|ถึง|จนถึง)\\s*${T}(?![\\d:/])`, "i");
const mins = (h: string, m: string | undefined, ap: string | undefined): number | null => {
  let x = +h;
  const a = (ap ?? "").toLowerCase();
  if (a === "pm" && x < 12) x += 12; else if (a === "am" && x === 12) x = 0;
  const n = x * 60 + +(m ?? 0);
  return x > 24 || +(m ?? 0) > 59 || n > 1440 ? null : n;
};
/** หาช่วงเวลาในข้อความ · loose = ยอม "8-10" ที่ไม่มีนาที (ใช้เมื่อรู้แล้วว่าเป็นช่องเวลา) */
function findRange(v: string, loose = false): { range: Range; rest: string } | null {
  const t = clean(v), m = t.match(RANGE);
  if (!m) return null;
  const marked = (m[2] != null || !!m[3]) || (m[5] != null || !!m[6]);
  if (!marked && !loose) return null;
  const s = mins(m[1], m[2], m[3] ?? (/^(am|pm)$/i.test(m[6] ?? "") && +m[1] <= +m[4] ? m[6] : undefined)), e = mins(m[4], m[5], m[6]);
  if (s == null || e == null || s === e || s === 1440) return null;
  return { range: { s, e: e === 1440 ? 0 : e }, rest: `${t.slice(0, m.index)} ${t.slice(m.index! + m[0].length)}`.trim() };
}
const wholeRange = (v: string, loose = false) => { const r = findRange(v, loose); return r && !r.rest.replace(/[^\p{L}\p{N}]/gu, "") ? r.range : null; };
/** เวลาเดี่ยว: 08:00 · 8.00 น. · 8am · เศษส่วนวันของ Excel · วันที่+เวลา */
function parseClock(v: string, fraction = true): number | null {
  const t = flat(v).toLowerCase();
  let m = t.match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(am|pm|น\.?)?$/) ?? null;
  if (m && !(m[0].includes(".") && !m[0].includes(":") && +m[1] === 0 && !m[3])) return mins(m[1], m[2], m[3]);
  m = t.match(/^(\d{1,2})()\s*(am|pm|น\.?|โมง)$/);
  if (m) return mins(m[1], undefined, m[3]);
  m = t.match(/^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}[t ]+(\d{1,2}):(\d{2})/);
  if (m) return mins(m[1], m[2], undefined);
  if (fraction && /^\d*\.?\d+(e-\d+)?$/.test(t)) {
    const n = Number(t);
    if (n >= 0 && n <= 1 && (t.includes(".") || n === 1)) return Math.round(n * 1440);
    if (n >= 40179 && n < 73051 && t.includes(".")) return Math.round((n % 1) * 1440);
  }
  return null;
}

/* ---------- Platform / ร้าน ---------- */
const PF_WORDS: [Pf, RegExp][] = [
  ["SHOPEE", /shopee|ช้อปปี้|ช็อปปี้|ชอปปี้/i], ["TIKTOK", /tik\s*-?\s*tok(?:\s*shop)?|ติ๊?กต[็๊]?อ[กค]/i],
  ["OTHER", /lazada|ลาซาด้า|facebook|เฟซบุ๊ก|เฟสบุ๊ค|instagram|youtube|line\s*shopping/i],
];
const platformOf = (v: string): Pf => PF_WORDS.find(([, re]) => re.test(v))?.[0] ?? null;
const dropPlatform = (v: string) => PF_WORDS.reduce((t, [, re]) => t.replace(re, " "), v);
const tidy = (v: string) => {
  const t = v.replace(/\(\s*\)|\[\s*\]/g, " ").replace(/^[\s\-–—:|/,)\]·•+&]+|[\s\-–—:|/,([·•+&]+$/g, "").replace(/\s+/g, " ").trim();
  return (t.startsWith("(") && t.endsWith(")") ? t.slice(1, -1) : t.endsWith(")") && !t.includes("(") ? t.slice(0, -1) : t.startsWith("(") && !t.includes(")") ? t.slice(1) : t).trim();
};

const NOT_SHOP = /เวลา|วันที่|^วัน$|date|time|^day|ลำดับ|^no\.?$|^mc$|ชื่อ\s*mc|^name$|^host|พนักงาน|campaign|แคมเปญ|day\s*off|วันหยุด|หมายเหตุ|note|รวม|total|ตาราง|schedule|เดือน|month|ชั่วโมง|สัปดาห์|week|ประจำ/i;
const NO_HOST = /^(?:[-–—_.*xX/]+|off|day\s*off|หยุด|วันหยุด|ว่าง|พัก|เบรก|break|n\/?a|none|null|ไม่มี.*|ไม่ไลฟ์|no\s*live|free|open|tbc|tba|ยกเลิก|cancel(?:led)?)$/i;

/* ---------- หัวคอลัมน์แบบรายการ ---------- */
const HEAD: Record<string, string[]> = {
  date: ["date", "livedate", "วันที่", "วันที่ไลฟ์", "วันไลฟ์", "วันเดือนปี", "วดป"],
  start: ["start", "starttime", "from", "timein", "begin", "เวลาเริ่ม", "เริ่ม", "เริ่มไลฟ์", "เวลาเริ่มไลฟ์", "เวลาเข้า"],
  end: ["end", "endtime", "to", "finish", "timeout", "เวลาจบ", "จบ", "จบไลฟ์", "เวลาสิ้นสุด", "สิ้นสุด", "ถึง", "เวลาจบไลฟ์", "เวลาออก"],
  time: ["time", "timeslot", "slot", "livetime", "period", "เวลา", "ช่วงเวลา", "เวลาไลฟ์", "รอบ", "รอบเวลา", "รอบไลฟ์", "กะ", "shift"],
  hours: ["hours", "hour", "duration", "ชั่วโมง", "จำนวนชั่วโมง", "ชม", "ระยะเวลา"],
  platform: ["platform", "channel", "แพลตฟอร์ม", "แพลทฟอร์ม", "ช่องทาง"],
  shop: ["shop", "shopname", "store", "storename", "brand", "account", "ร้าน", "ชื่อร้าน", "ร้านค้า", "แบรนด์", "บัญชี", "ช่อง"],
  host: ["mcตามตาราง", "mc", "mcname", "ชื่อmc", "host", "hostname", "streamer", "ผู้ไลฟ์", "คนไลฟ์", "โฮสต์", "พิธีกร", "ผู้ดำเนินรายการ", "ชื่อพนักงาน", "พนักงาน", "ชื่อเล่น", "ชื่อ", "name", "staff"],
  status: ["status", "สถานะ"],
};
const HEAD_WORDS = new Set(Object.values(HEAD).flat());
type Cols = Partial<Record<keyof typeof HEAD, number>>;
function headerCols(row: readonly string[]): Cols | null {
  const names = row.map((v) => normName(v ?? ""));
  const cols: Cols = {};
  for (const [k, list] of Object.entries(HEAD)) for (const n of list) { const i = names.indexOf(n); if (i >= 0) { cols[k] = i; break; } }
  return cols.date != null && cols.host != null && (cols.time != null || cols.start != null) ? cols : null;
}

/* ---------- เตรียมแท็บ ---------- */
/** ช่องที่ผสาน (merge) → เติมค่าให้ครบทุกช่อง เช่น ชื่อ MC ที่ผสาน 2 ชั่วโมง */
function filled(sheet: SourceSheet): string[][] {
  const rows = sheet.rows.map((r) => [...r]);
  for (const [r0, c0, r1, c1] of sheet.merges ?? []) {
    const v = rows[r0]?.[c0];
    if (!v || (r1 - r0 + 1) * (c1 - c0 + 1) > 5000) continue;
    for (let r = r0; r <= r1; r++) {
      const row = (rows[r] ??= []);
      for (let c = c0; c <= c1; c++) { while (row.length < c) row.push(""); row[c] = v; }
    }
  }
  for (let i = 0; i < rows.length; i++) rows[i] = Array.from(rows[i] ?? [], (v) => v ?? "");
  // Excel เก็บเวลาเป็นเศษส่วนของวัน และเที่ยงคืนเป็น 0 → แถว/คอลัมน์ที่เป็นเวลาแบบนั้น เปลี่ยน 0 เป็น 00:00
  const frac = (v: string | undefined) => /^0?\.\d+(e-\d+)?$/i.test(v ?? "") && Math.abs(Number(v) * 96 - Math.round(Number(v) * 96)) < 1e-6; // ลงตัวทุก 15 นาที
  const width = Math.max(0, ...rows.map((r) => r.length));
  for (let c = 0; c < width; c++) if (rows.filter((r) => frac(r[c])).length >= 2) for (const r of rows) if (r[c] === "0") r[c] = "00:00";
  for (const r of rows) if (r.filter(frac).length >= 3) r.forEach((v, c) => { if (v === "0") r[c] = "00:00"; });
  return rows;
}

interface Label { pf: Pf; shop: string | null }
interface Raw { row: number; platform: Pf; shop: string | null; date: string; range: Range; host: string }

class Sheet {
  readonly rows: string[][];
  readonly issues: ReadIssue[] = [];
  readonly raw: Raw[] = [];
  cancelled = 0;
  usedDay = false;
  guessedEnd = false;
  readonly known: string | null; // เดือนที่ไฟล์บอก
  readonly month: string;
  readonly mdy: boolean;
  readonly tabPf: Pf;
  readonly tabShop: string | null;
  readonly shopNorm: Map<string, string>;
  readonly hostNorm: Set<string>;
  readonly seen = new Set<string>();
  private readonly name: string;
  private readonly ctx: ReadCtx;

  constructor(name: string, rows: string[][], ctx: ReadCtx) {
    this.name = name; this.rows = rows; this.ctx = ctx;
    this.shopNorm = new Map(ctx.shops.map((s) => [normName(s.name), s.name]));
    this.hostNorm = new Set(ctx.hosts.map(normName));
    const head = rows.slice(0, 6).flatMap((r) => r.filter((v) => v && !parseFlexDate(v, ctx.month) && !findRange(v)));
    const pick = (l: string[]) => { for (const v of l) { const m = monthInText(v, ctx.month); if (m) return m; } return null; };
    this.known = monthInText(name, ctx.month) ?? pick(head) ?? monthInText(ctx.fileName, ctx.month);
    this.month = this.known ?? ctx.month;
    let dmy = 0, mdy = 0;
    for (const r of rows) for (const v of r) { const m = flat(v).match(/^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}(?: |$)/); if (m) { if (+m[1] > 12) dmy++; if (+m[2] > 12) mdy++; } }
    this.mdy = mdy > 0 && dmy === 0;
    const t = this.shopIn(name) ?? this.shopIn(ctx.fileName);
    this.tabShop = t;
    this.tabPf = platformOf(name) ?? platformOf(ctx.fileName);
  }

  issue(row: number, message: string) { const k = `${row}|${message}`; if (!this.seen.has(k)) { this.seen.add(k); this.issues.push({ row, message }); } }
  date(v: string) { return parseFlexDate(v, this.month, this.mdy); }
  /** ชื่อร้านที่รู้จักซึ่งอยู่ในข้อความ (ยาวสุดก่อน) */
  shopIn(v: string): string | null {
    const n = normName(dropPlatform(v));
    if (!n) return null;
    let best: string | null = null;
    for (const [k, name] of this.shopNorm) if (k.length >= 3 && n.includes(k) && (!best || k.length > normName(best).length)) best = name;
    return best;
  }
  /** ป้ายร้าน/Platform: "Shopee EloopTH", "ร้าน MoovTH (TikTok)" */
  label(v: string): { pf: Pf; shop: string | null; known: boolean } {
    const pf = platformOf(v), known = this.shopIn(v);
    if (known) return { pf, shop: known, known: true };
    const rest = tidy(dropPlatform(flat(v)).replace(/^\s*(?:ร้านค้า|ร้าน|shop|store)\s*[:：]?\s*/i, ""));
    return { pf, shop: rest && /\p{L}/u.test(rest) && !NOT_SHOP.test(rest) && !HEAD_WORDS.has(normName(rest)) && rest.length <= 40 && !monthInText(rest, this.month) && weekday(rest) == null ? rest : null, known: false };
  }

  add(row: number, platform: Pf, shop: string | null, date: string | null, range: Range | null, host: string) {
    let h = tidy(flat(host)).replace(/^(?:mc|พิธีกร|host)\s*[:.\-]?\s+/i, "");
    if (!h || NO_HOST.test(h) || !/\p{L}/u.test(h)) return;
    let pf = platform, sh = shop;
    const inPf = platformOf(h), inShop = this.hostNorm.has(normName(h)) ? null : this.shopIn(h);
    if (inPf) { pf = inPf; h = tidy(dropPlatform(h)); }
    if (inShop && normName(h) !== normName(inShop)) {
      const cut = h.replace(new RegExp(inShop.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), " ");
      if (cut !== h) { sh = inShop; h = tidy(cut); }
    }
    if (!h || !/\p{L}/u.test(h)) return;
    if (h.length > 40) { this.issue(row, `ข้อความยาว ไม่ใช่ชื่อ MC: "${h.slice(0, 30)}…"`); return; }
    if (!date) { this.issue(row, `ไม่พบวันที่ของ "${h}"`); return; }
    if (!range) { this.issue(row, `ไม่พบเวลาของ "${h}"`); return; }
    this.raw.push({ row, platform: pf, shop: sh, date, range, host: h });
  }

  /* ----- แบบรายการ ----- */
  list(): boolean {
    let cols: Cols | null = null, start = 0;
    for (let r = 0; r < Math.min(this.rows.length, 25) && !cols; r++) { cols = headerCols(this.rows[r]); start = r + 1; }
    if (!cols) return false;
    this.listRows(cols, start, null);
    return this.raw.length > 0 || this.cancelled > 0;
  }
  listRows(first: Cols, start: number, fixedShop: string | null) {
    let cols = first;
    let date: string | null = null, pf: Pf = null, shop: string | null = null;
    for (let r = start; r < this.rows.length; r++) {
      const row = this.rows[r], no = r + 1;
      const again = headerCols(row);
      if (again) { cols = again; date = null; pf = null; shop = null; continue; }
      const get = (k: string) => (cols[k] == null ? "" : clean(row[cols[k]!]));
      const dv = get("date");
      if (dv) {
        const day = dayToken(dv);
        date = this.date(dv) ?? (day ? this.day(day) : null);
        if (!date) { if (get("host")) this.issue(no, `อ่านวันที่ไม่ได้: "${flat(dv).slice(0, 30)}"`); continue; }
      }
      if (get("platform")) pf = platformOf(get("platform"));
      if (get("shop")) { const l = this.label(get("shop")); shop = l.shop; if (l.pf) pf = l.pf; }
      const host = get("host");
      if (!host) continue;
      if (/ยกเลิก|cancel/i.test(get("status"))) { this.cancelled++; continue; }
      let range = get("time") ? findRange(get("time"), true)?.range ?? null : null;
      if (!range) {
        const a = get("start"), s = findRange(a)?.range;
        if (s) range = s;
        else {
          const zero = (v: string) => (v === "0" ? "00:00" : v);
          const from = parseClock(zero(a || get("time"))), hrs = Number(get("hours").replace(/[^\d.]/g, ""));
          let to = get("end") ? parseClock(zero(get("end"))) : null;
          if (to == null && from != null && hrs > 0 && hrs <= 12) to = (from + hrs * 60) % 1440;
          if (from != null && from < 1440 && to != null && from !== to) range = { s: from, e: to === 1440 ? 0 : to };
          else if (from != null && to == null) { this.issue(no, `ไม่มีเวลาจบของ "${flat(host).slice(0, 30)}"`); continue; }
        }
      }
      if (!date) { this.issue(no, `ไม่พบวันที่ของ "${flat(host).slice(0, 30)}"`); continue; }
      this.add(no, pf ?? this.tabPf, shop ?? fixedShop ?? this.tabShop, date, range, host);
    }
  }
  /** ไม่มีหัวตาราง / หัวใช้คำอื่น → ดูจากเนื้อหาในคอลัมน์ */
  infer(): boolean {
    const width = Math.max(0, ...this.rows.map((r) => r.length));
    const score = Array.from({ length: Math.min(width, 40) }, (_, c) => {
      const vals = this.rows.map((r) => clean(r[c])).filter(Boolean);
      const share = (f: (v: string) => unknown) => (vals.length >= 2 ? vals.filter((v) => f(v)).length / vals.length : 0);
      return {
        c, date: share((v) => this.date(v)), range: share((v) => wholeRange(v)), clock: share((v) => parseClock(v) != null),
        pf: share((v) => platformOf(v) && !tidy(dropPlatform(v))), shop: share((v) => this.shopNorm.has(normName(tidy(dropPlatform(v))))), host: share((v) => this.hostNorm.has(normName(v))),
      };
    });
    const best = (k: "date" | "range" | "pf" | "shop") => score.filter((x) => x[k] >= 0.6).sort((a, b) => b[k] - a[k])[0]?.c;
    const hosts = score.filter((x) => x.host >= 0.5);
    const date = best("date"), time = best("range"), clocks = score.filter((x) => x.clock >= 0.6 && x.date < 0.6);
    if (date == null || hosts.length !== 1 || (time == null && clocks.length < 2)) return false;
    const cols: Cols = { date, host: hosts[0].c };
    if (time != null) cols.time = time; else { cols.start = clocks[0].c; cols.end = clocks[1].c; }
    const pf = best("pf"), shop = best("shop");
    if (pf != null) cols.platform = pf;
    if (shop != null) cols.shop = shop;
    const first = this.rows.findIndex((r) => this.date(r[date] ?? ""));
    const above = first > 0 ? this.shopIn(this.rows[first - 1][hosts[0].c] ?? "") : null; // หัวคอลัมน์ชื่อ MC เป็นชื่อร้าน
    this.listRows(cols, first, above);
    return this.raw.length > 0;
  }

  /** เลขวันที่ล้วน → เดือนของไฟล์ */
  day(d: number, month = this.month): string | null { this.usedDay = true; const [y, m] = month.split("-").map(Number); return iso(y, m, d); }

  /* ----- แบบตาราง ----- */
  grid(): boolean {
    const rows = this.rows;
    let dateCols: Map<number, string> | null = null, timeCols: Map<number, Range> | null = null, shopCols: Map<number, Label> | null = null;
    let block: Label = { pf: null, shop: null };
    let rowDate: string | null = null, rowShop: Label | null = null;
    let wd = new Map<number, number>(), sinceData = false, titled = false, firstRun = true;
    const reset = () => { dateCols = null; timeCols = null; shopCols = null; };
    const newBlock = () => { block = { pf: null, shop: null }; rowDate = null; rowShop = null; };
    const onHeader = () => { if (sinceData) { reset(); if (!titled) newBlock(); rowDate = null; rowShop = null; sinceData = false; } titled = false; };
    const setTitle = (v: string, allowUnknown: boolean) => {
      const l = this.label(v);
      if (!l.pf && !l.known && !(allowUnknown && l.shop)) return false;
      if (sinceData || l.known) { if (sinceData) newBlock(); }
      if (l.pf) block.pf = l.pf;
      if (l.known || (allowUnknown && l.shop)) block.shop = l.shop;
      rowShop = null; titled = true;
      return true;
    };
    const dayColOf = this.rowDayColumn();
    const singleStart = (row: string[]) => { for (const v of row.slice(0, 4)) { if (!v || this.date(v)) continue; if (wholeRange(v)) return null; const c = parseClock(v); if (c != null && c < 1440) return c; } return null; };

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r], no = r + 1;
      const cells = row.map((v, c) => ({ c, v: clean(v) })).filter((x) => x.v);
      if (!cells.length) continue;
      const distinct = new Set(cells.map((x) => x.v));

      // แถวชื่อวัน
      const wds = cells.map((x) => [x.c, weekday(x.v)] as const).filter((x): x is readonly [number, number] => x[1] != null);
      if (wds.length >= 3 && new Set(wds.map((x) => x[1])).size >= 3) {
        if (!cells.some((x) => this.date(x.v)) ) {
          if (sinceData) onHeader();
          wd = new Map(wds);
          const left = cells.find((x) => x.c < wds[0][0]);
          if (left) setTitle(left.v, true);
          if (dateCols) this.checkWeekdays(dateCols, wd, no);
          continue;
        }
      }
      // แถววันที่
      const hd = this.headerDates(cells, wd, firstRun, no);
      if (hd) {
        const firstCol = Math.min(...hd.keys());
        const keepShops: Map<number, Label> | null = !sinceData && shopCols ? shopCols : null;
        onHeader(); firstRun = false;
        dateCols = hd; timeCols = null; shopCols = keepShops;
        const left = cells.find((x) => x.c < firstCol && !findRange(x.v));
        if (left && !block.shop) setTitle(left.v, true);
        titled = false;
        if (wd.size) this.checkWeekdays(hd, wd, no);
        continue;
      }
      // แถวเวลา (วันที่อยู่ในแถว)
      if (!dateCols) {
        const ranges = cells.map((x) => [x.c, wholeRange(x.v)] as const).filter((x): x is readonly [number, Range] => !!x[1]);
        const clocks = cells.map((x) => [x.c, parseClock(x.v)] as const).filter((x): x is readonly [number, number] => x[1] != null && x[1] < 1440);
        if (ranges.length >= 2 || (clocks.length >= 3 && clocks.every((x, i) => !i || x[1] > clocks[i - 1][1]))) {
          const hasDate = cells.some((x) => this.date(x.v));
          if (!hasDate) {
            const keepShops: Map<number, Label> | null = !sinceData && shopCols ? shopCols : null;
            onHeader();
            timeCols = ranges.length >= 2 ? new Map(ranges) : new Map(clocks.map(([c, s], i) => [c, { s, e: (clocks[i + 1]?.[1] ?? s + (i ? s - clocks[i - 1][1] : 60)) % 1440 }]));
            if (ranges.length < 2) this.guessedEnd = true;
            shopCols = keepShops; titled = false;
            const left = cells.find((x) => x.c < ranges[0]?.[0]);
            if (left && !block.shop) setTitle(left.v, false);
            continue;
          }
        }
      }
      const hasTime = cells.some((x) => findRange(x.v)) || singleStart(row) != null;
      const hasDate = cells.some((x) => this.date(x.v)) || (dayColOf != null && dayToken(row[dayColOf] ?? "") != null);
      // แถวชื่อร้าน / Platform เป็นหัวคอลัมน์
      if (!hasTime && !hasDate) {
        const labs = cells.map((x) => ({ c: x.c, ...this.label(x.v) })).filter((x) => x.known || x.pf);
        if (labs.length >= 2) {
          const same = new Set(labs.map((x) => `${x.pf}|${x.shop}`)).size === 1;
          if (same) { setTitle(cells.find((x) => x.c === labs[0].c)!.v, false); continue; }
          if (sinceData) { onHeader(); }
          const map: Map<number, Label> = shopCols ?? new Map();
          for (const x of cells) {
            const l = this.label(x.v), old = map.get(x.c);
            if (!l.known && !l.pf && (NOT_SHOP.test(x.v) || !l.shop)) continue;
            map.set(x.c, { pf: l.pf ?? old?.pf ?? null, shop: l.shop ?? old?.shop ?? null });
          }
          shopCols = map;
          continue;
        }
        if (distinct.size === 1) {
          const next = rows.slice(r + 1).find((x) => x.some((v) => clean(v)));
          if (setTitle(cells[0].v, !!dateCols && !!next && next.slice(0, 4).some((v) => wholeRange(v, true) || parseClock(v) != null))) continue;
        }
      }
      // หัวตารางร้านที่ยังไม่รู้จัก: วันที่ + เวลาอยู่ในแถว · ชื่อร้านอยู่แถวบน
      if (!dateCols && !timeCols && !shopCols && hasTime && hasDate) {
        const up = rows.slice(Math.max(0, r - 3), r).reverse().find((x) => x.filter((v) => clean(v)).length >= 2);
        const map = new Map<number, Label>();
        for (const [c, v] of (up ?? []).entries()) {
          if (!clean(v) || this.date(row[c] ?? "") || findRange(row[c] ?? "") || parseClock(row[c] ?? "") != null) continue;
          const l = this.label(v);
          if (l.shop || l.pf) map.set(c, { pf: l.pf, shop: l.shop });
        }
        if (map.size) shopCols = map;
      }
      // แถวข้อมูล
      const axis: ReadonlyMap<number, unknown> | null = dateCols ?? timeCols ?? shopCols;
      if (!axis) continue;
      const firstAxis = Math.min(...axis.keys());
      let time: Range | null = null, from: number | null = null, hostLabel: string | null = null;
      const extra: string[] = [];
      for (const { c, v } of cells) {
        if (axis.has(c) || (dateCols && c > firstAxis) || (timeCols && c > firstAxis)) continue;
        const d = dateCols ? null : this.date(v) ?? (dayColOf === c && dayToken(v) ? this.day(dayToken(v)!) : null);
        if (d) { rowDate = d; continue; }
        const rg = findRange(v, true);
        if (rg && !time) { time = rg.range; continue; }
        const ck = parseClock(v);
        if (ck != null && !time) { if (from == null) { if (ck < 1440) from = ck; } else { time = { s: from, e: ck === 1440 ? 0 : ck }; } continue; }
        if (weekday(v) != null || !/\p{L}/u.test(v)) continue;
        if (this.hostNorm.has(normName(v))) { hostLabel = v; continue; }
        const l = this.label(v);
        if (l.known || l.pf) { const prev = rowShop as Label | null; rowShop = { pf: l.pf ?? prev?.pf ?? null, shop: l.shop ?? (l.pf ? null : prev?.shop ?? null) }; continue; }
        extra.push(v);
      }
      const body = cells.filter((x) => axis.has(x.c));
      if (!body.length) continue;
      if (!time && from != null) { time = this.untilNext(r, from, singleStart); this.guessedEnd = true; }
      const parsed = body.map((x) => ({ c: x.c, items: this.cell(x.v) }));
      const roster = !time && !timeCols && parsed.some((p) => p.items.some((i) => i.range && !i.host));
      if (roster) hostLabel ??= extra.shift() ?? null;
      else if (extra.length && !block.shop && (time || timeCols)) { const l = this.label(extra[0]); if (l.shop) rowShop = { pf: (rowShop as Label | null)?.pf ?? null, shop: l.shop }; }
      if (!time && !timeCols && !parsed.some((p) => p.items.some((i) => i.range))) continue; // แถวหมายเหตุ / แคมเปญ
      sinceData = true; titled = false;
      for (const { c, items } of parsed) {
        const col = (shopCols as Map<number, Label> | null)?.get(c);
        const rs = rowShop as Label | null;
        for (const it of items) this.add(no, col?.pf ?? rs?.pf ?? block.pf ?? this.tabPf, col?.shop ?? rs?.shop ?? block.shop ?? this.tabShop,
          (dateCols as Map<number, string> | null)?.get(c) ?? rowDate, it.range ?? (timeCols as Map<number, Range> | null)?.get(c) ?? time, it.host ?? hostLabel ?? "");
      }
      if (dateCols) for (const d of (dateCols as Map<number, string>).values()) this.span(d);
    }
    return this.raw.length > 0;
  }
  spanFrom: string | null = null; spanTo: string | null = null;
  span(d: string) { if (!this.spanFrom || d < this.spanFrom) this.spanFrom = d; if (!this.spanTo || d > this.spanTo) this.spanTo = d; }

  /** ช่องที่มีหลายบรรทัด: "10:00-12:00 Ann" · "10:00-12:00\nAnn" */
  cell(v: string): { range: Range | null; host: string | null }[] {
    const out: { range: Range | null; host: string | null }[] = [];
    let t: Range | null = null, open = false;
    for (const line of v.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) {
      const f = findRange(line), host = tidy(f ? f.rest : line);
      const has = /\p{L}/u.test(host);
      if (f && open) out.push({ range: t, host: null });
      if (f) { t = f.range; open = !has; }
      if (has) { out.push({ range: t, host }); open = false; }
    }
    if (open) out.push({ range: t, host: null });
    return out;
  }
  untilNext(r: number, from: number, start: (row: string[]) => number | null): Range {
    for (let i = r + 1; i < Math.min(this.rows.length, r + 6); i++) { const n = start(this.rows[i]); if (n != null) { if (n > from && n - from <= 240) return { s: from, e: n }; break; } }
    for (let i = r - 1; i >= Math.max(0, r - 6); i--) { const p = start(this.rows[i]); if (p != null) { if (from > p && from - p <= 240) return { s: from, e: (from + from - p) % 1440 }; break; } }
    return { s: from, e: (from + 60) % 1440 };
  }
  /** คอลัมน์เลขวันที่ของแถว (หัวคอลัมน์ต้องเป็น "วันที่") */
  rowDayColumn(): number | null {
    for (let r = 0; r < Math.min(this.rows.length, 25); r++) for (const [c, v] of this.rows[r].entries()) {
      if (!HEAD.date.includes(normName(v)) || this.rows[r].filter((x) => dayToken(x)).length > 4) continue;
      if (this.rows.slice(r + 1).filter((x) => dayToken(x[c] ?? "")).length >= 2) return c;
    }
    return null;
  }
  headerDates(cells: { c: number; v: string }[], wd: Map<number, number>, first: boolean, no: number): Map<number, string> | null {
    const strict = cells.map((x) => [x.c, this.date(x.v)] as const).filter((x): x is readonly [number, string] => !!x[1]);
    const n = new Set(strict.map((x) => x[1])).size;
    if (n >= 3 || (n === 2 && !cells.some((x) => findRange(x.v) || parseClock(x.v) != null))) return new Map(strict);
    if (cells.some((x) => findRange(x.v))) return null;
    // เลขวันที่ล้วน เรียงต่อกัน (ข้ามเดือนได้ เช่น 30 31 1 2)
    const run: [number, number][] = [];
    let wrap = -1;
    for (const x of cells) {
      const d = dayToken(x.v), last = run[run.length - 1]?.[1];
      if (d == null) continue;
      if (last == null || d === last + 1 || d === last) run.push([x.c, d]);
      else if (d === 1 && last >= 28 && wrap < 0) { wrap = run.length; run.push([x.c, d]); }
    }
    const days = new Set(run.map((x) => x[1])).size;
    if (!(days >= 5 || (wd.size >= 5 && days >= 1 && run.length === cells.length && run.every(([c]) => wd.has(c))))) return null;
    let base = this.month;
    if (wrap > 0) {
      const fits = (m: string) => run.slice(0, wrap).every(([c, d]) => { const x = this.day(d, m); return x && (!wd.has(c) || wdOfDate(x) === wd.get(c)); });
      const prev = addMonth(this.month, -1);
      const order = first ? [prev, this.month] : [this.month, prev];
      base = order.find(fits) ?? order[0];
    }
    const out = new Map<number, string>();
    run.forEach(([c, d], i) => { const x = this.day(d, wrap > 0 && i >= wrap ? addMonth(base, 1) : base); if (x) out.set(c, x); else this.issue(no, `วันที่ ${d} ไม่มีในเดือน ${base.slice(5)}/${base.slice(0, 4)}`); });
    return out;
  }
  wdBad = false;
  checkWeekdays(dates: Map<number, string>, wd: Map<number, number>, no: number) {
    const both = [...dates].filter(([c]) => wd.has(c));
    const bad = both.filter(([c, d]) => wdOfDate(d) !== wd.get(c));
    if (bad.length && bad.length * 2 >= both.length && !this.wdBad) { this.wdBad = true; this.issue(no, "ชื่อวันในไฟล์ไม่ตรงกับวันที่ของเดือนนี้ — ตรวจว่าเลือกเดือนถูกหรือไม่"); }
  }

  /** นาที → รอบเต็มชั่วโมง · ข้ามเที่ยงคืน = แยกเป็น 2 วัน */
  finish(kind: SheetKind): SheetResult {
    const entries: ReadEntry[] = [];
    for (const x of this.raw) {
      const label = `${pad(Math.floor(x.range.s / 60))}:${pad(x.range.s % 60)}–${pad(Math.floor(x.range.e / 60))}:${pad(x.range.e % 60)}`;
      if (x.platform === "OTHER") { this.issue(x.row, "Platform ที่ระบบไม่รองรับ (รองรับเฉพาะ Shopee / TikTok)"); continue; }
      if (x.range.s % 60 || x.range.e % 60) { this.issue(x.row, `${x.host} ${label} ไม่เต็มชั่วโมง — ตารางเก็บเป็นชั่วโมงเต็ม`); continue; }
      const end = x.range.e <= x.range.s ? x.range.e + 1440 : x.range.e;
      if (end - x.range.s > 12 * 60) { this.issue(x.row, `${x.host} ${label} ยาวเกิน 12 ชั่วโมง`); continue; }
      const push = (date: string, s: number, e: number) => entries.push({ row: x.row, platform: x.platform as PlatformCode | null, shop: x.shop, date, startTime: `${pad(s / 60)}:00`, endTime: e === 1440 ? "00:00" : `${pad(e / 60)}:00`, host: x.host });
      push(x.date, x.range.s, Math.min(end, 1440));
      if (end > 1440) push(addDays(x.date, 1), 0, end - 1440);
      this.span(x.date);
    }
    return { name: this.name, kind: entries.length ? kind : "NONE", entries, issues: this.issues, cancelled: this.cancelled, assumedMonth: this.usedDay && !this.known, assumedEnd: this.guessedEnd, cover: this.spanFrom && this.spanTo ? { from: this.spanFrom, to: this.spanTo } : null };
  }
}

function readSheet(src: SourceSheet, ctx: ReadCtx): SheetResult {
  const rows = filled(src);
  // 1) ชีตของทีม (ชื่อแท็บบอก Platform + เดือน) ใช้ตัวอ่านเดียวกับที่ซิงก์อยู่
  const m = parseMatrixTab(rows, src.name);
  const team: SheetResult | null = m && m.slots.length ? {
    name: src.name, kind: "TEAM", issues: m.errors, cancelled: 0, assumedMonth: false, assumedEnd: false,
    cover: { from: `${m.tab.month}-01`, to: `${m.tab.month}-${pad(daysInMonth(m.tab.month))}` },
    entries: mergeSlots(m.slots).map((s) => ({ row: 0, platform: m.tab.platform, shop: s.shopName, date: s.date, startTime: s.startTime, endTime: s.endTime, host: s.host })),
  } : null;
  if (team && !team.issues.length && team.entries.every((e) => e.startTime.endsWith(":00") && e.endTime.endsWith(":00"))) return team;
  // 2) แบบรายการ → แบบตาราง → ดูจากเนื้อหา · ใช้แบบแรกที่อ่านได้
  let last: Sheet | null = null;
  for (const [kind, run] of [["LIST", "list"], ["LIST", "infer"], ["GRID", "grid"]] as const) {
    const s = new Sheet(src.name, rows, ctx);
    if (s[run]()) return s.finish(kind);
    if (!last || s.issues.length > last.issues.length) last = s;
  }
  return last!.finish("NONE");
}

/** อ่านทุกแท็บ · ถ้าไฟล์มีแท็บแบบชีตของทีมอยู่แล้ว แท็บอื่น (เช่น "รายการรอบ" ในไฟล์ที่ดาวน์โหลดจากแอป) จะเป็นข้อมูลซ้ำ → หน้าจอไม่เลือกให้ */
export const readSchedule = (sheets: readonly SourceSheet[], ctx: ReadCtx): SheetResult[] => sheets.map((s) => readSheet(s, ctx));
