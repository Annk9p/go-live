-- GO LIVE · ขั้นที่ 15: ค่าคอมแยกแพลตฟอร์ม + ขั้นยอด + ค่าคอมพิเศษแทน slot ที่ยกเลิก + ตั้งประเภท MC หลายคนพร้อมกัน
-- ต้องรัน 013 และ 014 ก่อน · อนุมัติโดยเจ้าของระบบ 2026-12-08
-- วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบบันทึกผลไลฟ์)
--
-- กติกา (ค่าเริ่มต้น · แอดมินแก้ได้ในหน้าตั้งค่า)
-- TikTok  MC ใน : ในเวลา 1% · นอกเวลา 3% · นอกเวลาและยอดของรอบ ≥ 20,000 บาท = 4% (ทั้งยอด)
--         MC นอก: 3% ทุกช่วงเวลา
--         ค่าคอมพิเศษ +0.5% (ทั้ง MC ใน และ MC นอก): เฉพาะคนที่ลงชื่อแทน slot ที่ถูกยกเลิก
--         และ slot อยู่ในช่วง 08:00–00:00 ทั้ง slot · MC ติ๊กขอตอนบันทึก → นับเมื่อแอดมินอนุมัติ
-- Shopee  MC ใน : ในเวลา 1% · นอกเวลา 3% · ไม่มีขั้นยอด ไม่มีค่าคอมพิเศษ
--         MC นอก: 3% ทุกช่วงเวลา
-- - รายคนเลือกแค่ประเภท MC ใน / MC นอก (ไม่มี % รายคนแล้ว)
-- - ในเวลา / นอกเวลา ใช้เวลาเริ่ม slot ตัดสิน · รีไลฟ์ใช้ยอดรวม 2 รอบ
-- - รอบที่บันทึกไว้แล้วไม่คำนวณใหม่เอง: แอดมินกด "คำนวณค่าคอมใหม่" ในหน้าตั้งค่า (หลังตั้งประเภท MC ครบ)

/* ---------- ค่าตั้งค่า ---------- */
delete from public.gl_settings where key in ('commission.internal_in', 'commission.internal_out', 'commission.freelance_in', 'commission.freelance_out');
insert into public.gl_settings (key, value) values
  ('commission.tiktok.internal.in', '1'), ('commission.tiktok.internal.out', '3'), ('commission.tiktok.internal.out_high', '4'), ('commission.tiktok.internal.tier_at', '20000'),
  ('commission.tiktok.freelance.in', '3'), ('commission.tiktok.freelance.out', '3'), ('commission.tiktok.freelance.out_high', '3'), ('commission.tiktok.freelance.tier_at', '0'),
  ('commission.shopee.internal.in', '1'), ('commission.shopee.internal.out', '3'), ('commission.shopee.internal.out_high', '3'), ('commission.shopee.internal.tier_at', '0'),
  ('commission.shopee.freelance.in', '3'), ('commission.shopee.freelance.out', '3'), ('commission.shopee.freelance.out_high', '3'), ('commission.shopee.freelance.tier_at', '0'),
  ('commission.tiktok.bonus', '0.5'), ('commission.shopee.bonus', '0'),
  ('commission.bonus_start', '480'),   -- 08:00
  ('commission.bonus_end', '1440')     -- 00:00 (เที่ยงคืน)
on conflict (key) do nothing;

-- คีย์ที่แอดมินแก้ได้ + ช่วงค่าที่รับ
create or replace function public._gl_setting_ok(p_key text, v numeric)
returns boolean language sql immutable as $$
  select case
    when p_key = 'report.min_per_2h' then v = trunc(v) and v between 30 and 120
    when p_key = 'report.grace_min' then v = trunc(v) and v between 0 and 30
    when p_key in ('commission.work_start', 'commission.work_end', 'commission.bonus_start') then v = trunc(v) and v between 0 and 1439
    when p_key = 'commission.bonus_end' then v = trunc(v) and v between 1 and 1440
    when p_key ~ '^commission\.(tiktok|shopee)\.bonus$' then v = round(v, 2) and v between 0 and 10
    when p_key ~ '^commission\.(tiktok|shopee)\.(internal|freelance)\.tier_at$' then v = trunc(v) and v between 0 and 10000000
    when p_key ~ '^commission\.(tiktok|shopee)\.(internal|freelance)\.(in|out|out_high)$' then v = round(v, 2) and v between 0 and 50
    else false end
