// อ่าน Google Sheets ทั้งไฟล์ → ข้อมูลตารางไลฟ์ (PublishedData)
// ใช้ร่วมกัน 2 ที่: สคริปต์ Sync บน GitHub Actions (ทุก 30 นาที) และปุ่มรีเฟรชของแอดมินในแอป (ซิงก์ทันที)
// ชีตต้องแชร์แบบ "ทุกคนที่มีลิงก์ดูได้" — Google อนุญาตให้เบราว์เซอร์ดึงข้ามโดเมนได้ (CORS)
import type { PlanSourceConfig } from "./plan-source.ts";
import { parseCSV } from "./import.ts";
import { parseMatrixTab } from "./sheet-matrix.ts";
import { buildPublished, type PublishedData } from "./published.ts";

/** รหัสชีตกลาง (ตรงกับ SHEET_ID ใน .github/workflows/pages.yml) */
export const DEFAULT_SHEET_ID = "1-fw2Yxngnr3nn2pQugswKimx4U2jT4ppCj6faOgWm58";

/** ดึงรหัสชีตจากลิงก์ Google Sheets */
export function sheetIdFromUrl(url: string | undefined | null): string | null {
  return url?.match(/\/spreadsheets\/d\/([\w-]{20,})/)?.[1] ?? null;
}

type Init = RequestInit;

function unescapeJs(s: string) {
  return s.replace(/\\x([0-9a-f]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\u([0-9a-f]{4})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\\//g, "/").replace(/\\"/g, '"');
}

async function get(url: string, init: Init) {
  let r: Response;
  try { r = await fetch(url, { redirect: "follow", cache: "no-store", ...init }); }
  catch { throw new Error("เชื่อมต่อ Google Sheets ไม่ได้ — ตรวจอินเทอร์เน็ต หรือว่าชีตแชร์แบบ “ทุกคนที่มีลิงก์ดูได้”"); }
  if (!r.ok) throw new Error(`Google Sheets ตอบกลับ HTTP ${r.status}`);
  return r;
}

async function listTabs(base: string, init: Init) {
  const html = await (await get(`${base}/htmlview`, init)).text();
  const title = unescapeJs(html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "Google Sheets").replace(/\s+-\s+Google\s+\S+\s*$/, "");
  const tabs = [...html.matchAll(/items\.push\(\{name: "((?:[^"\\]|\\.)*)", pageUrl: "[^"]*", gid: "(\d+)"/g)].map((m) => ({ name: unescapeJs(m[1]), gid: m[2] }));
  if (!tabs.length) throw new Error("อ่านรายชื่อแท็บไม่ได้ — ตรวจว่าชีตแชร์แบบ “ทุกคนที่มีลิงก์ดูได้”");
  return { title, tabs };
}

/** อ่านทุกแท็บ → สร้างข้อมูลชุดใหม่ · แท็บที่ไม่ผ่านการตรวจ = คงข้อมูลเดิมจาก previous · เดือนตั้งแต่ appFrom = ทำในแอป ไม่อ่านจากชีต */
export async function readSheet(sheetId: string, previous: PublishedData | null, opts: { now?: string; init?: Init; plan?: PlanSourceConfig | null } = {}): Promise<PublishedData> {
  if (!/^[\w-]{20,}$/.test(sheetId)) throw new Error("รหัสชีตไม่ถูกต้อง");
  const init = opts.init ?? {};
  const base = `https://docs.google.com/spreadsheets/d/${sheetId}`;
  const { title, tabs } = await listTabs(base, init);
  const parsed = await Promise.all(tabs.map(async (t) => {
    const csv = await (await get(`${base}/export?format=csv&gid=${t.gid}`, init)).text();
    if (/^\s*<(!doctype|html)/i.test(csv)) throw new Error(`แท็บ "${t.name}" ได้หน้า HTML แทน CSV — ชีตอาจไม่ได้แชร์`);
    return { name: t.name, result: parseMatrixTab(parseCSV(csv), t.name) };
  }));
  return buildPublished(parsed, { title, url: `${base}/edit`, now: opts.now ?? new Date().toISOString(), previous, plan: opts.plan });
}
