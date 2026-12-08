-- GO LIVE · ขั้นที่ 14: ค่าคอมมิชชัน MC (ต้องรัน 013 ก่อน)
-- อนุมัติโดยเจ้าของระบบ 2026-12-08
-- วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูลเดิม)
--
-- กติกา
-- - ค่าคอม = ยอดขายของรอบ × % (รีไลฟ์ = ยอดรวม 2 รอบ) ปัดทศนิยม 2 ตำแหน่ง
-- - MC แต่ละคนมี % ในเวลา และ % นอกเวลา · ไม่ได้ตั้งรายคน = ใช้ค่าเริ่มต้นตามประเภท (MC ใน / MC นอก) · ค่าเริ่มต้น 3%
-- - ในเวลา / นอกเวลา = เวลาทำงานเดียวทั้งบริษัท (ค่าเริ่มต้น 09:00–18:00) · ใช้เวลาเริ่ม slot ตัดสินทั้ง slot
-- - คิดให้คนที่ไลฟ์จริง (live_host_id) · บันทึก % ที่ใช้ไว้กับรอบนั้น (แก้ % ภายหลังไม่กระทบรอบที่บันทึกแล้ว จนกว่าจะแก้ยอดของรอบนั้น)
-- - เห็นได้เฉพาะคนที่ไลฟ์รอบนั้น และแอดมิน (เหมือนยอดขาย)

/* ---------- ค่าเริ่มต้น (gl_settings จาก 013) ---------- */
insert into public.gl_settings (key, value) values
  ('commission.internal_in', '3'::jsonb),
  ('commission.internal_out', '3'::jsonb),
  ('commission.freelance_in', '3'::jsonb),
  ('commission.freelance_out', '3'::jsonb),
  ('commission.work_start', '540'::jsonb),   -- 09:00 (นาทีนับจากเที่ยงคืน)
  ('commission.work_end', '1080'::jsonb)     -- 18:00
on conflict (key) do nothing;

create or replace function public._gl_setting_num(p_key text, p_default numeric)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::numeric from public.gl_settings where key = p_key), p_default)
$$;
revoke all on function public._gl_setting_num(text, numeric) from public, anon, authenticated;