$$;
revoke all on function public._gl_setting_ok(text, numeric) from public, anon, authenticated;

create or replace function public.gl_settings_set(p_token text, p_key text, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; v numeric;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if jsonb_typeof(p_value) <> 'number' then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  v := (p_value #>> '{}')::numeric;
  if not public._gl_setting_ok(p_key, v) then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  insert into public.gl_settings (key, value, updated_by, updated_at) values (p_key, to_jsonb(v), u.username, now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- แอดมิน: บันทึกหลายค่าพร้อมกัน (ผิดค่าเดียว = ไม่บันทึกเลย)
create or replace function public.gl_settings_set_many(p_token text, p_values jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; k text; j jsonb;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if jsonb_typeof(p_values) <> 'object' then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  for k, j in select * from jsonb_each(p_values) loop
    if jsonb_typeof(j) <> 'number' or not public._gl_setting_ok(k, (j #>> '{}')::numeric) then
      return jsonb_build_object('ok', false, 'error', 'BAD_DATA', 'key', k);
    end if;
  end loop;
  insert into public.gl_settings (key, value, updated_by, updated_at)
  select key, to_jsonb((value #>> '{}')::numeric), u.username, now() from jsonb_each(p_values)
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

/* ---------- ประเภท MC (ไม่มี % รายคนแล้ว) ---------- */
update public.gl_mc_commission set rate_in = null, rate_out = null where rate_in is not null or rate_out is not null;
drop function if exists public.gl_commission_set_mc(text, text, text, numeric, numeric);
drop function if exists public._gl_mc_rate(text);

create or replace function public._gl_mc_type(p_host text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select mc_type from public.gl_mc_commission where host_id = p_host), 'INTERNAL')
$$;
revoke all on function public._gl_mc_type(text) from public, anon, authenticated;

-- แอดมิน: ตั้งประเภทให้ MC หลายคนพร้อมกัน
create or replace function public.gl_commission_set_type(p_token text, p_host_ids text[], p_type text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; n int;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_type not in ('INTERNAL', 'FREELANCE') or coalesce(array_length(p_host_ids, 1), 0) = 0 or array_length(p_host_ids, 1) > 500 then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  insert into public.gl_mc_commission (host_id, mc_type, updated_by, updated_at)
  select distinct trim(h), p_type, u.username, now() from unnest(p_host_ids) h where coalesce(trim(h), '') <> ''
  on conflict (host_id) do update set mc_type = excluded.mc_type, updated_by = excluded.updated_by, updated_at = now();
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'count', n);
end $$;

-- ค่าคอม: MC ได้ประเภทของตัวเอง + อัตราของประเภทนั้น · แอดมินได้ทุกอย่าง
create or replace function public.gl_commission_get(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; t text; other text;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role = 'ADMIN' then
    return jsonb_build_object('ok', true,
      'types', coalesce((select jsonb_agg(jsonb_build_object('host_id', host_id, 'mc_type', mc_type) order by host_id) from public.gl_mc_commission), '[]'::jsonb),
      'config', coalesce((select jsonb_object_agg(key, value) from public.gl_settings where key like 'commission.%'), '{}'::jsonb));
  end if;
  if u.host_id is null then return jsonb_build_object('ok', true, 'types', '[]'::jsonb, 'config', '{}'::jsonb); end if;
  t := public._gl_mc_type(u.host_id);
  other := case t when 'INTERNAL' then '.freelance.' else '.internal.' end;
  return jsonb_build_object('ok', true,
    'types', jsonb_build_array(jsonb_build_object('host_id', u.host_id, 'mc_type', t)),
    'config', coalesce((select jsonb_object_agg(key, value) from public.gl_settings where key like 'commission.%' and position(other in key) = 0), '{}'::jsonb));
end $$;

/* ---------- บันทึกผลไลฟ์: ค่าคอมพิเศษ ---------- */
alter table public.live_reports add column if not exists bonus_claim        boolean not null default false;  -- MC ขอ (ลงชื่อแทน slot ที่ยกเลิก)
alter table public.live_reports add column if not exists bonus_status       text check (bonus_status is null or bonus_status in ('PENDING', 'APPROVED', 'REJECTED'));
alter table public.live_reports add column if not exists bonus_by           text;
alter table public.live_reports add column if not exists bonus_at           timestamptz;
alter table public.live_reports add column if not exists commission_bonus   numeric(5,2);   -- % พิเศษที่นับในรอบนี้
alter table public.live_reports add column if not exists commission_mc_type text;           -- ประเภท MC ตอนคำนวณ

-- slot อยู่ในช่วงค่าคอมพิเศษทั้ง slot + แพลตฟอร์มมีค่าคอมพิเศษ
create or replace function public._gl_bonus_eligible(p_platform text, p_start text, p_end text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare s int; e int;
begin
  if public._gl_setting_num('commission.' || lower(p_platform) || '.bonus', 0) <= 0 then return false; end if;
  s := split_part(p_start, ':', 1)::int * 60 + split_part(p_start, ':', 2)::int;
  e := split_part(p_end, ':', 1)::int * 60 + split_part(p_end, ':', 2)::int;
  if e <= s then e := e + 1440; end if;
  return s >= public._gl_setting_int('commission.bonus_start', 480) and e <= public._gl_setting_int('commission.bonus_end', 1440);
end $$;
revoke all on function public._gl_bonus_eligible(text, text, text) from public, anon, authenticated;

-- คำนวณเมื่อบันทึกครั้งแรก · เมื่อยอด/คนไลฟ์/เวลา/แพลตฟอร์ม/สถานะ/การอนุมัติเปลี่ยน · หรือเมื่อค่าคอมว่าง (ใช้สั่งคำนวณใหม่)
create or replace function public._gl_report_commission()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_type text; v_in boolean; v_pre text; v_base numeric; v_bonus numeric;
begin
  if tg_op = 'UPDATE' and new.commission is not null
     and new.sales is not distinct from old.sales and new.live_host_id = old.live_host_id
     and new.start_time = old.start_time and new.end_time = old.end_time and new.platform = old.platform
     and new.status = old.status and new.bonus_status is not distinct from old.bonus_status then
    return new;
  end if;
  if new.sales is null or new.status not in ('DONE', 'PARTIAL', 'RELIVE') then
    new.commission := null; new.commission_rate := null; new.commission_in_hours := null; new.commission_bonus := null; new.commission_mc_type := null;
    return new;
  end if;
  v_type := public._gl_mc_type(new.live_host_id);
  v_pre := 'commission.' || lower(new.platform) || '.' || lower(v_type) || '.';
  v_in := public._gl_in_hours(new.start_time);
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

-- บันทึกผลไลฟ์ (จาก 013) + ค่าคอมพิเศษ: MC ขอ = รออนุมัติ · แอดมินบันทึกเอง = อนุมัติ · slot/แพลตฟอร์มที่ไม่มีสิทธิ์ = ไม่ขอ
create or replace function public.gl_report_save(p_token text, p_report jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  u public.gl_users; ex public.live_reports; v_owner text; st text; v_live text; saved public.live_reports;
  m1 int; m2 int; s1 numeric; s2 numeric; v_sales numeric; v_slot int; v_min int; v_grace int;
  v_claim boolean; v_bstatus text; v_bby text; v_bat timestamptz;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select * into ex from public.live_reports where schedule_id = p_report->>'schedule_id';
  v_owner := coalesce(ex.host_id, p_report->>'host_id');
  if not (u.role = 'ADMIN' or u.host_id = v_owner or (ex.schedule_id is not null and u.host_id = ex.live_host_id)) then
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;
  st := p_report->>'status';
  if st not in ('DONE', 'PARTIAL', 'RELIVE') then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;

  v_slot := (((split_part(p_report->>'end_time', ':', 1)::int * 60 + split_part(p_report->>'end_time', ':', 2)::int)
             - (split_part(p_report->>'start_time', ':', 1)::int * 60 + split_part(p_report->>'start_time', ':', 2)::int)) + 1440) % 1440;
  if v_slot = 0 then v_slot := 1440; end if;
  v_min := ceil(v_slot * public._gl_setting_int('report.min_per_2h', 110) / 120.0);
  v_grace := public._gl_setting_int('report.grace_min', 10);

  if st = 'RELIVE' then
    m1 := nullif(p_report->>'relive_min1', '')::int; m2 := nullif(p_report->>'relive_min2', '')::int;
    s1 := nullif(p_report->>'relive_sales1', '')::numeric; s2 := nullif(p_report->>'relive_sales2', '')::numeric;
    if coalesce(m1, 0) <= 0 or coalesce(m2, 0) <= 0 or m1 + m2 > v_slot + 2 * v_grace then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
    if s1 is null or s2 is null then return jsonb_build_object('ok', false, 'error', 'NO_SALES'); end if;
    if m1 + m2 < v_min and coalesce(trim(p_report->>'note'), '') = '' then return jsonb_build_object('ok', false, 'error', 'NO_NOTE'); end if;
    v_sales := s1 + s2;
  else
    if (p_report->>'sales') is null then return jsonb_build_object('ok', false, 'error', 'NO_SALES'); end if;
    if st = 'PARTIAL' and coalesce(trim(p_report->>'note'), '') = '' then return jsonb_build_object('ok', false, 'error', 'NO_NOTE'); end if;
    v_sales := (p_report->>'sales')::numeric;
  end if;
  v_live := coalesce(nullif(p_report->>'live_host_id', ''), ex.live_host_id, v_owner);

  v_claim := coalesce((p_report->>'bonus_claim')::boolean, false)
             and public._gl_bonus_eligible(p_report->>'platform', p_report->>'start_time', p_report->>'end_time');
  if not v_claim then
    v_bstatus := null; v_bby := null; v_bat := null;
  elsif u.role = 'ADMIN' then
    if ex.bonus_status = 'APPROVED' then v_bstatus := ex.bonus_status; v_bby := ex.bonus_by; v_bat := ex.bonus_at;
    else v_bstatus := 'APPROVED'; v_bby := u.username; v_bat := now(); end if;
  elsif coalesce(ex.bonus_claim, false) then
    v_bstatus := coalesce(ex.bonus_status, 'PENDING'); v_bby := ex.bonus_by; v_bat := ex.bonus_at;   -- ขอไว้แล้ว คงสถานะเดิม
  else
    v_bstatus := 'PENDING'; v_bby := null; v_bat := null;
  end if;

  insert into public.live_reports as t (
    schedule_id, platform, shop_id, shop_name, date, start_time, end_time, host_id, host_name,
    status, live_host_id, live_host_name, actual_start, actual_end, sales, note, recorded_by, recorded_by_name,
    relive_min1, relive_min2, relive_sales1, relive_sales2, bonus_claim, bonus_status, bonus_by, bonus_at)
  values (
    p_report->>'schedule_id', p_report->>'platform', p_report->>'shop_id', p_report->>'shop_name', (p_report->>'date')::date,
    p_report->>'start_time', p_report->>'end_time', v_owner, coalesce(ex.host_name, p_report->>'host_name'),
    st, v_live, coalesce(nullif(p_report->>'live_host_name', ''), v_live),
    case when st = 'PARTIAL' then p_report->>'actual_start' end, case when st = 'PARTIAL' then p_report->>'actual_end' end,
    v_sales, left(coalesce(trim(p_report->>'note'), ''), 500), coalesce(u.host_id, u.username), u.display_name,
    case when st = 'RELIVE' then m1 end, case when st = 'RELIVE' then m2 end, case when st = 'RELIVE' then s1 end, case when st = 'RELIVE' then s2 end,
    v_claim, v_bstatus, v_bby, v_bat)
  on conflict (schedule_id) do update set
    status = excluded.status, live_host_id = excluded.live_host_id, live_host_name = excluded.live_host_name,
    actual_start = excluded.actual_start, actual_end = excluded.actual_end, sales = excluded.sales, note = excluded.note,
    relive_min1 = excluded.relive_min1, relive_min2 = excluded.relive_min2, relive_sales1 = excluded.relive_sales1, relive_sales2 = excluded.relive_sales2,
    bonus_claim = excluded.bonus_claim, bonus_status = excluded.bonus_status, bonus_by = excluded.bonus_by, bonus_at = excluded.bonus_at,
    recorded_by = excluded.recorded_by, recorded_by_name = excluded.recorded_by_name, updated_at = now()
  returning * into saved;

  insert into public.live_report_log (schedule_id, action, data, by_host) values (saved.schedule_id, 'save', to_jsonb(saved), u.username);
  return jsonb_build_object('ok', true, 'report', to_jsonb(saved));
end $$;

-- แอดมิน: อนุมัติ / ไม่อนุมัติค่าคอมพิเศษ
create or replace function public.gl_report_bonus(p_token text, p_schedule_id text, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; saved public.live_reports;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  update public.live_reports
     set bonus_status = case when p_approve then 'APPROVED' else 'REJECTED' end, bonus_by = u.username, bonus_at = now(), updated_at = now()
   where schedule_id = p_schedule_id and bonus_claim
  returning * into saved;
  if saved.schedule_id is null then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  insert into public.live_report_log (schedule_id, action, data, by_host)
  values (saved.schedule_id, case when p_approve then 'bonus_approve' else 'bonus_reject' end, to_jsonb(saved), u.username);
  return jsonb_build_object('ok', true, 'report', to_jsonb(saved));
end $$;

-- แอดมิน: คำนวณค่าคอมใหม่ตั้งแต่วันที่ (ใช้หลังแก้อัตรา / ตั้งประเภท MC)
create or replace function public.gl_commission_recalc(p_token text, p_from date)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; n int;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_from is null then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  update public.live_reports set commission = null where date >= p_from and sales is not null;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'count', n);
end $$;

-- อ่านบันทึก: ยอดขาย + ค่าคอม เห็นเฉพาะแอดมิน และคนที่ไลฟ์รอบนั้น
create or replace function public.gl_reports(p_token text, p_from date)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'rows', coalesce((
    select jsonb_agg(case when u.role = 'ADMIN' or r.live_host_id = u.host_id then to_jsonb(r)
                          else to_jsonb(r) || jsonb_build_object('sales', null, 'relive_sales1', null, 'relive_sales2', null,
                                                                 'commission', null, 'commission_rate', null, 'commission_in_hours', null,
                                                                 'commission_bonus', null, 'commission_mc_type', null) end
           order by r.date, r.schedule_id)
      from public.live_reports r where r.date >= p_from), '[]'::jsonb));
end $$;

do $$
declare f text;
begin
  foreach f in array array['gl_settings_set(text,text,jsonb)', 'gl_settings_set_many(text,jsonb)', 'gl_commission_set_type(text,text[],text)',
                           'gl_commission_get(text)', 'gl_report_save(text,jsonb)', 'gl_report_bonus(text,text,boolean)',
                           'gl_commission_recalc(text,date)', 'gl_reports(text,date)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
