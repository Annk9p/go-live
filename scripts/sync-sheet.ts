// Sync Google Sheets → Supabase (รันบน GitHub Actions ทุก 30 นาที และตอน push)
// 1) อ่านรายชื่อแท็บทั้งหมดจากหน้า htmlview (ชีตต้องแชร์แบบ "ทุกคนที่มีลิงก์ดูได้")
// 2) ดึง CSV ทีละแท็บ → อ่านตาราง (lib/sheet-matrix) → ตรวจสอบ
// 3) แท็บที่ไม่ผ่าน = ไม่แทนที่ คงข้อมูลเดิมของเดือน + Platform นั้น (ข้อมูลเดิมดึงจาก Supabase)
// 4) ส่งเข้า Supabase ด้วย SYNC_KEY (ฟังก์ชัน gl_publish_schedule) — คนที่ล็อกอินแล้วเท่านั้นที่อ่านได้ · ไม่สร้างไฟล์สาธารณะ
// รันในเครื่อง: SHEET_ID=… SYNC_KEY=… node scripts/sync-sheet.ts   (ไม่ใส่ SYNC_KEY = เขียนไฟล์ OUT สำหรับทดสอบในเครื่องเท่านั้น)
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { parseCSV } from "../lib/import.ts";
import { parseMatrixTab } from "../lib/sheet-matrix.ts";
import { buildPublished, type PublishedData } from "../lib/published.ts";

const SHEET_ID = process.env.SHEET_ID ?? "";
const SYNC_KEY = process.env.SYNC_KEY ?? "";
const SUPABASE_URL = process.env.SUPABASE_URL ?? "https://orkhbtcrlugczsnnsnci.supabase.co";
const SUPABASE_KEY = process.env.SUPABASE_KEY ?? "sb_publishable_A-ZUGXXeY3bypHpkNfEtkw_B5ENGGsp";
const OUT = process.env.OUT ?? "public/data/schedule.json";

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`Supabase ${fn}: HTTP ${r.status} ${await r.text()}`);
  return (await r.json()) as T;
}
if (!/^[\w-]{20,}$/.test(SHEET_ID)) throw new Error("ต้องตั้งค่า SHEET_ID (รหัสชีตจากลิงก์ Google Sheets)");
const base = `https://docs.google.com/spreadsheets/d/${SHEET_ID}`;

async function get(url: string) {
  const r = await fetch(url, { redirect: "follow", headers: { "user-agent": "go-live-sync" } });
  if (!r.ok) throw new Error(`HTTP ${r.status} จาก ${url}`);
  return r;
}

function unescapeJs(s: string) {
  return s.replace(/\\x([0-9a-f]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\u([0-9a-f]{4})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\\//g, "/").replace(/\\"/g, '"');
}

async function listTabs() {
  const html = await (await get(`${base}/htmlview`)).text();
  const title = unescapeJs(html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "Google Sheets").replace(/\s+-\s+Google\s+\S+\s*$/, "");
  const tabs = [...html.matchAll(/items\.push\(\{name: "((?:[^"\\]|\\.)*)", pageUrl: "[^"]*", gid: "(\d+)"/g)].map((m) => ({ name: unescapeJs(m[1]), gid: m[2] }));
  if (!tabs.length) throw new Error("อ่านรายชื่อแท็บไม่ได้ — ตรวจว่าชีตแชร์แบบ “ทุกคนที่มีลิงก์ดูได้”");
  return { title, tabs };
}

async function main() {
  const now = new Date().toISOString();
  const { title, tabs } = await listTabs();
  const parsed = [];
  for (const t of tabs) {
    const csv = await (await get(`${base}/export?format=csv&gid=${t.gid}`)).text();
    if (/^\s*<(!doctype|html)/i.test(csv)) throw new Error(`แท็บ "${t.name}" ได้หน้า HTML แทน CSV — ชีตอาจไม่ได้แชร์`);
    parsed.push({ name: t.name, result: parseMatrixTab(parseCSV(csv), t.name) });
  }

  let previous: PublishedData | null = null;
  if (SYNC_KEY) {
    const r = await rpc<{ ok: boolean; error?: string; data: PublishedData | null }>("gl_sync_previous", { p_key: SYNC_KEY });
    if (!r.ok) throw new Error(`SYNC_KEY ไม่ถูกต้อง (${r.error}) — ตั้ง Secret SYNC_KEY ใน GitHub ให้ตรงกับที่ได้จาก supabase/003-login.sql`);
    previous = r.data;
  }

  const data = buildPublished(parsed, { title, url: `${base}/edit`, now, previous });
  const changed = !previous || previous.hash !== data.hash;
  if (SYNC_KEY) {
    if (changed) {
      const r = await rpc<{ ok: boolean; error?: string }>("gl_publish_schedule", { p_key: SYNC_KEY, p_data: data });
      if (!r.ok) throw new Error(`ส่งข้อมูลเข้า Supabase ไม่สำเร็จ (${r.error})`);
    }
  } else {
    // ทดสอบในเครื่อง: เขียนไฟล์ (โฟลเดอร์ public/data ไม่ถูก commit และไม่ถูกใช้บนเว็บจริง)
    mkdirSync(OUT.replace(/\/[^/]+$/, ""), { recursive: true });
    writeFileSync(OUT, JSON.stringify(data));
  }
  for (const t of data.tabs) {
    const head = `${t.name}: ${t.status} · ${t.sessions} ไลฟ์ · ร้าน ${t.shops.join(", ") || "—"}`;
    console.log(head);
    // แสดงเป็นคำเตือนในหน้า Actions ของ GitHub
    for (const e of t.errors) console.log(`::warning title=${t.name}::แถว ${e.row}: ${e.message} (ไม่แทนที่ข้อมูลเดือนนี้ คงข้อมูลเดิมไว้)`);
    for (const w of t.warnings) console.log(`::notice title=${t.name}::${w.message}`);
  }
  console.log(`รวม ${data.schedules.length} ไลฟ์ · ${data.members.length} Host · ${data.shops.length} ร้าน · hash ${data.hash} · ${changed ? "มีการเปลี่ยนแปลง" : "ไม่มีการเปลี่ยนแปลง"}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
}

main().catch((e) => { console.error(`::error::Sync ไม่สำเร็จ: ${e instanceof Error ? e.message : e} — แอปยังใช้ข้อมูลเดิม`); process.exit(1); });
