// Sync Google Sheets → Supabase (รันบน GitHub Actions ทุก 30 นาที และตอน push)
// 1–2) อ่านทุกแท็บ → ตรวจสอบ (lib/sheet-sync — ตัวเดียวกับปุ่มซิงก์ทันทีของแอดมินในแอป)
// 3) แท็บที่ไม่ผ่าน = ไม่แทนที่ คงข้อมูลเดิมของเดือน + Platform นั้น (ข้อมูลเดิมดึงจาก Supabase)
//    เดือนที่แอดมินทำตารางในแอป (supabase/020) = ข้ามแท็บของเดือนนั้น คงรอบในระบบไว้
// 4) ส่งเข้า Supabase ด้วย SYNC_KEY (ฟังก์ชัน gl_publish_schedule) — คนที่ล็อกอินแล้วเท่านั้นที่อ่านได้ · ไม่สร้างไฟล์สาธารณะ
// รันในเครื่อง: SHEET_ID=… SYNC_KEY=… node scripts/sync-sheet.ts   (ไม่ใส่ SYNC_KEY = เขียนไฟล์ OUT สำหรับทดสอบในเครื่องเท่านั้น)
import type { PlanSourceConfig } from "../lib/plan-source.ts";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { readSheet } from "../lib/sheet-sync.ts";
import type { PublishedData } from "../lib/published.ts";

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

async function main() {
  let previous: PublishedData | null = null;
  let plan: PlanSourceConfig = { appFrom: null }; // เดือนไหนทำในแอป / ใช้ชีต (supabase/020 + 039)
  if (SYNC_KEY) {
    const r = await rpc<{ ok: boolean; error?: string; data: PublishedData | null; appFrom?: string; sources?: PlanSourceConfig["sources"] }>("gl_sync_previous", { p_key: SYNC_KEY });
    if (!r.ok) throw new Error(`SYNC_KEY ไม่ถูกต้อง (${r.error}) — ตั้ง Secret SYNC_KEY ใน GitHub ให้ตรงกับที่ได้จาก supabase/003-login.sql`);
    previous = r.data;
    plan = { appFrom: r.appFrom ?? null, sources: r.sources ?? null };
  }

  const data = await readSheet(SHEET_ID, previous, { init: { headers: { "user-agent": "go-live-sync" } }, plan });
  const changed = !previous || previous.hash !== data.hash;
  if (SYNC_KEY) {
    // ส่งทุกรอบ (แม้ข้อมูลเหมือนเดิม) เพื่อให้ "ซิงก์ล่าสุด" ในแอปเป็นเวลาที่ตรวจชีตครั้งล่าสุดจริง
    const r = await rpc<{ ok: boolean; error?: string }>("gl_publish_schedule", { p_key: SYNC_KEY, p_data: data });
    if (!r.ok) throw new Error(`ส่งข้อมูลเข้า Supabase ไม่สำเร็จ (${r.error})`);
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
    if (t.status === "APP_MANAGED") console.log(`::notice title=${t.name}::เดือนนี้แอดมินทำตารางในแอป — ไม่ใช้ข้อมูลจากแท็บนี้`);
  }
  console.log(`รวม ${data.schedules.length} ไลฟ์ · ${data.members.length} Host · ${data.shops.length} ร้าน · hash ${data.hash} · ${changed ? "มีการเปลี่ยนแปลง" : "ไม่มีการเปลี่ยนแปลง"}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
}

main().catch((e) => { console.error(`::error::Sync ไม่สำเร็จ: ${e instanceof Error ? e.message : e} — แอปยังใช้ข้อมูลเดิม`); process.exit(1); });
