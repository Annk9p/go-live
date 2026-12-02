-- GO LIVE · ขั้นที่ 5: แอดมินกดปุ่มรีเฟรช = ซิงก์จาก Google Sheets ทันที (ไม่ต้องรอรอบ 30 นาที)
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- - แอปของแอดมินอ่านชีตเอง แล้วส่งข้อมูลชุดใหม่ผ่านฟังก์ชันนี้ (ต้องล็อกอินเป็น Admin เท่านั้น)
-- - Sync อัตโนมัติทุก 30 นาทีบน GitHub Actions ยังทำงานเหมือนเดิม

create or replace function public.gl_admin_publish(p_token text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; old_hash text;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_data is null or jsonb_typeof(p_data -> 'schedules') <> 'array' or jsonb_typeof(p_data -> 'shops') <> 'array'
     or jsonb_typeof(p_data -> 'members') <> 'array' or (p_data ->> 'version') is distinct from '1' then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  select hash into old_hash from public.gl_published where id = 1;
  insert into public.gl_published (id, data, hash, generated_at) values (1, p_data, coalesce(p_data ->> 'hash', ''), coalesce((p_data ->> 'generatedAt')::timestamptz, now()))
  on conflict (id) do update set data = excluded.data, hash = excluded.hash, generated_at = excluded.generated_at, updated_at = now();
  return jsonb_build_object('ok', true, 'changed', old_hash is distinct from (p_data ->> 'hash'));
end $$;

revoke all on function public.gl_admin_publish(text, jsonb) from public;
grant execute on function public.gl_admin_publish(text, jsonb) to anon, authenticated;
