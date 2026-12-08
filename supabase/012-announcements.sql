-- GO LIVE · ขั้นที่ 12: ประกาศ + การรับทราบรายบุคคล
-- อนุมัติโดยเจ้าของระบบ 2026-12-08 (BUSINESS_RULES P-17): แอดมินเท่านั้นที่สร้างประกาศได้ · ทุกคนต้องกดรับทราบเอง
-- ต่อยอดแผนเดิมใน docs/DATABASE_ARCHITECTURE.md §3.6 (gl_announcements) ไม่สร้างโมเดลซ้ำ
-- ต่างจากแผนเดิม 1 จุด: แยก "เปิดอ่าน" ออกจาก "รับทราบ" — การเปิดอ่านไม่ถือว่ารับทราบ
--
-- กติกาที่ร่างนี้รองรับ
-- - การรับทราบเก็บรายบุคคล (username) ในฐานข้อมูล ไม่ใช้ localStorage → ออกจากระบบ/เปลี่ยนเครื่องแล้วสถานะไม่หาย
-- - รับทราบแล้วรับทราบเลย (ไม่มีการถอนรับทราบ) · กดซ้ำไม่ error
-- - ประกาศที่ยังไม่รับทราบแสดงต่อไปจนกว่าจะกด · ดูย้อนหลังได้ทั้งหมด (ยกเว้นที่ถูกเก็บถาวร)
-- - แอดมินเท่านั้นที่สร้าง/แก้ประกาศ · กลุ่มเป้าหมายเริ่มต้น = ทุกคน (audience ขยายภายหลังได้)
-- วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)

create table if not exists public.gl_announcements (
  id           bigserial primary key,
  title        text not null check (length(title) between 1 and 200),
  body         text not null default '' check (length(body) <= 5000),
  priority     text not null default 'NORMAL' check (priority in ('URGENT', 'IMPORTANT', 'NORMAL')),
  audience     jsonb not null default '{"all": true}'::jsonb,   -- เผื่อจำกัดกลุ่มภายหลัง (เช่น role / host_ids)
  requires_ack boolean not null default true,
  publish_at   timestamptz not null default now(),
  archived     boolean not null default false,
  created_by   text not null references public.gl_users (username) on update cascade,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists gl_announcements_pub_idx on public.gl_announcements (publish_at desc) where not archived;

create table if not exists public.gl_announcement_reads (      -- เปิดอ่าน (ไม่ใช่รับทราบ)
  announcement_id bigint not null references public.gl_announcements (id) on delete cascade,
  username        text not null references public.gl_users (username) on delete cascade on update cascade,
  read_at         timestamptz not null default now(),
  primary key (announcement_id, username)
);

create table if not exists public.gl_announcement_acks (       -- กดรับทราบ (รายบุคคล)
  announcement_id bigint not null references public.gl_announcements (id) on delete cascade,
  username        text not null references public.gl_users (username) on delete cascade on update cascade,
  acked_at        timestamptz not null default now(),
  primary key (announcement_id, username)
);

alter table public.gl_announcements enable row level security;
alter table public.gl_announcement_reads enable row level security;
alter table public.gl_announcement_acks enable row level security;
revoke all on public.gl_announcements, public.gl_announcement_reads, public.gl_announcement_acks from anon, authenticated;

-- รายการประกาศของฉัน (ใหม่สุดก่อน) พร้อมสถานะอ่าน/รับทราบของบัญชีนี้ และจำนวนที่ยังไม่รับทราบ
create or replace function public.gl_announcements_list(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true,
    'unacked', (select count(*) from public.gl_announcements a
                where not a.archived and a.publish_at <= now() and a.requires_ack
                  and not exists (select 1 from public.gl_announcement_acks k where k.announcement_id = a.id and k.username = u.username)),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'title', a.title, 'body', a.body, 'priority', a.priority, 'requires_ack', a.requires_ack,
        'publish_at', a.publish_at, 'author', coalesce(x.display_name, a.created_by),
        'read_at', r.read_at, 'acked_at', k.acked_at,
        'ack_count', case when u.role = 'ADMIN' then (select count(*) from public.gl_announcement_acks c where c.announcement_id = a.id) end
      ) order by a.publish_at desc)
      from public.gl_announcements a
      left join public.gl_users x on x.username = a.created_by
      left join public.gl_announcement_reads r on r.announcement_id = a.id and r.username = u.username
      left join public.gl_announcement_acks k on k.announcement_id = a.id and k.username = u.username
      where not a.archived and a.publish_at <= now()), '[]'::jsonb));
end $$;

-- บันทึกว่าเปิดอ่านแล้ว (ไม่เปลี่ยนสถานะรับทราบ)
create or replace function public.gl_announcement_read(p_token text, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  insert into public.gl_announcement_reads (announcement_id, username)
  select a.id, u.username from public.gl_announcements a where a.id = p_id and not a.archived and a.publish_at <= now()
  on conflict do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- กดรับทราบ — บันทึกครั้งแรกครั้งเดียว (กดซ้ำได้ ไม่เปลี่ยนเวลาเดิม)
create or replace function public.gl_announcement_ack(p_token text, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; v_at timestamptz;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if not exists (select 1 from public.gl_announcements where id = p_id and not archived and publish_at <= now()) then
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  insert into public.gl_announcement_reads (announcement_id, username) values (p_id, u.username) on conflict do nothing;
  insert into public.gl_announcement_acks (announcement_id, username) values (p_id, u.username) on conflict do nothing;
  select acked_at into v_at from public.gl_announcement_acks where announcement_id = p_id and username = u.username;
  return jsonb_build_object('ok', true, 'acked_at', v_at);
end $$;

-- แอดมิน: สร้าง/แก้ประกาศ (p_id = null คือสร้างใหม่)
create or replace function public.gl_announcement_save(p_token text, p_id bigint, p_title text, p_body text, p_priority text, p_requires_ack boolean, p_publish_at timestamptz, p_archived boolean)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; v_id bigint;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_priority not in ('URGENT', 'IMPORTANT', 'NORMAL') then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;
  if length(trim(coalesce(p_title, ''))) < 1 then return jsonb_build_object('ok', false, 'error', 'NO_NOTE'); end if;
  if p_id is null then
    insert into public.gl_announcements (title, body, priority, requires_ack, publish_at, archived, created_by)
    values (trim(p_title), coalesce(p_body, ''), p_priority, coalesce(p_requires_ack, true), coalesce(p_publish_at, now()), coalesce(p_archived, false), u.username)
    returning id into v_id;
  else
    update public.gl_announcements set title = trim(p_title), body = coalesce(p_body, ''), priority = p_priority,
      requires_ack = coalesce(p_requires_ack, true), publish_at = coalesce(p_publish_at, publish_at),
      archived = coalesce(p_archived, false), updated_at = now()
    where id = p_id returning id into v_id;
    if v_id is null then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

revoke all on function public.gl_announcements_list(text), public.gl_announcement_read(text, bigint),
  public.gl_announcement_ack(text, bigint),
  public.gl_announcement_save(text, bigint, text, text, text, boolean, timestamptz, boolean) from public;
grant execute on function public.gl_announcements_list(text), public.gl_announcement_read(text, bigint),
  public.gl_announcement_ack(text, bigint),
  public.gl_announcement_save(text, bigint, text, text, text, boolean, timestamptz, boolean) to anon, authenticated;
