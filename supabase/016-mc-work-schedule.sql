-- GO LIVE · ขั้นที่ 16: วัน-เวลาทำงานรายคนของ MC (ใช้ตัดสินในเวลา / นอกเวลาของค่าคอม)
-- ต้องรัน 015 ก่อน · วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- - แอดมินตั้งรายคน: วันทำงาน จันทร์–ศุกร์ หรือ จันทร์–เสาร์ · เวลาเริ่ม-เลิก (ค่าเริ่มต้น 08:00–16:00)
-- - ในเวลา = วันทำงานของ MC คนที่ไลฟ์ และ เริ่ม ≤ เวลาเริ่ม slot < เลิก
--   นอกเวลา = วันหยุด / เริ่มก่อนเวลางาน / เริ่มตั้งแต่เวลาเลิกงาน
-- - อัตรา % ขั้นยอด ค่าคอมพิเศษ และเงื่อนไขอื่นของ 015 ไม่เปลี่ยน
-- - เวลาทำงานกลางของบริษัท (commission.work_start / work_end) เลิกใช้
-- - รอบที่บันทึกไว้แล้วไม่คำนวณใหม่เอง: แอดมินตั้งวัน-เวลาให้ครบ แล้วกด "คำนวณค่าคอมใหม่"

/* ---------- วัน-เวลาทำงานรายคน ---------- */
alter table public.gl_mc_commission add column if not exists work_days  text not null default 'MON_FRI';
alter table public.gl_mc_commission add column if not exists work_start int  not null default 480;   -- 08:00
alter table public.gl_mc_commission add column if not exists work_end   int  not null default 960;   -- 16:00
alter table public.gl_mc_commission drop constraint if exists gl_mc_commission_work_chk;
alter table public.gl_mc_commission add constraint gl_mc_commission_work_chk
  check (work_days in ('MON_FRI', 'MON_SAT') and work_start between 0 and 1439 and work_end between 1 and 1440 and work_start < work_end);

-- ในเวลาทำงานของ MC หรือไม่ (วันของรอบ + เวลาเริ่ม slot "HH:MM") · MC ที่ยังไม่ได้ตั้ง = จ–ศ 08:00–16:00
create or replace function public._gl_in_work_hours(p_host text, p_date date, p_start text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare d text := 'MON_FRI'; a int := 480; b int := 960; dow int; t int;
begin
  select work_days, work_start, work_end into d, a, b from public.gl_mc_commission where host_id = p_host;
  if not found then d := 'MON_FRI'; a := 480; b := 960; end if;
  dow := extract(isodow from p_date)::int;   -- 1 = จันทร์ … 7 = อาทิตย์
  if dow > (case d when 'MON_SAT' then 6 else 5 end) then return false; end if;
  t := split_part(p_start, ':', 1)::int * 60 + split_part(p_start, ':', 2)::int;
  return t >= a and t < b;
end $$;
revoke all on function public._gl_in_work_hours(text, date, text) from public, anon, authenticated;

-- แอดมิน: ตั้งวัน-เวลาทำงานให้ MC หลายคนพร้อมกัน (ไม่เปลี่ยนประเภท MC)
create or replace function public.gl_mc_schedule_set(p_token text, p_host_ids text[], p_days text, p_start int, p_end int)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; n int;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_days not in ('MON_FRI', 'MON_SAT') or p_start is null or p_end is null
     or p_start < 0 or p_start > 1439 or p_end < 1 or p_end > 1440 or p_start >= p_end
     or coalesce(array_length(p_host_ids, 1), 0) = 0 or array_length(p_host_ids, 1) > 500 then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  insert into public.gl_mc_commission (host_id, work_days, work_start, work_end, updated_by, updated_at)
  select distinct trim(h), p_days, p_start, p_end, u.username, now() from unnest(p_host_ids) h where coalesce(trim(h), '') <> ''
  on conflict (host_id) do update set work_days = excluded.work_days, work_start = excluded.work_start, work_end = excluded.work_end,
    updated_by = excluded.updated_by, updated_at = now();
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'count', n);
end $$;
revoke all on function public.gl_mc_schedule_set(text, text[], text, int, int) from public;
grant execute on function public.gl_mc_schedule_set(text, text[], text, int, int) to anon, authenticated;

