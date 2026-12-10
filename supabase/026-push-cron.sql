-- GO LIVE · ขั้นที่ 26: ตั้งเวลาให้ตัวส่งแจ้งเตือน (gl-notify) ทำงานทุก 1 นาที — อนุมัติ 2026-12-10
-- รันหลังจาก: รัน 025 แล้ว + Deploy Edge Function gl-notify แล้ว + ตั้ง Secrets ของฟังก์ชันแล้ว (ดู supabase/functions/gl-notify/README.md)
--
-- ก่อนรันไฟล์นี้ ให้เก็บรหัส CRON_SECRET (ค่าเดียวกับที่ตั้งใน Secrets ของฟังก์ชัน) ไว้ใน Vault ครั้งเดียว
-- โดยพิมพ์รหัสเองใน SQL Editor (ห้ามใส่รหัสลงในไฟล์นี้หรือส่งให้ใคร):
--   select vault.create_secret('<รหัส CRON_SECRET>', 'gl_cron_secret');
-- ถ้าเคยสร้างแล้วและต้องการเปลี่ยน: select vault.update_secret((select id from vault.secrets where name = 'gl_cron_secret'), '<รหัสใหม่>');
--
-- หยุดส่งชั่วคราว: select cron.unschedule('gl-notify');

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('gl-notify') where exists (select 1 from cron.job where jobname = 'gl-notify');
select cron.schedule('gl-notify', '* * * * *', $job$
  select net.http_post(
    url     := 'https://orkhbtcrlugczsnnsnci.supabase.co/functions/v1/gl-notify',
    headers := jsonb_build_object('Content-Type', 'application/json',
                 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'gl_cron_secret')),
    body    := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
$job$);
