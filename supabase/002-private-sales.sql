-- GO LIVE · ขั้นที่ 2: ยอดขายเป็นข้อมูลส่วนตัว
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่แตะ PIN และไม่ลบข้อมูล)
--
-- หลังรันไฟล์นี้
-- - ทุกคนเห็นสถานะของรอบ (ไลฟ์ครบ / ไม่ครบ / ยกเลิก / ส่งต่อ) และหมายเหตุ แต่ "ไม่เห็นยอดขาย"
-- - ยอดขายอ่านได้ผ่าน gl_my_sales ที่ต้องใส่ PIN: Host เห็นเฉพาะรอบที่ตัวเองไลฟ์ · แอดมินเห็นทั้งหมด

/* ---------- ปิดการอ่านตารางตรง (เดิมอ่านได้ทุกคอลัมน์รวมยอดขาย) ---------- */
drop policy if exists "anyone can read reports" on public.live_reports;
revoke all on public.live_reports from anon, authenticated;

/* ---------- รายการบันทึกแบบไม่มียอดขาย (สำหรับทุกคน) ---------- */
create or replace function public.gl_public_reports(p_from date)
returns setof public.live_reports
language sql stable security definer set search_path = public as $$
  select schedule_id, platform, shop_id, shop_name, date, start_time, end_time, host_id, host_name,
         status, live_host_id, live_host_name, actual_start, actual_end,
         null::numeric(14,2) as sales,
         note, recorded_by, recorded_by_name, created_at, updated_at
    from public.live_reports
   where date >= p_from
   order by date, schedule_id;
$$;

/* ---------- ยอดขายของฉัน (ต้องใส่ PIN) ----------
   Host: เฉพาะรอบที่ตัวเองเป็นคนไลฟ์จริง (รอบที่ส่งต่อให้คนอื่น ยอดเป็นของคนที่ไลฟ์แทน)
   แอดมิน: ทุกรอบ */
create or replace function public.gl_my_sales(p_host text, p_pin text, p_from date)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare a jsonb; adm boolean;
begin
  a := public._gl_auth(p_host, p_pin);
  if not (a->>'ok')::boolean then return a; end if;
  adm := (a->>'is_admin')::boolean;
  return jsonb_build_object('ok', true, 'is_admin', adm, 'rows', coalesce((
    select jsonb_agg(jsonb_build_object('schedule_id', schedule_id, 'sales', sales))
      from public.live_reports
     where date >= p_from and sales is not null and (adm or live_host_id = p_host)
  ), '[]'::jsonb));
end $$;

revoke all on function public.gl_public_reports(date) from public;
revoke all on function public.gl_my_sales(text, text, date) from public;
grant execute on function public.gl_public_reports(date) to anon, authenticated;
grant execute on function public.gl_my_sales(text, text, date) to anon, authenticated;