-- ค่าคอม: เหมือน 015 + วัน-เวลาทำงาน · MC เห็นเฉพาะของตัวเอง · แอดมินเห็นทุกคน
create or replace function public.gl_commission_get(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; t text; other text; me jsonb;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role = 'ADMIN' then
    return jsonb_build_object('ok', true, 'schedules', true,
      'types', coalesce((select jsonb_agg(jsonb_build_object('host_id', host_id, 'mc_type', mc_type,
                  'work_days', work_days, 'work_start', work_start, 'work_end', work_end) order by host_id) from public.gl_mc_commission), '[]'::jsonb),
      'config', coalesce((select jsonb_object_agg(key, value) from public.gl_settings where key like 'commission.%'), '{}'::jsonb));
  end if;
  if u.host_id is null then return jsonb_build_object('ok', true, 'schedules', true, 'types', '[]'::jsonb, 'config', '{}'::jsonb); end if;
  t := public._gl_mc_type(u.host_id);
  other := case t when 'INTERNAL' then '.freelance.' else '.internal.' end;
  select jsonb_build_object('host_id', u.host_id, 'mc_type', t, 'work_days', c.work_days, 'work_start', c.work_start, 'work_end', c.work_end)
    into me from public.gl_mc_commission c where c.host_id = u.host_id;
  if me is null then
    me := jsonb_build_object('host_id', u.host_id, 'mc_type', t, 'work_days', 'MON_FRI', 'work_start', 480, 'work_end', 960);
  end if;
  return jsonb_build_object('ok', true, 'schedules', true,
    'types', jsonb_build_array(me),
    'config', coalesce((select jsonb_object_agg(key, value) from public.gl_settings where key like 'commission.%' and position(other in key) = 0), '{}'::jsonb));
end $$;

/* ---------- คำนวณค่าคอม: เหมือน 015 ทุกอย่าง ยกเว้นในเวลา / นอกเวลาใช้ตารางของ MC ที่ไลฟ์ ---------- */
create or replace function public._gl_report_commission()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_type text; v_in boolean; v_pre text; v_base numeric; v_bonus numeric;
begin
  if tg_op = 'UPDATE' and new.commission is not null
     and new.sales is not distinct from old.sales and new.live_host_id = old.live_host_id
     and new.date = old.date and new.start_time = old.start_time and new.end_time = old.end_time and new.platform = old.platform
     and new.status = old.status and new.bonus_status is not distinct from old.bonus_status then
    return new;
  end if;
  if new.sales is null or new.status not in ('DONE', 'PARTIAL', 'RELIVE') then
    new.commission := null; new.commission_rate := null; new.commission_in_hours := null; new.commission_bonus := null; new.commission_mc_type := null;
    return new;
  end if;
  v_type := public._gl_mc_type(new.live_host_id);
  v_pre := 'commission.' || lower(new.platform) || '.' || lower(v_type) || '.';
  v_in := public._gl_in_work_hours(new.live_host_id, new.date, new.start_time);
  if v_in then
    v_base := public._gl_setting_num(v_pre || 'in', 3);
  elsif public._gl_setting_num(v_pre || 'tier_at', 0) > 0 and new.sales >= public._gl_setting_num(v_pre || 'tier_at', 0) then
    v_base := public._gl_setting_num(v_pre || 'out_high', 3);
  else
    v_base := public._gl_setting_num(v_pre || 'out', 3);
  end if;
  v_bonus := case when new.bonus_status = 'APPROVED' and public._gl_bonus_eligible(new.platform, new.start_time, new.end_time)
                  then public._gl_setting_num('commission.' || lower(new.platform) || '.bonus', 0) else 0 end;
  new.commission_mc_type := v_type;
  new.commission_in_hours := v_in;
  new.commission_bonus := v_bonus;
  new.commission_rate := v_base + v_bonus;
  new.commission := round(new.sales * (v_base + v_bonus) / 100, 2);
  return new;
end $$;
revoke all on function public._gl_report_commission() from public, anon, authenticated;

/* ---------- เลิกใช้เวลาทำงานกลางของบริษัท ---------- */
delete from public.gl_settings where key in ('commission.work_start', 'commission.work_end');
create or replace function public._gl_setting_ok(p_key text, v numeric)
returns boolean language sql immutable as $$
  select case
    when p_key = 'report.min_per_2h' then v = trunc(v) and v between 30 and 120
    when p_key = 'report.grace_min' then v = trunc(v) and v between 0 and 30
    when p_key = 'commission.bonus_start' then v = trunc(v) and v between 0 and 1439
    when p_key = 'commission.bonus_end' then v = trunc(v) and v between 1 and 1440
    when p_key ~ '^commission\.(tiktok|shopee)\.bonus$' then v = round(v, 2) and v between 0 and 10
    when p_key ~ '^commission\.(tiktok|shopee)\.(internal|freelance)\.tier_at$' then v = trunc(v) and v between 0 and 10000000
    when p_key ~ '^commission\.(tiktok|shopee)\.(internal|freelance)\.(in|out|out_high)$' then v = round(v, 2) and v between 0 and 50
    else false end
$$;
revoke all on function public._gl_setting_ok(text, numeric) from public, anon, authenticated;

revoke all on function public.gl_commission_get(text) from public;
grant execute on function public.gl_commission_get(text) to anon, authenticated;