/* ---------- ประเภทและ % รายคน ---------- */
create table if not exists public.gl_mc_commission (
  host_id    text primary key,
  mc_type    text not null default 'INTERNAL' check (mc_type in ('INTERNAL', 'FREELANCE')),
  rate_in    numeric(5,2) check (rate_in is null or rate_in between 0 and 50),   -- null = ใช้ค่าเริ่มต้นตามประเภท
  rate_out   numeric(5,2) check (rate_out is null or rate_out between 0 and 50),
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.gl_mc_commission enable row level security;
revoke all on public.gl_mc_commission from anon, authenticated;

-- % ที่ใช้จริงของ MC คนหนึ่ง
create or replace function public._gl_mc_rate(p_host text)
returns table (mc_type text, rate_in numeric, rate_out numeric)
language sql stable security definer set search_path = public as $$
  select t.mc_type,
         coalesce(c.rate_in,  public._gl_setting_num(case t.mc_type when 'FREELANCE' then 'commission.freelance_in'  else 'commission.internal_in'  end, 3)),
         coalesce(c.rate_out, public._gl_setting_num(case t.mc_type when 'FREELANCE' then 'commission.freelance_out' else 'commission.internal_out' end, 3))
    from (select coalesce((select x.mc_type from public.gl_mc_commission x where x.host_id = p_host), 'INTERNAL') as mc_type) t
    left join public.gl_mc_commission c on c.host_id = p_host
$$;
revoke all on function public._gl_mc_rate(text) from public, anon, authenticated;

-- ในเวลาหรือไม่ (ดูเฉพาะเวลาเริ่ม slot "HH:MM") · รองรับเวลาทำงานข้ามเที่ยงคืน
create or replace function public._gl_in_hours(p_start text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare t int; a int; b int;
begin
  t := split_part(p_start, ':', 1)::int * 60 + split_part(p_start, ':', 2)::int;
  a := public._gl_setting_int('commission.work_start', 540);
  b := public._gl_setting_int('commission.work_end', 1080);
  if a = b then return true; end if;
  if a < b then return t >= a and t < b; end if;
  return t >= a or t < b;
end $$;
revoke all on function public._gl_in_hours(text) from public, anon, authenticated;

/* ---------- เก็บค่าคอมไว้กับบันทึกผลไลฟ์ ---------- */
alter table public.live_reports add column if not exists commission          numeric(14,2);
alter table public.live_reports add column if not exists commission_rate     numeric(5,2);
alter table public.live_reports add column if not exists commission_in_hours boolean;

-- คำนวณใหม่เมื่อบันทึกครั้งแรก หรือเมื่อยอด / คนไลฟ์ / เวลาเริ่ม / สถานะเปลี่ยน
create or replace function public._gl_report_commission()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record; v_in boolean;
begin
  if tg_op = 'UPDATE' and new.commission is not null
     and new.sales is not distinct from old.sales and new.live_host_id = old.live_host_id
     and new.start_time = old.start_time and new.status = old.status then
    return new;
  end if;
  if new.sales is null or new.status not in ('DONE', 'PARTIAL', 'RELIVE') then
    new.commission := null; new.commission_rate := null; new.commission_in_hours := null;
    return new;
  end if;
  select * into r from public._gl_mc_rate(new.live_host_id);
  v_in := public._gl_in_hours(new.start_time);
  new.commission_in_hours := v_in;
  new.commission_rate := case when v_in then r.rate_in else r.rate_out end;
  new.commission := round(new.sales * new.commission_rate / 100, 2);
  return new;
end $$;
revoke all on function public._gl_report_commission() from public, anon, authenticated;

drop trigger if exists live_reports_commission on public.live_reports;
create trigger live_reports_commission before insert or update on public.live_reports
  for each row execute function public._gl_report_commission();

-- รอบที่บันทึกไว้ก่อนหน้านี้ คิดค่าคอมด้วย % ตอนรันไฟล์นี้ (ครั้งเดียว · รอบที่มีค่าคอมแล้วไม่แตะ)
update public.live_reports set commission = null where commission is null and sales is not null;

/* ---------- อ่านบันทึก: ยอดขาย + ค่าคอม เห็นเฉพาะแอดมิน และคนที่ไลฟ์รอบนั้น ---------- */
create or replace function public.gl_reports(p_token text, p_from date)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'rows', coalesce((
    select jsonb_agg(case when u.role = 'ADMIN' or r.live_host_id = u.host_id then to_jsonb(r)
                          else to_jsonb(r) || jsonb_build_object('sales', null, 'relive_sales1', null, 'relive_sales2', null,
                                                                 'commission', null, 'commission_rate', null, 'commission_in_hours', null) end
           order by r.date, r.schedule_id)
      from public.live_reports r where r.date >= p_from), '[]'::jsonb));
end $$;

/* ---------- ค่าตั้งค่า: % ค่าคอมเริ่มต้นเห็นเฉพาะแอดมิน (เวลาทำงานทุกคนเห็นได้) ---------- */
create or replace function public.gl_settings_get(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'settings', coalesce((
    select jsonb_object_agg(key, value) from public.gl_settings
     where u.role = 'ADMIN' or key not like 'commission.%' or key in ('commission.work_start', 'commission.work_end')), '{}'::jsonb));
end $$;

-- แอดมินเท่านั้น · รับเฉพาะคีย์ที่รู้จักและค่าอยู่ในช่วงที่สมเหตุสมผล
create or replace function public.gl_settings_set(p_token text, p_key text, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; v numeric;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if jsonb_typeof(p_value) <> 'number' then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  v := (p_value #>> '{}')::numeric;
  if not (
       (p_key = 'report.min_per_2h' and v = trunc(v) and v between 30 and 120)
    or (p_key = 'report.grace_min' and v = trunc(v) and v between 0 and 30)
    or (p_key in ('commission.internal_in', 'commission.internal_out', 'commission.freelance_in', 'commission.freelance_out')
        and v between 0 and 50 and v = round(v, 2))
    or (p_key in ('commission.work_start', 'commission.work_end') and v = trunc(v) and v between 0 and 1439)
  ) then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  insert into public.gl_settings (key, value, updated_by, updated_at) values (p_key, to_jsonb(v), u.username, now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

/* ---------- % ค่าคอม: MC เห็นของตัวเอง · แอดมินเห็นทุกคน ---------- */
create or replace function public.gl_commission_get(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; r record;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role = 'ADMIN' then
    return jsonb_build_object('ok', true, 'rates', coalesce((
      select jsonb_agg(jsonb_build_object('host_id', host_id, 'mc_type', mc_type, 'rate_in', rate_in, 'rate_out', rate_out) order by host_id)
        from public.gl_mc_commission), '[]'::jsonb));
  end if;
  if u.host_id is null then return jsonb_build_object('ok', true, 'rates', '[]'::jsonb); end if;
  select * into r from public._gl_mc_rate(u.host_id);
  return jsonb_build_object('ok', true, 'rates', jsonb_build_array(
    jsonb_build_object('host_id', u.host_id, 'mc_type', r.mc_type, 'rate_in', r.rate_in, 'rate_out', r.rate_out)));
end $$;

-- แอดมิน: ตั้งประเภท + % รายคน (rate = null → ใช้ค่าเริ่มต้นตามประเภท)
create or replace function public.gl_commission_set_mc(p_token text, p_host_id text, p_type text, p_rate_in numeric, p_rate_out numeric)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if coalesce(trim(p_host_id), '') = '' or p_type not in ('INTERNAL', 'FREELANCE')
     or (p_rate_in is not null and (p_rate_in < 0 or p_rate_in > 50 or p_rate_in <> round(p_rate_in, 2)))
     or (p_rate_out is not null and (p_rate_out < 0 or p_rate_out > 50 or p_rate_out <> round(p_rate_out, 2))) then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  insert into public.gl_mc_commission (host_id, mc_type, rate_in, rate_out, updated_by, updated_at)
  values (trim(p_host_id), p_type, p_rate_in, p_rate_out, u.username, now())
  on conflict (host_id) do update set mc_type = excluded.mc_type, rate_in = excluded.rate_in, rate_out = excluded.rate_out,
    updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

do $$
declare f text;
begin
  foreach f in array array['gl_settings_get(text)', 'gl_settings_set(text,text,jsonb)', 'gl_reports(text,date)',
                           'gl_commission_get(text)', 'gl_commission_set_mc(text,text,text,numeric,numeric)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
