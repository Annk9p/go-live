-- GO LIVE · ขั้นที่ 7: แจ้งปัญหา / เสนอแนะ / ติดต่อผู้พัฒนา
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- - ทุกคนที่ล็อกอินส่งข้อความได้ (แนบรูปหน้าจอได้ 1 รูป) · เห็นเฉพาะข้อความของตัวเอง + คำตอบจากแอดมิน
-- - แอดมินเห็นทุกข้อความ ตอบกลับ และเปลี่ยนสถานะ (ใหม่ / กำลังดู / เสร็จแล้ว)
-- - กันส่งรัว: ไม่เกิน 10 ข้อความต่อชั่วโมงต่อคน

create table if not exists public.gl_feedback (
  id          bigserial primary key,
  username    text not null references public.gl_users (username) on delete cascade,
  kind        text not null check (kind in ('BUG', 'IDEA', 'CONTACT')),
  message     text not null check (length(message) between 1 and 2000),
  page        text not null default '',
  device      text not null default '',
  app_version text not null default '',
  image       text not null default '',
  status      text not null default 'NEW' check (status in ('NEW', 'SEEN', 'DONE')),
  reply       text not null default '',
  replied_by  text,
  replied_at  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists gl_feedback_user_idx on public.gl_feedback (username, created_at desc);
alter table public.gl_feedback enable row level security;
revoke all on public.gl_feedback from anon, authenticated;

-- ส่งข้อความ
create or replace function public.gl_feedback_send(p_token text, p_kind text, p_message text, p_page text, p_device text, p_app_version text, p_image text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; v_img text := coalesce(p_image, ''); v_msg text := trim(coalesce(p_message, '')); v_id bigint;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if p_kind not in ('BUG', 'IDEA', 'CONTACT') then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;
  if length(v_msg) < 1 or length(v_msg) > 2000 then return jsonb_build_object('ok', false, 'error', 'NO_NOTE'); end if;
  if v_img <> '' and (v_img !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$' or length(v_img) > 600000) then
    return jsonb_build_object('ok', false, 'error', 'BAD_IMAGE');
  end if;
  if (select count(*) from public.gl_feedback where username = u.username and created_at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('ok', false, 'error', 'TOO_MANY');
  end if;
  insert into public.gl_feedback (username, kind, message, page, device, app_version, image)
  values (u.username, p_kind, v_msg, left(coalesce(p_page, ''), 300), left(coalesce(p_device, ''), 300), left(coalesce(p_app_version, ''), 40), v_img)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- รายการ: แอดมินเห็นทั้งหมด · คนอื่นเห็นของตัวเอง (ไม่ส่งรูปในรายการ เพื่อให้โหลดเร็ว)
create or replace function public.gl_feedback_list(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'items', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', f.id, 'username', f.username, 'display_name', x.display_name, 'host_id', x.host_id,
      'kind', f.kind, 'message', f.message, 'page', f.page, 'device', f.device, 'app_version', f.app_version,
      'has_image', f.image <> '', 'status', f.status, 'reply', f.reply, 'replied_by', f.replied_by,
      'replied_at', f.replied_at, 'created_at', f.created_at
    ) order by f.created_at desc)
      from (select * from public.gl_feedback
             where u.role = 'ADMIN' or username = u.username
             order by created_at desc limit 300) f
      join public.gl_users x on x.username = f.username
  ), '[]'::jsonb));
end $$;

-- รูปที่แนบ (เปิดดูทีละข้อความ)
create or replace function public.gl_feedback_image(p_token text, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; v text;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select image into v from public.gl_feedback where id = p_id and (u.role = 'ADMIN' or username = u.username);
  return jsonb_build_object('ok', true, 'image', coalesce(v, ''));
end $$;

-- แอดมิน: เปลี่ยนสถานะ / ตอบกลับ (p_reply = null คือไม่แก้คำตอบ)
create or replace function public.gl_feedback_update(p_token text, p_id bigint, p_status text, p_reply text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_status not in ('NEW', 'SEEN', 'DONE') then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;
  update public.gl_feedback set
    status = p_status,
    reply = case when p_reply is null then reply else left(trim(p_reply), 2000) end,
    replied_by = case when p_reply is null then replied_by else u.username end,
    replied_at = case when p_reply is null then replied_at else now() end,
    updated_at = now()
  where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.gl_feedback_send(text, text, text, text, text, text, text) from public;
revoke all on function public.gl_feedback_list(text) from public;
revoke all on function public.gl_feedback_image(text, bigint) from public;
revoke all on function public.gl_feedback_update(text, bigint, text, text) from public;
grant execute on function public.gl_feedback_send(text, text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.gl_feedback_list(text) to anon, authenticated;
grant execute on function public.gl_feedback_image(text, bigint) to anon, authenticated;
grant execute on function public.gl_feedback_update(text, bigint, text, text) to anon, authenticated;
