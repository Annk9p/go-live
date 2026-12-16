-- GO LIVE · ขั้นที่ 32: ยอดขายที่ MC กรอก = ข้อมูลส่วนตัวของ MC (อนุมัติ 2026-12-16 "แอดมินไม่เห็นยอดที่ MC กรอก")
-- ต้องรัน 028 ก่อน · วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- - ยอดขาย / ยอดรีไลฟ์ / จำนวนเงินค่าคอม ของแต่ละรอบ ส่งให้เฉพาะคนที่ไลฟ์รอบนั้น (live_host_id) เท่านั้น
--   แอดมินไม่ได้รับตัวเลขเหล่านี้อีก (ยกเว้นรอบที่แอดมินไลฟ์เอง) · MC คนอื่นไม่ได้รับเหมือนเดิม
--   สถานะรอบ ในเวลา/นอกเวลา อัตรา ประเภท MC และสถานะค่าคอมพิเศษ ยังส่งให้แอดมินตามเดิม
-- - แอดมินแก้ผลไลฟ์ได้เหมือนเดิม แต่ไม่ต้องกรอกยอด: ไม่ส่งยอดมา = คงยอดเดิมที่ MC กรอกไว้ (ไม่เขียนทับ ไม่ลบ)
-- - ไม่แก้สูตรค่าคอม ไม่แตะข้อมูลในตาราง (ยอดยังเก็บอยู่ครบ MC ยังเห็นของตัวเอง) · คำนวณค่าคอมยังทำงานเหมือนเดิม
-- - ฟังก์ชันเก่าจากระบบ PIN (gl_my_sales): แอดมินได้เฉพาะยอดของตัวเอง

begin;

-- ผลไลฟ์ 1 แถวในมุมมองของผู้ใช้ — ซ่อนตัวเลขยอด/ค่าคอม ถ้าไม่ใช่คนที่ไลฟ์รอบนั้น
create or replace function public._gl_report_view(r public.live_reports, u public.gl_users)
returns jsonb language sql stable as $$
  select case
    when u.host_id is not null and r.live_host_id = u.host_id then to_jsonb(r)
    when u.role = 'ADMIN' then to_jsonb(r) || jsonb_build_object('sales', null, 'relive_sales1', null, 'relive_sales2', null, 'commission', null)
    else to_jsonb(r) || jsonb_build_object('sales', null, 'relive_sales1', null, 'relive_sales2', null,
                                           'commission', null, 'commission_rate', null, 'commission_in_hours', null,
                                           'commission_bonus', null, 'commission_mc_type', null)
  end;
$$;
revoke all on function public._gl_report_view(public.live_reports, public.gl_users) from public, anon, authenticated;

create or replace function public.gl_reports(p_token text, p_from date)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'rows', coalesce((
    select jsonb_agg(public._gl_report_view(r, u) order by r.date, r.schedule_id)
      from public.live_reports r where r.date >= p_from), '[]'::jsonb));
end $$;

-- เหมือน 028 ทุกข้อ ยกเว้น: (1) แอดมินที่ไม่ได้ไลฟ์รอบนี้ไม่ต้องส่งยอด — ไม่ส่ง = คงยอดเดิม (2) ผลที่ส่งกลับซ่อนยอดตามสิทธิ์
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
  return jsonb_build_object('ok', true, 'report', public._gl_report_view(saved, u));
end $$;

-- อนุมัติ/ไม่อนุมัติค่าคอมพิเศษ: เหมือนเดิม แต่ผลที่ส่งกลับซ่อนยอด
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
  return jsonb_build_object('ok', true, 'report', public._gl_report_view(saved, u));
end $$;

-- ระบบ PIN เดิม (แอปไม่ได้ใช้แล้ว แต่ยังเรียกได้): ทุกคนรวมแอดมินได้เฉพาะยอดของตัวเอง
create or replace function public.gl_my_sales(p_host text, p_pin text, p_from date)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare a jsonb;
begin
  a := public._gl_auth(p_host, p_pin);
  if not (a->>'ok')::boolean then return a; end if;
  return jsonb_build_object('ok', true, 'is_admin', (a->>'is_admin')::boolean, 'rows', coalesce((
    select jsonb_agg(jsonb_build_object('schedule_id', schedule_id, 'sales', sales))
      from public.live_reports
     where date >= p_from and sales is not null and live_host_id = p_host
  ), '[]'::jsonb));
end $$;

revoke all on function public.gl_reports(text, date) from public;
grant execute on function public.gl_reports(text, date) to anon, authenticated;
revoke all on function public.gl_report_save(text, jsonb) from public;
grant execute on function public.gl_report_save(text, jsonb) to anon, authenticated;
revoke all on function public.gl_report_bonus(text, text, boolean) from public;
grant execute on function public.gl_report_bonus(text, text, boolean) to anon, authenticated;
revoke all on function public.gl_my_sales(text, text, date) from public;
grant execute on function public.gl_my_sales(text, text, date) to anon, authenticated;

commit;
