// GO LIVE · ตัวส่งแจ้งเตือนเข้ามือถือ (Supabase Edge Function · อนุมัติ 2026-12-10)
// - pg_cron เรียกทุก 1 นาที (supabase/026-push-cron.sql) พร้อม header x-cron-secret
// - ดึงรายการที่ถึงเวลาจาก gl_push_collect() (supabase/025) แล้วส่ง Web Push ด้วยกุญแจ VAPID
// - GET …/gl-notify/key → กุญแจสาธารณะ (VAPID public key) ให้แอปใช้ตอนเปิดรับแจ้งเตือน
// Secrets ที่ต้องตั้ง (Dashboard → Edge Functions → Secrets): VAPID_PUBLIC_KEY · VAPID_PRIVATE_KEY · VAPID_SUBJECT · CRON_SECRET
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY มีให้อัตโนมัติในฟังก์ชัน ไม่ต้องตั้งเอง
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const PUB = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
const PRIV = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
const SUBJECT = Deno.env.get("VAPID_SUBJECT") ?? "";
const CRON = Deno.env.get("CRON_SECRET") ?? "";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "apikey, authorization, content-type, x-client-info" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

type Item = { endpoint: string; p256dh: string; auth: string; title: string; body: string; url: string; tag: string };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const path = new URL(req.url).pathname;
  if (req.method === "GET" && path.endsWith("/key")) return PUB ? json({ key: PUB }) : json({ error: "NOT_READY" }, 503);
  if (!CRON || req.headers.get("x-cron-secret") !== CRON) return json({ error: "FORBIDDEN" }, 403);
  if (!PUB || !PRIV || !SUBJECT) return json({ error: "VAPID_NOT_SET" }, 500);
  webpush.setVapidDetails(SUBJECT, PUB, PRIV);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data, error } = await db.rpc("gl_push_collect");
  if (error) return json({ error: error.message }, 500);
  const items = (data ?? []) as Item[];
  let sent = 0, dropped = 0, failed = 0;
  await Promise.all(items.map(async (it) => {
    try {
      await webpush.sendNotification(
        { endpoint: it.endpoint, keys: { p256dh: it.p256dh, auth: it.auth } },
        JSON.stringify({ title: it.title, body: it.body, url: it.url, tag: it.tag }),
        { TTL: 30 * 60, urgency: "high" },
      );
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) { dropped++; await db.rpc("gl_push_drop", { p_endpoint: it.endpoint }); }
      else { failed++; console.error("push failed", code, (e as Error).message); }
    }
  }));
  return json({ sent, dropped, failed });
});
