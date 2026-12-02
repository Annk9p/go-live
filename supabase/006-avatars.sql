-- GO LIVE · ขั้นที่ 6: แต่ละคนเปลี่ยนรูปโปรไฟล์ของตัวเองได้
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- - รูปถูกย่อเป็นสี่เหลี่ยมจัตุรัสเล็ก ๆ (JPEG ~10 KB) ในแอปก่อนส่ง เก็บในตารางนี้ ไม่ใช้ Storage สาธารณะ
-- - เปลี่ยน/ลบได้เฉพาะรูปของตัวเอง · ทุกคนที่ล็อกอินแล้วเห็นรูปของทุกคน (คนที่ไม่ได้ล็อกอินดูไม่ได้)
-- - ลบรูป = เก็บเป็นค่าว่าง เพื่อให้เครื่องอื่นรู้ว่าต้องเอารูปเดิมออก

create table if not exists public.gl_avatars (
  username   text primary key references public.gl_users (username) on delete cascade,
  data       text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.gl_avatars enable row level security;
revoke all on public.gl_avatars from anon, authenticated;

-- ตั้ง/ลบรูปของตัวเอง (p_data = data:image/jpeg;base64,… · ค่าว่าง = ลบรูป)
create or replace function public.gl_set_avatar(p_token text, p_data text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; v text := coalesce(p_data, '');
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if v <> '' and (v !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$' or length(v) > 200000) then
    return jsonb_build_object('ok', false, 'error', 'BAD_IMAGE');
  end if;
  insert into public.gl_avatars (username, data, updated_at) values (u.username, v, now())
  on conflict (username) do update set data = excluded.data, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- รูปของทุกคน (ส่งเฉพาะที่เปลี่ยนหลัง p_since เพื่อไม่ต้องโหลดซ้ำ) · key = รหัส Host (หรือ user:<ชื่อผู้ใช้> ถ้าไม่ใช่ Host)
create or replace function public.gl_avatars(p_token text, p_since timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'now', now(), 'avatars', coalesce((
    select jsonb_agg(jsonb_build_object('username', a.username, 'key', coalesce(x.host_id, 'user:' || a.username), 'data', a.data))
      from public.gl_avatars a join public.gl_users x on x.username = a.username
     where p_since is null or a.updated_at > p_since
  ), '[]'::jsonb));
end $$;

revoke all on function public.gl_set_avatar(text, text) from public;
revoke all on function public.gl_avatars(text, timestamptz) from public;
grant execute on function public.gl_set_avatar(text, text) to anon, authenticated;
grant execute on function public.gl_avatars(text, timestamptz) to anon, authenticated;
