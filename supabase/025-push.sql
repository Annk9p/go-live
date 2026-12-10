-- GO LIVE · ขั้นที่ 25: แจ้งเตือนเด้งเข้ามือถือ (Web Push) — อนุมัติ 2026-12-10
-- ต้องรัน 018, 023 และ 024 ก่อน · วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูลเดิม)
--
-- เพิ่มตารางใหม่ 2 ตาราง (ไม่แก้ตารางเดิม):
--   gl_push_subs  เครื่องที่เปิดรับแจ้งเตือน (1 แถว/เครื่อง) — ผู้ใช้กดเปิดเองในหน้าโปรไฟล์
--   gl_push_sent  รายการที่ส่งไปแล้ว (กันส่งซ้ำ · ลบเองหลัง 7 วัน)
-- ฟังก์ชันที่แอปเรียก: gl_push_subscribe · gl_push_unsubscribe
-- ฟังก์ชันที่ตัวส่ง (Edge Function gl-notify) เรียก — เฉพาะ service_role: gl_push_collect · gl_push_drop
--
-- กติกาการส่ง (ตรงกับแจ้งเตือนในแอป):
--   MC     · อีก 30 นาทีถึงเวลาไลฟ์ ยังไม่กดยืนยัน
--          · มีคนขอให้ไลฟ์แทน (ส่งถึงคนที่ถูกขอคนเดียว)
--          · มี Slot ว่าง (ยกเลิกแบบไม่มีคนแทน) → MC ทุกคนที่เปิดแพลตฟอร์มนั้น ยกเว้นเจ้าของรอบ · ส่งช่วง 06:00–02:00 เท่านั้น
--   แอดมิน · เลยเวลาเริ่ม 10 นาที MC ยังไม่ยืนยัน (เฉพาะ MC ที่เริ่มใช้แอปแล้ว) · MC ยกเลิกรอบ · MC ขอคนแทน (ให้รับทราบ)

begin;

