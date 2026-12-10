-- GO LIVE · ขั้นที่ 27: ปุ่ม "ส่งแจ้งเตือนทดสอบ" ผ่านระบบจริง (อนุมัติ 2026-12-10)
-- ต้องรัน 025 ก่อน · วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูลเดิม)
--
-- - ตารางใหม่ gl_push_tests: คำขอทดสอบ (ลบเองหลัง 1 วัน)
-- - ฟังก์ชันใหม่ gl_push_test: ผู้ใช้ที่ล็อกอินกดส่งทดสอบถึงเครื่องของตัวเองเท่านั้น · กดได้ทุก 30 วินาที
-- - gl_push_collect: เพิ่มรายการทดสอบ (ส่งรอบถัดไปของตัวส่ง ภายใน 1 นาที) · กติกาเดิมไม่เปลี่ยน
-- - ไม่ต้องแก้หรือ Deploy Edge Function gl-notify ใหม่

begin;

create table if not exists public.gl_push_tests (
  id          bigserial primary key,
  username    text not null references public.gl_users (username) on delete cascade on update cascade,
  created_at  timestamptz not null default now()
);
create index if not exists gl_push_tests_user_idx on public.gl_push_tests (username, created_at desc);
alter table public.gl_push_tests enable row level security;
revoke all on public.gl_push_tests from anon, authenticated;

-- ขอส่งแจ้งเตือนทดสอบถึงเครื่องของตัวเอง · NOT_FOUND = บัญชีนี้ยังไม่มีเครื่องที่เปิดรับ · TOO_MANY = กดถี่เกินไป
create or replace function public.gl_push_test(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; n int;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select count(*) into n from public.gl_push_subs where username = u.username;
  if n = 0 then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  if exists (select 1 from public.gl_push_tests where username = u.username and created_at > now() - interval '30 seconds') then
    return jsonb_build_object('ok', false, 'error', 'TOO_MANY');
  end if;
  insert into public.gl_push_tests (username) values (u.username);
  return jsonb_build_object('ok', true, 'devices', n);
end $$;
grant execute on function public.gl_push_test(text) to anon, authenticated;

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
  delete from public.gl_push_tests where created_at < v_now - interval '1 day';   -- 027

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
    union all
    -- 027: ทดสอบแจ้งเตือน (ผู้ใช้กดปุ่มในหน้าโปรไฟล์ · ส่งถึงเครื่องของตัวเองเท่านั้น)
    select 'test:' || t.id, t.username, 'GO LIVE · ทดสอบแจ้งเตือนจากระบบ',
           'ถ้าเห็นข้อความนี้ เครื่องนี้รับแจ้งเตือนจริงได้แล้ว', '/profile'
      from public.gl_push_tests t where t.created_at > v_now - interval '10 minutes'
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

commit;
