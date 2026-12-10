-- GO LIVE · ขั้นที่ 23: แพลตฟอร์มที่ MC แต่ละคนไลฟ์ (เปิด/ปิด Shopee · TikTok)
-- วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- - เพิ่มคอลัมน์ platforms ในบัญชีผู้ใช้ (gl_users) · ว่าง (null) = ไลฟ์ทั้ง 2 แพลตฟอร์ม (ค่าเดิมของทุกคน)
-- - แอดมินตั้งค่าเริ่มต้นให้แต่ละคน · MC เปิด/ปิดเองได้ที่หน้าโปรไฟล์ (ต้องเปิดไว้อย่างน้อย 1 แพลตฟอร์ม)
-- - ใช้กรองการแสดงผลฝั่ง MC เท่านั้น (เมนูแพลตฟอร์ม · ตารางรวม · Slot ว่าง) · ไม่เปลี่ยนสิทธิ์ กฎการจอง หรือค่าคอม
-- - ข้อมูลผู้ใช้ที่ส่งให้แอป (_gl_user_json) มีช่อง platforms เพิ่ม

begin;

alter table public.gl_users add column if not exists platforms text[];
alter table public.gl_users drop constraint if exists gl_users_platforms_chk;
alter table public.gl_users add constraint gl_users_platforms_chk
  check (platforms is null or (cardinality(platforms) = 1 and platforms <@ array['SHOPEE', 'TIKTOK']::text[]));

create or replace function public._gl_user_json(u public.gl_users)
returns jsonb language sql immutable as $$
  select jsonb_build_object('username', u.username, 'display_name', u.display_name, 'host_id', u.host_id,
                            'role', u.role, 'active', u.active, 'must_change', u.must_change,
                            'platforms', to_jsonb(u.platforms));
$$;
revoke all on function public._gl_user_json(public.gl_users) from public, anon, authenticated;

-- ตั้งแพลตฟอร์ม: ของตัวเอง (ทุกคน) หรือของคนอื่น (แอดมินเท่านั้น) · ทั้ง 2 = เก็บเป็น null
create or replace function public.gl_user_platforms_set(p_token text, p_username text, p_platforms text[])
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; target text; arr text[]; saved public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  target := coalesce(nullif(trim(p_username), ''), u.username);
  if target <> u.username and u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if coalesce(cardinality(p_platforms), 0) = 0 or cardinality(p_platforms) > 2
     or exists (select 1 from unnest(p_platforms) x where x is null or x not in ('SHOPEE', 'TIKTOK')) then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  select array_agg(distinct x order by x) into arr from unnest(p_platforms) x;
  if cardinality(arr) = 2 then arr := null; end if;
  update public.gl_users set platforms = arr, updated_at = now() where username = target returning * into saved;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  return jsonb_build_object('ok', true, 'user', public._gl_user_json(saved));
end $$;
revoke all on function public.gl_user_platforms_set(text, text, text[]) from public;
grant execute on function public.gl_user_platforms_set(text, text, text[]) to anon, authenticated;

commit;
