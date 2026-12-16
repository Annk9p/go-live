-- GO LIVE · ขั้นที่ 33: จัดการผลไลฟ์ (แอดมิน) — บันทึกแทน MC แบบระบุชัด · เตือน MC ให้บันทึกผล
-- ต้องรัน 032 ก่อน · วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบ/ไม่แก้ข้อมูลเดิม)
--
-- - live_reports.recorded_by_admin (คอลัมน์ใหม่ ค่าเริ่มต้น false): true = แอดมินบันทึกผลแทนคนที่ไลฟ์
--   ตั้งค่าตอนบันทึกเท่านั้น · แถวเดิมไม่ถูกแก้ (คงเป็น false — ดูผู้บันทึกจาก recorded_by_name ได้เหมือนเดิม)
--   MC บันทึก/แก้เองภายหลัง = กลับเป็น false (ผู้บันทึกล่าสุดคือ MC)
-- - gl_report_save: เหมือน 032 ทุกข้อ + เก็บ recorded_by_admin
-- - ตารางใหม่ gl_report_nudges: ประวัติการเตือนของแอดมิน (ใคร เตือนใคร รอบไหน เมื่อไร) · ไม่มีฟังก์ชันลบ/แก้
-- - gl_report_remind: แอดมินเตือน MC ของรอบที่เริ่มแล้วแต่ยังไม่มีบันทึกผล · เตือนรอบเดิมได้ทุก 30 นาที
--   NO_DEVICE = MC ยังไม่เปิดรับแจ้งเตือนในเครื่องใดเลย (ไม่บันทึกการเตือน)
-- - gl_report_nudges_list: แอดมินดูประวัติการเตือน
-- - gl_push_collect: เพิ่มการเตือนจากแอดมิน · กติกาเดิมไม่เปลี่ยน · ไม่ต้องแก้หรือ Deploy Edge Function gl-notify ใหม่
-- - ไม่แก้สูตรค่าคอม ไม่เปลี่ยนการคำนวณสถานะขาดไลฟ์ · ระบุ "ไม่ขึ้นไลฟ์" ยังใช้ gl_slot_action NO_SHOW เดิม (มีประวัติใน gl_slot_action_log)

begin;

alter table public.live_reports add column if not exists recorded_by_admin boolean not null default false;

create table if not exists public.gl_report_nudges (
  id           bigserial primary key,
  schedule_id  text not null,
  slot_date    date not null,
  host_id      text not null,
  host_name    text not null default '',
  what         text not null default '',
  sent_by      text not null,
  sent_by_name text not null default '',
  created_at   timestamptz not null default now()
);
create index if not exists gl_report_nudges_slot_idx on public.gl_report_nudges (schedule_id, created_at desc);
create index if not exists gl_report_nudges_date_idx on public.gl_report_nudges (slot_date);
alter table public.gl_report_nudges enable row level security;
revoke all on public.gl_report_nudges from anon, authenticated;

