-- GO LIVE · ขั้นที่ 13: บันทึกหลังจบไลฟ์ — ไลฟ์ครบเวลา / ไม่ครบเวลา / รีไลฟ์ + ค่าตั้งค่าที่แอดมินกำหนด
-- อนุมัติโดยเจ้าของระบบ 2026-12-08
-- วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูลเดิม · บันทึกเก่าใช้ได้เหมือนเดิม)
--
-- กติกา
-- - เวลาขั้นต่ำต่อรอบ = report.min_per_2h นาที ต่อทุก 2 ชม. ของ slot (ค่าเริ่มต้น 110 = 1:50 · slot 4 ชม. → 3:40)
-- - ขึ้นไลฟ์ก่อนเวลา / ลงช้ากว่าเวลาได้ไม่เกิน report.grace_min นาที (ค่าเริ่มต้น 10) และนับเวลาส่วนนั้นรวมด้วย
-- - ไลฟ์ครบเวลา: ไม่ต้องกรอกเวลา
-- - ไลฟ์ไม่ครบเวลา: กรอกเวลาเริ่ม–จบจริง + เหตุผล
-- - รีไลฟ์ (2 รอบใน 1 slot): กรอกนาที + ยอดขายของแต่ละรอบ · sales = ยอดรอบ 1 + รอบ 2
--   รวม 2 รอบไม่ถึงขั้นต่ำ → ต้องใส่เหตุผล

/* ---------- ค่าตั้งค่ากลาง (แอดมินแก้ได้ · ทุกคนอ่านได้) ---------- */
create table if not exists public.gl_settings (
  key        text primary key,
  value      jsonb not null,
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.gl_settings enable row level security;
revoke all on public.gl_settings from anon, authenticated;
insert into public.gl_settings (key, value) values
  ('report.min_per_2h', '110'::jsonb),
  ('report.grace_min', '10'::jsonb)
on conflict (key) do nothing;

create or replace function public._gl_setting_int(p_key text, p_default int)
returns int language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::int from public.gl_settings where key = p_key), p_default)
$$;
revoke all on function public._gl_setting_int(text, int) from public, anon, authenticated;

create or replace function public.gl_settings_get(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'settings', coalesce((select jsonb_object_agg(key, value) from public.gl_settings), '{}'::jsonb));
end $$;

-- แอดมินเท่านั้น · รับเฉพาะคีย์ที่รู้จักและค่าอยู่ในช่วงที่สมเหตุสมผล
create or replace function public.gl_settings_set(p_token text, p_key text, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; v int;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if jsonb_typeof(p_value) <> 'number' then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  v := (p_value #>> '{}')::numeric::int;
  if not ((p_key = 'report.min_per_2h' and v between 30 and 120) or (p_key = 'report.grace_min' and v between 0 and 30)) then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  insert into public.gl_settings (key, value, updated_by, updated_at) values (p_key, to_jsonb(v), u.username, now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

/* ---------- บันทึกผลไลฟ์: เพิ่มรีไลฟ์ ---------- */
drop function if exists public.gl_public_reports(date);  -- ฟังก์ชันเก่าจาก 002 (003 ลบไปแล้ว) กันไว้ไม่ให้คืนคอลัมน์ยอดรอบรีไลฟ์
alter table public.live_reports add column if not exists relive_min1   int check (relive_min1 is null or relive_min1 > 0);
alter table public.live_reports add column if not exists relive_min2   int check (relive_min2 is null or relive_min2 > 0);
alter table public.live_reports add column if not exists relive_sales1 numeric(14,2) check (relive_sales1 is null or relive_sales1 >= 0);
alter table public.live_reports add column if not exists relive_sales2 numeric(14,2) check (relive_sales2 is null or relive_sales2 >= 0);
alter table public.live_reports drop constraint if exists live_reports_status_check;
alter table public.live_reports add constraint live_reports_status_check check (status in ('DONE', 'PARTIAL', 'RELIVE', 'CANCELLED', 'HANDOVER'));

-- อ่านบันทึก: ยอดขาย (รวมยอดแยกรอบของรีไลฟ์) เห็นเฉพาะแอดมิน และคนที่ไลฟ์รอบนั้น
create or replace function public.gl_reports(p_token text, p_from date)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'rows', coalesce((
    select jsonb_agg(case when u.role = 'ADMIN' or r.live_host_id = u.host_id then to_jsonb(r)
                          else to_jsonb(r) || jsonb_build_object('sales', null, 'relive_sales1', null, 'relive_sales2', null) end
           order by r.date, r.schedule_id)
      from public.live_reports r where r.date >= p_from), '[]'::jsonb));
end $$;

create or replace function public.gl_report_save(p_token text, p_report jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  u public.gl_users; ex public.live_reports; v_owner text; st text; v_live text; saved public.live_reports;
  m1 int; m2 int; s1 numeric; s2 numeric; v_sales numeric; v_slot int; v_min int; v_grace int;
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

  insert into public.live_reports as t (
    schedule_id, platform, shop_id, shop_name, date, start_time, end_time, host_id, host_name,
    status, live_host_id, live_host_name, actual_start, actual_end, sales, note, recorded_by, recorded_by_name,
    relive_min1, relive_min2, relive_sales1, relive_sales2)
  values (
    p_report->>'schedule_id', p_report->>'platform', p_report->>'shop_id', p_report->>'shop_name', (p_report->>'date')::date,
    p_report->>'start_time', p_report->>'end_time', v_owner, coalesce(ex.host_name, p_report->>'host_name'),
    st, v_live, coalesce(nullif(p_report->>'live_host_name', ''), v_live),
    case when st = 'PARTIAL' then p_report->>'actual_start' end, case when st = 'PARTIAL' then p_report->>'actual_end' end,
    v_sales, left(coalesce(trim(p_report->>'note'), ''), 500), coalesce(u.host_id, u.username), u.display_name,
    case when st = 'RELIVE' then m1 end, case when st = 'RELIVE' then m2 end, case when st = 'RELIVE' then s1 end, case when st = 'RELIVE' then s2 end)
  on conflict (schedule_id) do update set
    status = excluded.status, live_host_id = excluded.live_host_id, live_host_name = excluded.live_host_name,
    actual_start = excluded.actual_start, actual_end = excluded.actual_end, sales = excluded.sales, note = excluded.note,
    relive_min1 = excluded.relive_min1, relive_min2 = excluded.relive_min2, relive_sales1 = excluded.relive_sales1, relive_sales2 = excluded.relive_sales2,
    recorded_by = excluded.recorded_by, recorded_by_name = excluded.recorded_by_name, updated_at = now()
  returning * into saved;

  insert into public.live_report_log (schedule_id, action, data, by_host) values (saved.schedule_id, 'save', to_jsonb(saved), u.username);
  return jsonb_build_object('ok', true, 'report', to_jsonb(saved));
end $$;

do $$
declare f text;
begin
  foreach f in array array['gl_settings_get(text)', 'gl_settings_set(text,text,jsonb)', 'gl_reports(text,date)', 'gl_report_save(text,jsonb)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
