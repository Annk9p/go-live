-- GO LIVE · ขั้นที่ 36: ลบบัญชีที่ไม่ได้ใช้งาน
-- วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้)
-- ต้องรัน 034-admin-permissions.sql มาก่อน
--
-- กติกา (ตรวจที่ฐานข้อมูลทั้งหมด):
-- - ลบได้เฉพาะบัญชีที่ "ปิดใช้งาน" อยู่แล้ว
-- - บัญชีแอดมิน: ลบได้เฉพาะแอดมินหลัก · บัญชีพนักงาน/MC: ผู้มีสิทธิ์ "จัดการได้" หมวดพนักงาน/บัญชี (เหมือนการแก้บัญชี)
-- - ลบบัญชีตัวเอง / บัญชีแอดมินหลัก ไม่ได้
-- - ลบไม่ได้ถ้าบัญชีเคยสร้างประกาศ หรือเคยแจ้งปัญหา/ติดต่อแอดมิน (ข้อมูลเหล่านั้นจะไม่ถูกลบตาม) → ให้ปิดใช้งานไว้แทน
-- - สิ่งที่หายไปพร้อมบัญชี: การเข้าสู่ระบบ รูปโปรไฟล์ การรับแจ้งเตือนมือถือ การเปิดอ่าน/รับทราบประกาศ
-- - ไม่แตะตาราง/ผลไลฟ์/ยอดขาย (ผูกกับ MC ไม่ใช่บัญชี) · บันทึกลงประวัติการแก้ไขทุกครั้ง
-- - ไม่เปลี่ยนฟังก์ชัน/ตารางเดิม · ย้อนกลับด้วย 036-rollback.sql

begin;

create or replace function public.gl_delete_user(p_token text, p_username text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; uname text := lower(trim(coalesce(p_username, ''))); ex public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if not public._gl_can(u, 'users', 'manage') then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  select * into ex from public.gl_users where username = uname for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  if ex.username = u.username then return jsonb_build_object('ok', false, 'error', 'SELF_DELETE'); end if;
  if ex.admin_level = 'MASTER' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if ex.role = 'ADMIN' and not public._gl_is_master(u) then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if ex.active then return jsonb_build_object('ok', false, 'error', 'STILL_ACTIVE'); end if;
  if exists (select 1 from public.gl_announcements where created_by = uname)
     or exists (select 1 from public.gl_feedback where username = uname) then
    return jsonb_build_object('ok', false, 'error', 'HAS_HISTORY');
  end if;
  delete from public.gl_users where username = uname;
  perform public._gl_audit(u, 'users', 'delete_user', uname,
    jsonb_build_object('display_name', ex.display_name, 'host_id', ex.host_id, 'role', ex.role, 'admin_level', ex.admin_level));
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.gl_delete_user(text, text) from public;
grant execute on function public.gl_delete_user(text, text) to anon, authenticated;

commit;