-- บันทึกผลไลฟ์: เหมือน 032 + recorded_by_admin
create or replace function public.gl_report_save(p_token text, p_report jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  u public.gl_users; ex public.live_reports; v_owner text; st text; v_live text; saved public.live_reports;
  m1 int; m2 int; s1 numeric; s2 numeric; v_sales numeric; v_slot int; v_min int; v_gs int; v_ge int;
  v_claim boolean; v_bstatus text; v_bby text; v_bat timestamptz; v_blind boolean;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select * into ex from public.live_reports where schedule_id = p_report->>'schedule_id';
  v_owner := coalesce(ex.host_id, p_report->>'host_id');
  if not (u.role = 'ADMIN' or u.host_id = v_owner or (ex.schedule_id is not null and u.host_id = ex.live_host_id)
          or exists (select 1 from public.gl_slot_actions a where a.schedule_id = p_report->>'schedule_id'
                       and public._gl_slot_cover(a) = u.host_id)) then
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;
  st := p_report->>'status';
  if st not in ('DONE', 'PARTIAL', 'RELIVE') then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;
  v_live := coalesce(nullif(p_report->>'live_host_id', ''), ex.live_host_id, v_owner);
  -- แอดมินที่ไม่ใช่คนไลฟ์รอบนี้ = ไม่เห็นยอด จึงไม่ต้องกรอกยอด
  v_blind := u.role = 'ADMIN' and coalesce(u.host_id, '') <> v_live;

  v_slot := (((split_part(p_report->>'end_time', ':', 1)::int * 60 + split_part(p_report->>'end_time', ':', 2)::int)
             - (split_part(p_report->>'start_time', ':', 1)::int * 60 + split_part(p_report->>'start_time', ':', 2)::int)) + 1440) % 1440;
  if v_slot = 0 then v_slot := 1440; end if;
  v_min := ceil(v_slot * public._gl_setting_int('report.min_per_2h', 110) / 120.0);
  v_gs := public._gl_setting_int('report.grace_start_min', public._gl_setting_int('report.grace_min', 10));
  v_ge := public._gl_setting_int('report.grace_end_min', public._gl_setting_int('report.grace_min', 10));

  if st = 'RELIVE' then
    m1 := nullif(p_report->>'relive_min1', '')::int; m2 := nullif(p_report->>'relive_min2', '')::int;
    s1 := nullif(p_report->>'relive_sales1', '')::numeric; s2 := nullif(p_report->>'relive_sales2', '')::numeric;
    if coalesce(m1, 0) <= 0 or coalesce(m2, 0) <= 0 or m1 + m2 > v_slot + v_gs + v_ge then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
    if v_blind and s1 is null and s2 is null then
      s1 := ex.relive_sales1; s2 := ex.relive_sales2;   -- คงยอดเดิมของ MC
    elsif s1 is null or s2 is null then return jsonb_build_object('ok', false, 'error', 'NO_SALES'); end if;
    if m1 + m2 < v_min and coalesce(trim(p_report->>'note'), '') = '' then return jsonb_build_object('ok', false, 'error', 'NO_NOTE'); end if;
    v_sales := case when s1 is null and s2 is null then ex.sales else coalesce(s1, 0) + coalesce(s2, 0) end;
  else
    if (p_report->>'sales') is null then
      if not v_blind then return jsonb_build_object('ok', false, 'error', 'NO_SALES'); end if;
      v_sales := ex.sales;                               -- คงยอดเดิมของ MC
    else
      v_sales := (p_report->>'sales')::numeric;
    end if;
    if st = 'PARTIAL' and coalesce(trim(p_report->>'note'), '') = '' then return jsonb_build_object('ok', false, 'error', 'NO_NOTE'); end if;
  end if;

  v_claim := coalesce((p_report->>'bonus_claim')::boolean, false)
             and public._gl_bonus_eligible(p_report->>'platform', p_report->>'start_time', p_report->>'end_time');
  if not v_claim then
    v_bstatus := null; v_bby := null; v_bat := null;
  elsif u.role = 'ADMIN' then
    if ex.bonus_status = 'APPROVED' then v_bstatus := ex.bonus_status; v_bby := ex.bonus_by; v_bat := ex.bonus_at;
    else v_bstatus := 'APPROVED'; v_bby := u.username; v_bat := now(); end if;
  elsif coalesce(ex.bonus_claim, false) then
    v_bstatus := coalesce(ex.bonus_status, 'PENDING'); v_bby := ex.bonus_by; v_bat := ex.bonus_at;
  else
    v_bstatus := 'PENDING'; v_bby := null; v_bat := null;
  end if;

  insert into public.live_reports as t (
    schedule_id, platform, shop_id, shop_name, date, start_time, end_time, host_id, host_name,
    status, live_host_id, live_host_name, actual_start, actual_end, sales, note, recorded_by, recorded_by_name,
    relive_min1, relive_min2, relive_sales1, relive_sales2, bonus_claim, bonus_status, bonus_by, bonus_at, recorded_by_admin)
  values (
    p_report->>'schedule_id', p_report->>'platform', p_report->>'shop_id', p_report->>'shop_name', (p_report->>'date')::date,
    p_report->>'start_time', p_report->>'end_time', v_owner, coalesce(ex.host_name, p_report->>'host_name'),
    st, v_live, coalesce(nullif(p_report->>'live_host_name', ''), v_live),
    case when st = 'PARTIAL' then p_report->>'actual_start' end, case when st = 'PARTIAL' then p_report->>'actual_end' end,
    v_sales, left(coalesce(trim(p_report->>'note'), ''), 500), coalesce(u.host_id, u.username), u.display_name,
    case when st = 'RELIVE' then m1 end, case when st = 'RELIVE' then m2 end, case when st = 'RELIVE' then s1 end, case when st = 'RELIVE' then s2 end,
    v_claim, v_bstatus, v_bby, v_bat, u.role = 'ADMIN' and coalesce(u.host_id, '') <> v_live)
  on conflict (schedule_id) do update set
    status = excluded.status, live_host_id = excluded.live_host_id, live_host_name = excluded.live_host_name,
    actual_start = excluded.actual_start, actual_end = excluded.actual_end, sales = excluded.sales, note = excluded.note,
    relive_min1 = excluded.relive_min1, relive_min2 = excluded.relive_min2, relive_sales1 = excluded.relive_sales1, relive_sales2 = excluded.relive_sales2,
    bonus_claim = excluded.bonus_claim, bonus_status = excluded.bonus_status, bonus_by = excluded.bonus_by, bonus_at = excluded.bonus_at,
    recorded_by = excluded.recorded_by, recorded_by_name = excluded.recorded_by_name, recorded_by_admin = excluded.recorded_by_admin, updated_at = now()
  returning * into saved;

  insert into public.live_report_log (schedule_id, action, data, by_host) values (saved.schedule_id, 'save', to_jsonb(saved), u.username);
  return jsonb_build_object('ok', true, 'report', public._gl_report_view(saved, u));
end $$;

-- เตือน MC ให้บันทึกผลไลฟ์ (แอดมินเท่านั้น)
create or replace function public.gl_report_remind(p_token text, p_schedule_id text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; x jsonb; b public.gl_slot_actions; v_host text; v_name text; v_start timestamptz; n int; v_what text; saved public.gl_report_nudges;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  select e into x from public.gl_published p cross join lateral jsonb_array_elements(p.data->'schedules') e
   where p.id = 1 and e->>'id' = p_schedule_id limit 1;
  if x is null then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  select * into b from public.gl_slot_actions where schedule_id = p_schedule_id;
  v_start := lower(public._gl_slot_range(x));
  if now() < v_start or coalesce(x->>'status', '') = 'CANCELLED'
     or b.cancel_kind = 'NO_SHOW' or (b.cancel_kind = 'CANCEL' and b.booked_by is null)
     or exists (select 1 from public.live_reports r where r.schedule_id = p_schedule_id) then
    return jsonb_build_object('ok', false, 'error', 'BAD_STATUS');
  end if;
  if exists (select 1 from public.gl_report_nudges where schedule_id = p_schedule_id and created_at > now() - interval '30 minutes') then
    return jsonb_build_object('ok', false, 'error', 'TOO_MANY');
  end if;
  v_host := coalesce(public._gl_slot_cover(b), x->>'hostId');
  v_name := case when v_host = x->>'hostId' then coalesce(x->>'hostName', v_host)
                 when b.cancel_kind = 'CANCEL' then coalesce(b.booked_by_name, v_host) else coalesce(b.handover_to_name, v_host) end;
  select count(*) into n from public.gl_push_subs s join public.gl_users gu on gu.username = s.username where gu.host_id = v_host and gu.active;
  if n = 0 then return jsonb_build_object('ok', false, 'error', 'NO_DEVICE'); end if;
  v_what := to_char((x->>'date')::date, 'DD/MM') || ' ' || (x->>'startTime') || '–' || (x->>'endTime') || ' · '
            || (case when x->>'platform' = 'SHOPEE' then 'Shopee' else 'TikTok' end) || ' · ' || coalesce(x->>'shopName', '');
  insert into public.gl_report_nudges (schedule_id, slot_date, host_id, host_name, what, sent_by, sent_by_name)
  values (p_schedule_id, (x->>'date')::date, v_host, v_name, v_what, u.username, u.display_name)
  returning * into saved;
  return jsonb_build_object('ok', true, 'devices', n, 'row', to_jsonb(saved));
end $$;

-- ประวัติการเตือน (แอดมินเท่านั้น)
create or replace function public.gl_report_nudges_list(p_token text, p_from date)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  return jsonb_build_object('ok', true, 'rows', coalesce((
    select jsonb_agg(to_jsonb(n) order by n.created_at) from public.gl_report_nudges n where n.slot_date >= p_from), '[]'::jsonb));
end $$;

-- รายการแจ้งเตือนที่ถึงเวลาส่ง: เหมือน 027 + การเตือนจากแอดมิน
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
    union all
    -- 033: แอดมินกดเตือน MC ให้บันทึกผลไลฟ์ (ส่งรอบถัดไปของตัวส่ง ภายใน 1 นาที)
    select 'nudge:' || n.id, u.username, 'แอดมินเตือน: ยังไม่ได้บันทึกผลไลฟ์', n.what || ' — กดบันทึกผลในแอป',
           '/schedule/me?date=' || n.slot_date || '&open=' || n.schedule_id
      from public.gl_report_nudges n join public.gl_users u on u.host_id = n.host_id and u.active
     where n.created_at > v_now - interval '10 minutes'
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

revoke all on function public.gl_report_save(text, jsonb) from public;
grant execute on function public.gl_report_save(text, jsonb) to anon, authenticated;
revoke all on function public.gl_report_remind(text, text) from public;
grant execute on function public.gl_report_remind(text, text) to anon, authenticated;
revoke all on function public.gl_report_nudges_list(text, date) from public;
grant execute on function public.gl_report_nudges_list(text, date) to anon, authenticated;
revoke all on function public.gl_push_collect() from public, anon, authenticated;
grant execute on function public.gl_push_collect() to service_role;

commit;
