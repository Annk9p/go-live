-- 029: ค่าคอม "ในเวลางาน" นับเฉพาะ MC ใน
-- - MC นอก (FREELANCE) = นอกเวลาทุกรอบ (ใช้อัตรานอกเวลา / ขั้นยอดขายของ MC นอก)
-- - MC ใน: เหมือนเดิม — วันที่ไม่ใช่วันทำงานของคนนั้น (เช่น ส.–อา. ของคนที่ทำ จ–ศ) และวันหยุดพิเศษ = นอกเวลาทั้งวัน
-- - สร้างใหม่ทับของ 019: _gl_in_work_hours (เพิ่มบรรทัดเช็กประเภท MC บรรทัดเดียว ที่เหลือเหมือนเดิม)
-- - ไม่แก้ตาราง ไม่แก้ข้อมูลเดิม · ผลบันทึกเก่ายังเป็นค่าเดิมจนกว่าจะกด "คำนวณค่าคอมใหม่" ในหน้าตั้งค่า
-- รันซ้ำได้

create or replace function public._gl_in_work_hours(p_host text, p_date date, p_start text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare d text := 'MON_FRI'; a int := 480; b int := 960; dow int; t int;
begin
  -- นับ "ในเวลา" เฉพาะ MC ใน · MC นอก = นอกเวลาทุกรอบ (ใหม่ใน 029)
  if public._gl_mc_type(p_host) <> 'INTERNAL' then return false; end if;
  select work_days, work_start, work_end into d, a, b from public.gl_mc_commission where host_id = p_host;
  if not found then d := 'MON_FRI'; a := 480; b := 960; end if;
  dow := extract(isodow from p_date)::int;   -- 1 = จันทร์ … 7 = อาทิตย์
  if dow > (case d when 'MON_SAT' then 6 else 5 end) then return false; end if;
  if exists (select 1 from public.gl_holidays h
              where p_date between h.date_from and h.date_to
                and (cardinality(h.host_ids) = 0 or p_host = any(h.host_ids))) then
    return false;
  end if;
  t := split_part(p_start, ':', 1)::int * 60 + split_part(p_start, ':', 2)::int;
  return t >= a and t < b;
end $$;
revoke all on function public._gl_in_work_hours(text, date, text) from public, anon, authenticated;
