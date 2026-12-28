-- GO LIVE · ขั้นที่ 37: กติกาค่าคอมรายร้าน (ขั้นต่ำต่อไลฟ์ + ขั้นยอดแบบแยกส่วน)
-- ใช้แทน 037-commission-min.sql · ถ้ารันไฟล์เดิมไปแล้ว รันไฟล์นี้ทับได้เลย
-- ต้องรัน 036 มาก่อน · วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- 1) ค่าคอมขั้นต่ำต่อไลฟ์
-- - ไลฟ์จริงถึง 110 นาที (1 ชม. 50 นาที) → ได้ค่าคอมอย่างน้อย 150 บาท · ยอด × % ได้มากกว่า = จ่ายตาม %
-- - ไลฟ์ไม่ถึง 110 นาที → ยอด × % ตามเดิม
-- - ใช้ทุกร้านทั้ง Shopee และ TikTok ยกเว้น EloopTH · แอดมินแก้ได้รายร้านในหน้าตั้งค่า
-- - ใช้กับรอบนอกเวลา (MC นอก ทุกรอบ + MC ใน นอกเวลา) · รอบในเวลาของ MC ใน เปิดเพิ่มได้ในหน้าตั้งค่า
-- 2) TikTok EloopTH: ยอดถึงขั้น (20,000) แล้ว อัตราขั้นสูง (4%) ใช้เฉพาะส่วนที่เกิน
-- - เช่น ยอด 25,000 = 20,000 × 3% + 5,000 × 4% = 800 บาท (เดิม 25,000 × 4% = 1,000)
-- - ร้านอื่นยังใช้ 4% ทั้งยอดเหมือนเดิม · แอดมินเลือกรายร้านได้ในหน้าตั้งค่า
--
-- - ตัวเลขอัตรา % ยอดขั้น และค่าคอมพิเศษเดิมไม่เปลี่ยน
-- - รอบที่บันทึกไว้แล้วไม่เปลี่ยนเอง จนกว่าแอดมินกด "คำนวณค่าคอมใหม่"
-- ย้อนกลับ: 037-rollback.sql

/* ---------- ค่าเริ่มต้น (ไม่ทับค่าที่แอดมินตั้งไว้แล้ว) ---------- */
insert into public.gl_settings (key, value) values
  ('commission.min.baht', '150'), ('commission.min.minutes', '110'), ('commission.min.in_hours', '0'),
  ('commission.min.shop.shp_shopee_eloopth', '0'), ('commission.min.shop.shp_tiktok_eloopth', '0'),
  ('commission.split.shop.shp_tiktok_eloopth', '1')
on conflict (key) do nothing;

/* ---------- ค่าที่แอดมินบันทึกได้: เหมือน 028 + กติการายร้าน ---------- */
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
    when p_key = 'commission.min.minutes' then v = trunc(v) and v between 1 and 1440
    when p_key = 'commission.min.in_hours' or p_key ~ '^commission\.split\.shop\.shp_(tiktok|shopee)_\S{1,80}$' then v in (0, 1)
    when p_key = 'commission.min.baht' or p_key ~ '^commission\.min\.shop\.shp_(tiktok|shopee)_\S{1,80}$' then v = trunc(v) and v between 0 and 100000
    else false end
$$;

/* ---------- นาทีที่ไลฟ์จริง: ครบเวลา = ความยาวรอบ · ไม่ครบ = เวลาจริง · รีไลฟ์ = รอบ 1 + รอบ 2 ---------- */
create or replace function public._gl_lived_minutes(p_status text, p_start text, p_end text, p_astart text, p_aend text, p_m1 int, p_m2 int)
returns int language plpgsql immutable set search_path = public as $$
declare a text := p_start; b text := p_end; n int;
begin
  if p_status = 'RELIVE' then return coalesce(p_m1, 0) + coalesce(p_m2, 0); end if;
  if p_status = 'PARTIAL' then a := p_astart; b := p_aend; elsif p_status <> 'DONE' then return 0; end if;
  if coalesce(a, '') = '' or coalesce(b, '') = '' then return 0; end if;
  n := (split_part(b, ':', 1)::int * 60 + split_part(b, ':', 2)::int) - (split_part(a, ':', 1)::int * 60 + split_part(a, ':', 2)::int);
  return case when n <= 0 then n + 1440 else n end;   -- ข้ามเที่ยงคืน
end $$;
revoke all on function public._gl_lived_minutes(text, text, text, text, text, int, int) from public, anon, authenticated;

/* ---------- คำนวณค่าคอม: เหมือน 016 ทุกอย่าง + แยกส่วนขั้นยอด + ขั้นต่ำต่อไลฟ์ ---------- */
create or replace function public._gl_report_commission()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_type text; v_in boolean; v_pre text; v_base numeric; v_bonus numeric; v_amt numeric; v_min numeric := 0; v_mins int; v_at numeric := 0;
begin
  if tg_op = 'UPDATE' and new.commission is not null
     and new.sales is not distinct from old.sales and new.live_host_id = old.live_host_id
     and new.date = old.date and new.start_time = old.start_time and new.end_time = old.end_time and new.platform = old.platform
     and new.status = old.status and new.bonus_status is not distinct from old.bonus_status
     -- 037: ร้านและเวลาไลฟ์จริงมีผลกับขั้นต่ำ
     and new.shop_id = old.shop_id and new.actual_start is not distinct from old.actual_start and new.actual_end is not distinct from old.actual_end
     and new.relive_min1 is not distinct from old.relive_min1 and new.relive_min2 is not distinct from old.relive_min2 then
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
    -- 037: ร้านที่คิดแบบแยกส่วน
    if public._gl_setting_num('commission.split.shop.' || new.shop_id, 0) = 1 then v_at := public._gl_setting_num(v_pre || 'tier_at', 0); end if;
  else
    v_base := public._gl_setting_num(v_pre || 'out', 3);
  end if;
  v_bonus := case when new.bonus_status = 'APPROVED' and public._gl_bonus_eligible(new.platform, new.start_time, new.end_time)
                  then public._gl_setting_num('commission.' || lower(new.platform) || '.bonus', 0) else 0 end;
  new.commission_mc_type := v_type;
  new.commission_in_hours := v_in;
  new.commission_bonus := v_bonus;
  new.commission_rate := v_base + v_bonus;
  if v_at > 0 then   -- ส่วนแรกใช้อัตรานอกเวลา · เฉพาะส่วนที่เกินใช้อัตราขั้นสูง
    v_amt := round((v_at * public._gl_setting_num(v_pre || 'out', 3) + (new.sales - v_at) * v_base + new.sales * v_bonus) / 100, 2);
  else
    v_amt := round(new.sales * (v_base + v_bonus) / 100, 2);
  end if;
  -- 037: ขั้นต่ำต่อไลฟ์ของร้าน — เฉพาะเมื่อไลฟ์จริงถึงเวลาที่กำหนด
  v_mins := public._gl_lived_minutes(new.status, new.start_time, new.end_time, new.actual_start, new.actual_end, new.relive_min1, new.relive_min2);
  if v_mins >= public._gl_setting_num('commission.min.minutes', 110)
     and (not v_in or public._gl_setting_num('commission.min.in_hours', 0) = 1) then
    v_min := public._gl_setting_num('commission.min.shop.' || new.shop_id, public._gl_setting_num('commission.min.baht', 0));
  end if;
  new.commission := greatest(v_amt, v_min);
  return new;
end $$;
revoke all on function public._gl_report_commission() from public, anon, authenticated;
revoke all on function public._gl_setting_ok(text, numeric) from public, anon, authenticated;
