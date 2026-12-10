-- GO LIVE · ขั้นที่ 22: แถว "Day Off" ในหน้าจัดตารางไลฟ์ — วันหยุดที่ "แจ้งเฉยๆ" (เช่น OFFICE หยุด, OP+CS หยุด)
-- ต้องรัน 021 ก่อน · วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- - เพิ่มคอลัมน์ kind ในตาราง gl_schedule_notes (021): CAMPAIGN = แถว Campaign (ค่าเดิมของทุกรายการ) · DAYOFF = แถว Day Off
-- - รายการ DAYOFF เป็นข้อความประกอบตารางเท่านั้น ไม่กระทบ % ค่าคอม
--   (วันหยุดที่ให้ MC ได้ % นอกเวลา ยังใช้วันหยุดพิเศษเดิม · supabase/019 · ไม่แก้)
-- - แก้ฟังก์ชัน 2 ตัวของ 021: list คืน kind เพิ่ม · save รับ p_kind เพิ่ม (ค่าเริ่มต้น CAMPAIGN · แอปเวอร์ชันก่อนหน้ายังเรียกได้)

begin;

alter table public.gl_schedule_notes add column if not exists kind text not null default 'CAMPAIGN';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'gl_schedule_notes_kind_chk') then
    alter table public.gl_schedule_notes add constraint gl_schedule_notes_kind_chk check (kind in ('CAMPAIGN', 'DAYOFF'));
  end if;
end $$;

create or replace function public.gl_schedule_notes_list(p_token text, p_from date default null, p_to date default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'rows', coalesce((
    select jsonb_agg(jsonb_build_object('id', n.id, 'platform', n.platform, 'date_from', n.date_from, 'date_to', n.date_to, 'text', n.text, 'color', n.color, 'kind', n.kind)
           order by n.date_from, n.id)
      from public.gl_schedule_notes n
     where (p_from is null or n.date_to >= p_from)
       and (p_to is null or n.date_from <= p_to)), '[]'::jsonb));
end $$;
revoke all on function public.gl_schedule_notes_list(text, date, date) from public;
grant execute on function public.gl_schedule_notes_list(text, date, date) to anon, authenticated;

-- แทนที่ตัวเดิม (7 พารามิเตอร์) ด้วยตัวที่รับ p_kind เพิ่ม
drop function if exists public.gl_schedule_note_save(text, bigint, text, date, date, text, text);
create or replace function public.gl_schedule_note_save(p_token text, p_id bigint, p_platform text, p_from date, p_to date, p_text text, p_color text, p_kind text default 'CAMPAIGN')
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; v_text text := trim(coalesce(p_text, '')); v_pf text := nullif(trim(coalesce(p_platform, '')), '');
        v_kind text := upper(coalesce(nullif(trim(p_kind), ''), 'CAMPAIGN')); saved public.gl_schedule_notes;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 61
     or length(v_text) not between 1 and 80
     or (v_pf is not null and v_pf not in ('SHOPEE', 'TIKTOK'))
     or v_kind not in ('CAMPAIGN', 'DAYOFF')
     or coalesce(p_color, '') !~ '^#[0-9A-Fa-f]{6}$' then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  if p_id is null then
    insert into public.gl_schedule_notes (platform, date_from, date_to, text, color, kind, created_by, updated_by)
    values (v_pf, p_from, p_to, v_text, upper(p_color), v_kind, u.username, u.username) returning * into saved;
  else
    update public.gl_schedule_notes set platform = v_pf, date_from = p_from, date_to = p_to, text = v_text, color = upper(p_color), kind = v_kind,
           updated_by = u.username, updated_at = now()
     where id = p_id returning * into saved;
    if saved.id is null then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  end if;
  return jsonb_build_object('ok', true, 'row', jsonb_build_object('id', saved.id, 'platform', saved.platform, 'date_from', saved.date_from,
    'date_to', saved.date_to, 'text', saved.text, 'color', saved.color, 'kind', saved.kind));
end $$;
revoke all on function public.gl_schedule_note_save(text, bigint, text, date, date, text, text, text) from public;
grant execute on function public.gl_schedule_note_save(text, bigint, text, date, date, text, text, text) to anon, authenticated;

commit;
