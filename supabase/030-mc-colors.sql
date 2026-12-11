-- GO LIVE · ขั้นที่ 30: สีประจำ MC ที่แอดมินกำหนดเอง
-- วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- - เก็บในตารางตั้งค่าเดิม (gl_settings) คีย์ 'mc.colors' = { "<host_id>": "#RRGGBB", ... } · ไม่สร้างตารางใหม่
-- - อ่านผ่าน gl_settings_get เดิม (ทุกคนที่ล็อกอินอ่านได้ เหมือนการตั้งค่าอื่นที่ไม่ใช่ค่าคอม)
-- - บันทึกได้เฉพาะแอดมิน · MC ที่ไม่ได้ตั้งสี = ใช้สีอัตโนมัติจากการซิงก์ชีตเหมือนเดิม
-- - ไม่แตะการซิงก์ Google Sheets · ไม่แก้ฟังก์ชันเดิม

begin;

insert into public.gl_settings (key, value) values ('mc.colors', '{}'::jsonb) on conflict (key) do nothing;

-- ตั้งสีของ MC 1 คน · p_color ว่าง/null = กลับไปใช้สีอัตโนมัติ
create or replace function public.gl_mc_color_set(p_token text, p_host_id text, p_color text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; v_host text; v_color text; v jsonb;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  v_host := nullif(trim(p_host_id), '');
  v_color := nullif(trim(p_color), '');
  if v_host is null or length(v_host) > 100 then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  if v_color is not null and v_color !~ '^#[0-9A-Fa-f]{6}$' then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;

  insert into public.gl_settings (key, value, updated_by, updated_at) values ('mc.colors', '{}'::jsonb, u.username, now())
  on conflict (key) do nothing;
  update public.gl_settings
     set value = case when v_color is null then coalesce(value, '{}'::jsonb) - v_host
                      else coalesce(value, '{}'::jsonb) || jsonb_build_object(v_host, upper(v_color)) end,
         updated_by = u.username, updated_at = now()
   where key = 'mc.colors'
  returning value into v;
  return jsonb_build_object('ok', true, 'colors', v);
end $$;
revoke all on function public.gl_mc_color_set(text, text, text) from public;
grant execute on function public.gl_mc_color_set(text, text, text) to anon, authenticated;

commit;
