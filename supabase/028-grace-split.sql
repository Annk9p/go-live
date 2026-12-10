-- GO LIVE · ขั้นที่ 28: แยกเวลา "ขึ้นไลฟ์ก่อนเวลา" กับ "ลงไลฟ์ช้ากว่าเวลา" (เดิมใช้ค่าเดียว report.grace_min)
-- ต้องรัน 018 ก่อน · วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- - คีย์ใหม่ report.grace_start_min (ขึ้นไลฟ์ก่อนเวลาได้ไม่เกิน) และ report.grace_end_min (ลงไลฟ์ช้ากว่าเวลาได้ไม่เกิน) · 0–30 นาที
-- - ค่าตั้งต้นของทั้งสอง = ค่า report.grace_min ปัจจุบัน → ผลเหมือนเดิมทุกอย่างจนกว่าแอดมินจะแก้
-- - report.grace_min ยังเก็บไว้ (ไม่ลบ) · ถ้าไม่มีคีย์ใหม่ ระบบใช้ค่าเดิม
-- - สร้างใหม่ทับ: _gl_setting_ok (016 · เพิ่มคีย์ใหม่) และ gl_report_save (018 · เปลี่ยนเฉพาะเพดานรวม 2 รอบของรีไลฟ์
--   จาก slot + 2 × grace เป็น slot + ขึ้นก่อน + ลงช้า · ที่เหลือเหมือนเดิมทุกบรรทัด)

insert into public.gl_settings (key, value)
select k, coalesce((select value from public.gl_settings where key = 'report.grace_min'), '10'::jsonb)
  from unnest(array['report.grace_start_min', 'report.grace_end_min']) as k
on conflict (key) do nothing;

create or replace function public._gl_setting_ok(p_key text, v numeric)
returns boolean language sql immutable as $$
  select case
    when p_key = 'report.min_per_2h' then v = trunc(v) and v between 30 and 120
    when p_key = 'report.grace_min' then v = trunc(v) and v between 0 and 30
    when p_key in ('report.grace_start_min', 'report.grace_end_min') then v = trunc(v) and v between 0 and 30
    when p_key = 'commission.bonus_start' then v = trunc(v) and v between 0 and 1439
    when p_key = 'commission.bonus_end' then v = trunc(v) and v between 1 and 1440
    when p_key ~ '^commission\.(tiktok|shopee)\.bonus$' then v = round(v, 2) and v between 0 and 10
    when p_key ~ '^commission\.(tiktok|shopee)\.(internal|freelance)\.tier_at$' then v = trunc(v) and v between 0 and 10000000
    when p_key ~ '^commission\.(tiktok|shopee)\.(internal|freelance)\.(in|out|out_high)$' then v = round(v, 2) and v between 0 and 50
    else false end
$$;
revoke all on function public._gl_setting_ok(text, numeric) from public, anon, authenticated;

create or replace function public.gl_report_save(p_token text, p_report jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  u public.gl_users; ex public.live_reports; v_owner text; st text; v_live text; saved public.live_reports;
  m1 int; m2 int; s1 numeric; s2 numeric; v_sales numeric; v_slot int; v_min int; v_gs int; v_ge int;
  v_claim boolean; v_bstatus text; v_bby text; v_bat timestamptz;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select * into ex from public.live_reports where schedule_id = p_report->>'schedule_id';
  v_owner := coalesce(ex.host_id, p_report->>'host_id');
  if not (u.role = 'ADMIN' or u.host_id = v_owner or (ex.schedule_id is not null and u.host_id = ex.live_host_id)
          or exists (select 1 from public.gl_slot_actions a where a.schedule_id = p_report->>'schedule_id'
                       and public._gl_slot_cover(a) = u.host_id)) then   -- 017/018: คนแทนที่รับแล้ว หรือคนจอง Slot ว่าง บันทึกผลได้
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;
  st := p_report->>'status';
  if st not in ('DONE', 'PARTIAL', 'RELIVE') then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;

  v_slot := (((split_part(p_report->>'end_time', ':', 1)::int * 60 + split_part(p_report->>'end_time', ':', 2)::int)
             - (split_part(p_report->>'start_time', ':', 1)::int * 60 + split_part(p_report->>'start_time', ':', 2)::int)) + 1440) % 1440;
  if v_slot = 0 then v_slot := 1440; end if;
  v_min := ceil(v_slot * public._gl_setting_int('report.min_per_2h', 110) / 120.0);
  -- 028: ขึ้นก่อนเวลา / ลงช้ากว่าเวลา แยกกัน (ไม่มีคีย์ใหม่ = ใช้ report.grace_min เดิม)
  v_gs := public._gl_setting_int('report.grace_start_min', public._gl_setting_int('report.grace_min', 10));
  v_ge := public._gl_setting_int('report.grace_end_min', public._gl_setting_int('report.grace_min', 10));

  if st = 'RELIVE' then
    m1 := nullif(p_report->>'relive_min1', '')::int; m2 := nullif(p_report->>'relive_min2', '')::int;
    s1 := nullif(p_report->>'relive_sales1', '')::numeric; s2 := nullif(p_report->>'relive_sales2', '')::numeric;
    if coalesce(m1, 0) <= 0 or coalesce(m2, 0) <= 0 or m1 + m2 > v_slot + v_gs + v_ge then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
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

revoke all on function public.gl_report_save(text, jsonb) from public;
grant execute on function public.gl_report_save(text, jsonb) to anon, authenticated;
