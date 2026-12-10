-- GO LIVE · ขั้นที่ 21: แถวรายละเอียดเหนือตาราง (แคมเปญ / หมายเหตุ / วันสำคัญ) ในหน้า "จัดตารางไลฟ์"
-- ต้องรัน 003 ก่อน · วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- - แอดมินเพิ่ม/แก้/ลบรายการ: ช่วงวันที่ (1–62 วัน) + ข้อความ + สี + ใช้กับ Platform เดียว หรือทั้ง Shopee และ TikTok
-- - เป็นข้อความประกอบตารางเท่านั้น: ไม่เกี่ยวกับรอบไลฟ์ ค่าคอม เวลางาน หรือวันหยุดพิเศษ (วันหยุดยังตั้งที่เดิม · supabase/019)
-- - ทุกคนที่ล็อกอินอ่านได้ · แก้ได้เฉพาะแอดมิน
-- - เพิ่มตารางใหม่ 1 ตาราง + ฟังก์ชัน 3 ตัว · ไม่แก้ตาราง/ฟังก์ชันเดิม

begin;

create table if not exists public.gl_schedule_notes (
  id          bigint generated always as identity primary key,
  platform    text,                               -- null = ทั้ง Shopee และ TikTok
  date_from   date not null,
  date_to     date not null,
  text        text not null,
  color       text not null default '#1D4ED8',
  created_by  text,
  created_at  timestamptz not null default now(),
  updated_by  text,
  updated_at  timestamptz not null default now(),
  constraint gl_schedule_notes_chk check (
    (platform is null or platform in ('SHOPEE', 'TIKTOK'))
    and date_to >= date_from and date_to - date_from <= 61
    and length(trim(text)) between 1 and 80
    and color ~ '^#[0-9A-Fa-f]{6}$')
);
create index if not exists gl_schedule_notes_dates on public.gl_schedule_notes (date_from, date_to);
alter table public.gl_schedule_notes enable row level security;
revoke all on public.gl_schedule_notes from anon, authenticated;

-- รายการที่ทับช่วงวันที่ (null = ทั้งหมด)
create or replace function public.gl_schedule_notes_list(p_token text, p_from date default null, p_to date default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'rows', coalesce((
    select jsonb_agg(jsonb_build_object('id', n.id, 'platform', n.platform, 'date_from', n.date_from, 'date_to', n.date_to, 'text', n.text, 'color', n.color)
           order by n.date_from, n.id)
      from public.gl_schedule_notes n
     where (p_from is null or n.date_to >= p_from)
       and (p_to is null or n.date_from <= p_to)), '[]'::jsonb));
end $$;
revoke all on function public.gl_schedule_notes_list(text, date, date) from public;
grant execute on function public.gl_schedule_notes_list(text, date, date) to anon, authenticated;

-- แอดมิน: เพิ่ม (p_id = null) หรือแก้
create or replace function public.gl_schedule_note_save(p_token text, p_id bigint, p_platform text, p_from date, p_to date, p_text text, p_color text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; v_text text := trim(coalesce(p_text, '')); v_pf text := nullif(trim(coalesce(p_platform, '')), ''); saved public.gl_schedule_notes;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 61
     or length(v_text) not between 1 and 80
     or (v_pf is not null and v_pf not in ('SHOPEE', 'TIKTOK'))
     or coalesce(p_color, '') !~ '^#[0-9A-Fa-f]{6}$' then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  if p_id is null then
    insert into public.gl_schedule_notes (platform, date_from, date_to, text, color, created_by, updated_by)
    values (v_pf, p_from, p_to, v_text, upper(p_color), u.username, u.username) returning * into saved;
  else
    update public.gl_schedule_notes set platform = v_pf, date_from = p_from, date_to = p_to, text = v_text, color = upper(p_color),
           updated_by = u.username, updated_at = now()
     where id = p_id returning * into saved;
    if saved.id is null then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  end if;
  return jsonb_build_object('ok', true, 'row', jsonb_build_object('id', saved.id, 'platform', saved.platform, 'date_from', saved.date_from,
    'date_to', saved.date_to, 'text', saved.text, 'color', saved.color));
end $$;
revoke all on function public.gl_schedule_note_save(text, bigint, text, date, date, text, text) from public;
grant execute on function public.gl_schedule_note_save(text, bigint, text, date, date, text, text) to anon, authenticated;

-- แอดมิน: ลบ
create or replace function public.gl_schedule_note_delete(p_token text, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  delete from public.gl_schedule_notes where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.gl_schedule_note_delete(text, bigint) from public;
grant execute on function public.gl_schedule_note_delete(text, bigint) to anon, authenticated;

commit;
