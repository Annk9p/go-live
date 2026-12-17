-- 035: แก้ "บันทึกผลไลฟ์ไม่ได้ · ฐานข้อมูลยังไม่ได้ติดตั้งฟีเจอร์นี้"
--
-- สาเหตุ: ฐานข้อมูลจริงไม่มีฟังก์ชัน _gl_report_view (ส่วนหนึ่งของ 032 ที่ไม่ได้ติดตั้ง)
--   แต่ gl_report_save / gl_report_bonus รุ่นปัจจุบัน (033, 034) เรียกใช้ → บันทึกผลไลฟ์ล้มทุกครั้ง
--   และ gl_reports ยังเป็นรุ่นก่อน 032 ที่ส่งยอดขาย/ค่าคอมของ MC ให้แอดมินทุกคน
--
-- ไฟล์นี้ติดตั้งเฉพาะ 2 ส่วนที่ขาด (เหมือน 032 ทุกบรรทัด):
--   1. _gl_report_view — ซ่อนยอด/ค่าคอม ถ้าไม่ใช่คนที่ไลฟ์รอบนั้น (แอดมินที่ไม่ได้ไลฟ์ไม่เห็นยอด MC)
--   2. gl_reports — ส่งผลไลฟ์ผ่าน _gl_report_view
-- ไม่แตะ gl_report_save / gl_report_bonus (ใช้รุ่น 034 ต่อ) และไม่สร้าง gl_my_sales (ปิดไว้แล้วตั้งแต่ 034)
-- รันซ้ำได้ · ไม่แก้ข้อมูลในตาราง

begin;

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
revoke all on function public.gl_reports(text, date) from public;
grant execute on function public.gl_reports(text, date) to anon, authenticated;

commit;
