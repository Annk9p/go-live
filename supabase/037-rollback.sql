-- GO LIVE · ย้อนกลับขั้นที่ 37 (เลิกใช้กติกาค่าคอมรายร้าน: ขั้นต่ำต่อไลฟ์ + แยกส่วนขั้นยอด)
-- วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run
-- รอบที่คิดไปแล้วไม่เปลี่ยนเอง จนกว่าแอดมินกด "คำนวณค่าคอมใหม่"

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
revoke all on function public._gl_setting_ok(text, numeric) from public, anon, authenticated;

drop function if exists public._gl_lived_minutes(text, text, text, text, text, int, int);
delete from public.gl_settings where key like 'commission.min.%' or key like 'commission.split.%';