create table if not exists public.gl_push_subs (
  endpoint    text primary key,
  username    text not null references public.gl_users (username) on delete cascade on update cascade,
  p256dh      text not null,
  auth        text not null,
  user_agent  text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists gl_push_subs_user_idx on public.gl_push_subs (username);
alter table public.gl_push_subs enable row level security;
revoke all on public.gl_push_subs from anon, authenticated;

create table if not exists public.gl_push_sent (
  key       text not null,
  username  text not null,
  sent_at   timestamptz not null default now(),
  primary key (key, username)
);
alter table public.gl_push_sent enable row level security;
revoke all on public.gl_push_sent from anon, authenticated;

-- เปิดรับแจ้งเตือนบนเครื่องนี้ (เครื่องเดียวกันเปลี่ยนบัญชี = ย้ายไปบัญชีที่เข้าอยู่)
create or replace function public.gl_push_subscribe(p_token text, p_endpoint text, p_p256dh text, p_auth text, p_ua text default '')
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if p_endpoint is null or p_endpoint !~ '^https://' or length(p_endpoint) > 1000
     or coalesce(length(p_p256dh), 0) not between 20 and 200 or coalesce(length(p_auth), 0) not between 8 and 100 then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  insert into public.gl_push_subs (endpoint, username, p256dh, auth, user_agent)
  values (p_endpoint, u.username, p_p256dh, p_auth, left(coalesce(p_ua, ''), 300))
  on conflict (endpoint) do update set username = excluded.username, p256dh = excluded.p256dh, auth = excluded.auth,
    user_agent = excluded.user_agent, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.gl_push_subscribe(text, text, text, text, text) to anon, authenticated;

create or replace function public.gl_push_unsubscribe(p_token text, p_endpoint text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  delete from public.gl_push_subs where endpoint = p_endpoint and username = u.username;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.gl_push_unsubscribe(text, text) to anon, authenticated;

-- รายการที่ถึงเวลาส่ง · จองไว้ใน gl_push_sent ทันที (เรียกซ้ำ/พร้อมกันก็ไม่ส่งซ้ำ) · คืนรายการพร้อมที่อยู่เครื่อง
create or replace function public.gl_push_collect()
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_now timestamptz := now();
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_min int := extract(hour from now() at time zone 'Asia/Bangkok')::int * 60 + extract(minute from now() at time zone 'Asia/Bangkok')::int;
  v_open boolean := v_min >= 6 * 60 or v_min < 2 * 60;   -- ช่วงประกาศ Slot ว่าง (เหมือน openSlotHours ในแอป)
  v_out jsonb;
begin
  delete from public.gl_push_sent where sent_at < v_now - interval '7 days';

  with sl as (
    select x->>'id' as id, x, b, lower(public._gl_slot_range(x)) as st, upper(public._gl_slot_range(x)) as en,
           coalesce(public._gl_slot_cover(b), x->>'hostId') as host,
           (case when (x->>'date')::date = v_today then 'วันนี้' else to_char((x->>'date')::date, 'DD/MM') end)
             || ' ' || (x->>'startTime') || '–' || (x->>'endTime') || ' · '
             || (case when x->>'platform' = 'SHOPEE' then 'Shopee' else 'TikTok' end) || ' · ' || coalesce(x->>'shopName', '') as what,
           exists (select 1 from public.live_reports r where r.schedule_id = x->>'id') as reported
      from public.gl_published p
      cross join lateral jsonb_array_elements(p.data->'schedules') x
      left join public.gl_slot_actions b on b.schedule_id = x->>'id'
     where p.id = 1 and coalesce(x->>'status', '') <> 'CANCELLED' and not coalesce((x->>'isDemo')::boolean, false)
       and (x->>'date')::date between v_today - 1 and v_today + 2
  ),
  waiting as (   -- ยังต้องยืนยัน: ไม่ยกเลิก/ส่งต่อ ไม่มีคำขอคนแทนค้าง ยังไม่ยืนยัน ไม่มีบันทึกผล
    select * from sl where (b).confirmed_at is null and (b).cancel_kind is null and (b).handover_status is distinct from 'PENDING' and not reported
  ),
  admins as (select username from public.gl_users where role = 'ADMIN' and active),
  due as (
    -- MC: อีก 30 นาทีถึงเวลาไลฟ์
    select 'remind:' || w.id as key, u.username, 'อีก 30 นาทีถึงเวลาไลฟ์ — ยังไม่กดยืนยัน' as title, w.what as body, '/schedule/me' as url
      from waiting w join public.gl_users u on u.host_id = w.host and u.active
     where v_now >= w.st - interval '30 minutes' and v_now < w.st
    union all
    -- แอดมิน: เลยเวลาเริ่ม 10 นาที ยังไม่ยืนยัน
    select 'late:' || w.id, a.username, coalesce(nullif(w.x->>'hostName', ''), 'MC') || ' ยังไม่ยืนยัน — เลยเวลาเริ่มแล้ว',
           w.what || ' · ตรวจสอบว่า MC อยู่ไหม', '/schedule/team?date=' || (w.x->>'date') || '&open=' || w.id
      from waiting w cross join admins a
     where v_now >= w.st + interval '10 minutes' and v_now < w.en
       -- เหมือนในแอป: นับเฉพาะ MC ที่เริ่มใช้แอปแล้วก่อนรอบนี้จบ
       and exists (select 1 from public.gl_users mu where mu.host_id = w.host and mu.started_at is not null and mu.started_at <= w.en)
    union all
    -- คนที่ถูกขอให้ไลฟ์แทน
    select 'ho:' || s.id || ':' || (s.b).handover_at, u.username, coalesce((s.b).owner_name, 'MC') || ' ขอให้คุณไลฟ์แทน',
           s.what || ' — กดรับ/ไม่รับในแอป', '/schedule/me'
      from sl s join public.gl_users u on u.host_id = (s.b).handover_to and u.active
     where (s.b).handover_status = 'PENDING' and s.st > v_now and (s.b).handover_at > v_now - interval '1 day'
    union all
    -- แอดมิน: ขอคนแทน (รับทราบ)
    select 'hoa:' || s.id || ':' || (s.b).handover_at, a.username,
           coalesce((s.b).owner_name, 'MC') || ' ขอให้ ' || coalesce((s.b).handover_to_name, '') || ' ไลฟ์แทน', s.what, '/schedule/team?date=' || (s.x->>'date') || '&open=' || s.id
      from sl s cross join admins a
     where (s.b).handover_status = 'PENDING' and s.st > v_now and (s.b).handover_at > v_now - interval '1 day'
    union all
    -- แอดมิน: MC ยกเลิกรอบ
    select 'cancel:' || s.id || ':' || (s.b).cancelled_at, a.username, coalesce((s.b).owner_name, 'MC') || ' ยกเลิกรอบไลฟ์',
           s.what || coalesce(' · “' || nullif((s.b).note, '') || '”', ''), '/admin/reports'
      from sl s cross join admins a
     where (s.b).cancel_kind = 'CANCEL' and (s.b).cancelled_at > v_now - interval '1 day'
    union all
    -- MC ทุกคน: มี Slot ว่าง (ยกเลิกแบบไม่มีคนแทน · ยังไม่มีคนจอง · ยังไม่เริ่ม)
    select 'open:' || s.id || ':' || (s.b).cancelled_at, u.username, 'มี Slot ว่าง — รีบเข้ามากดจอง', s.what, '/schedule/me'
      from sl s
      join public.gl_published p on p.id = 1
      cross join lateral jsonb_array_elements(p.data->'members') m
      join public.gl_users u on u.host_id = m->>'id' and u.active
     where v_open and (s.b).cancel_kind = 'CANCEL' and (s.b).booked_by is null and s.st > v_now
       and (s.b).cancelled_at > v_now - interval '1 day'
       and coalesce((m->>'isHost')::boolean, false) and coalesce((m->>'active')::boolean, true)
       and u.host_id <> coalesce((s.b).owner_host_id, s.x->>'hostId')
       and (u.platforms is null or (s.x->>'platform') = any (u.platforms))
       and not exists (select 1 from public.gl_slot_dismissals d where d.schedule_id = s.id and d.username = u.username)
  ),
  wanted as (select distinct on (key, username) * from due where exists (select 1 from public.gl_push_subs ps where ps.username = due.username)),
  claimed as (
    insert into public.gl_push_sent (key, username) select key, username from wanted
    on conflict do nothing returning key, username
  )
  select coalesce(jsonb_agg(jsonb_build_object('endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth,
           'title', w.title, 'body', w.body, 'url', w.url, 'tag', w.key)), '[]'::jsonb)
    into v_out
    from claimed c join wanted w using (key, username) join public.gl_push_subs ps on ps.username = c.username;
  return v_out;
end $$;
revoke all on function public.gl_push_collect() from public, anon, authenticated;
grant execute on function public.gl_push_collect() to service_role;

-- เครื่องที่ยกเลิกการรับแล้ว (ส่งไม่ถึง 404/410) → ลบทิ้ง
create or replace function public.gl_push_drop(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from public.gl_push_subs where endpoint = p_endpoint
$$;
revoke all on function public.gl_push_drop(text) from public, anon, authenticated;
grant execute on function public.gl_push_drop(text) to service_role;

commit;
