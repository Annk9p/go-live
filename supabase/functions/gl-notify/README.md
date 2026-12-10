# ตั้งค่าแจ้งเตือนเข้ามือถือ (gl-notify)

ทำครั้งเดียว ตามลำดับ · รหัสทุกตัวในขั้นนี้สร้างและตั้งเองใน Supabase เท่านั้น ห้ามใส่ลงไฟล์ในโปรเจกต์หรือส่งให้ใคร

1. **รัน SQL** ใน Supabase → SQL Editor: `024-late-confirm.sql` แล้ว `025-push.sql`
2. **สร้างกุญแจ VAPID** บนเครื่องตัวเอง (ได้กุญแจ Public + Private):
   `npx web-push generate-vapid-keys`
3. **ตั้ง Secrets ของฟังก์ชัน** — Supabase → Edge Functions → Secrets → เพิ่ม 4 ค่า:
   - `VAPID_PUBLIC_KEY` = กุญแจ Public จากข้อ 2
   - `VAPID_PRIVATE_KEY` = กุญแจ Private จากข้อ 2
   - `VAPID_SUBJECT` = `mailto:` ตามด้วยอีเมลผู้ดูแล
   - `CRON_SECRET` = รหัสยาวๆ ที่ตั้งเอง (ใช้ซ้ำในข้อ 5)
4. **Deploy ฟังก์ชัน** — Supabase → Edge Functions → Deploy a new function → Via Editor
   ตั้งชื่อ `gl-notify` · วางโค้ดจาก `index.ts` · **ปิด "Verify JWT"** (ฟังก์ชันตรวจ `CRON_SECRET` เอง) → Deploy
   (หรือใช้ CLI: `supabase functions deploy gl-notify --no-verify-jwt`)
5. **เก็บ CRON_SECRET ใน Vault** — SQL Editor พิมพ์เอง:
   `select vault.create_secret('<รหัส CRON_SECRET>', 'gl_cron_secret');`
6. **รัน** `026-push-cron.sql` — ตั้งให้ส่งทุก 1 นาที
7. **เปิดรับในแอป** — หน้าโปรไฟล์ → "แจ้งเตือนเข้ามือถือ" → เปิดสวิตช์ (iPhone ต้องเพิ่มแอปลงหน้าจอโฮมก่อน)

ตรวจผล: Supabase → Edge Functions → gl-notify → Logs (ทุกนาทีควรเห็น `{"sent":…}`) · หยุดส่ง: `select cron.unschedule('gl-notify');`
