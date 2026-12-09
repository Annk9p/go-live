-- GO LIVE · ขั้นที่ 19: วันหยุดพิเศษ (นอกเหนือจากวันทำงานปกติ จ–ศ / จ–ส)
-- ต้องรัน 016 ก่อน · วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- - แอดมินเพิ่ม/แก้/ลบวันหยุด: ช่วงวันที่ (1–31 วัน) + ชื่อ + ใช้กับ MC ทุกคน หรือเลือกบางคน
-- - รอบที่เริ่มในวันหยุดของ MC คนที่ไลฟ์ = นอกเวลา (กติกาเดิมของ 016: วันหยุด = นอกเวลา) · อัตรา % ขั้นยอด ค่าคอมพิเศษ ไม่เปลี่ยน
-- - รอบที่บันทึกไว้แล้วไม่คำนวณใหม่เอง: แอดมินกด "คำนวณค่าคอมใหม่" ตามเดิม
-- - MC เห็นเฉพาะวันหยุดที่ใช้กับตัวเอง (ไม่เห็นรายชื่อคนอื่น) · แอดมินเห็นทั้งหมด
-- - สร้างใหม่ทับของ 016: _gl_in_work_hours (เพิ่มเฉพาะการเช็กวันหยุดพิเศษ ที่เหลือเหมือนเดิม)

create table if not exists public.gl_holidays (
  id          bigint generated always as identity primary key,
  date_from   date not null,
  date_to     date not null,
  name        text not null,
  host_ids    text[] not null default '{}',   -- ว่าง = MC ทุกคน
  created_by  text,
  created_at  timestamptz not null default now(),
  updated_by  text,
  updated_at  timestamptz not null default now(),
  constraint gl_holidays_chk check (date_to >= date_from and date_to - date_from <= 30
    and length(trim(name)) between 1 and 60 and coalesce(array_length(host_ids, 1), 0) <= 500)
);
create index if not exists gl_holidays_dates on public.gl_holidays (date_from, date_to);
alter table public.gl_holidays enable row level security;
revoke all on public.gl_holidays from anon, authenticated;

-- ในเวลาทำงานของ MC หรือไม่ · เหมือน 016 + วันหยุดพิเศษ = นอกเวลา
create or replace function public._gl_in_work_hours(p_host text, p_date date, p_start text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare d text := 'MON_FRI'; a int := 480; b int := 960; dow int; t int;
begin
  select work_days, work_start, work_end into d, a, b from public.gl_mc_commission where host_id = p_host;
  if not found then d := 'MON_FRI'; a := 480; b := 960; end if;
  dow := extract(isodow from p_date)::int;   -- 1 = จันทร์ … 7 = อาทิตย์
  if dow > (case d when 'MON_SAT' then 6 else 5 end) then return false; end if;
  if exists (select 1 from public.gl_holidays h
              where p_date between h.date_from and h.date_to
                and (cardinality(h.host_ids) = 0 or p_host = any(h.host_ids))) then
    return false;
  end if;
  t := split_part(p_start, ':', 1)::int * 60 + split_part(p_start, ':', 2)::int;
  return t >= a and t < b;
end $$;
revoke all on function public._gl_in_work_hours(text, date, text) from public, anon, authenticated;

-- รายการวันหยุด (ตั้งแต่วันที่ · null = ทั้งหมด) · แอดมินเห็นทั้งหมด · คนอื่นเห็นเฉพาะที่ใช้กับตัวเอง
create or replace function public.gl_holidays_list(p_token text, p_from date default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'rows', coalesce((
    select jsonb_agg(jsonb_build_object('id', h.id, 'date_from', h.date_from, 'date_to', h.date_to, 'name', h.name,
             'host_ids', case when u.role = 'ADMIN' or cardinality(h.host_ids) = 0 then to_jsonb(h.host_ids) else jsonb_build_array(u.host_id) end)
           order by h.date_from, h.id)
      from public.gl_holidays h
     where (p_from is null or h.date_to >= p_from)
       and (u.role = 'ADMIN' or cardinality(h.host_ids) = 0 or (u.host_id is not null and u.host_id = any(h.host_ids)))), '[]'::jsonb));
end $$;
revoke all on function public.gl_holidays_list(text, date) from public;
grant execute on function public.gl_holidays_list(text, date) to anon, authenticated;

-- แอดมิน: เพิ่ม (p_id = null) หรือแก้วันหยุด
create or replace function public.gl_holiday_save(p_token text, p_id bigint, p_from date, p_to date, p_name text, p_host_ids text[])
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; v_ids text[]; v_name text := trim(coalesce(p_name, '')); saved public.gl_holidays;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  select coalesce(array_agg(distinct trim(h)), '{}') into v_ids from unnest(coalesce(p_host_ids, '{}')) h where coalesce(trim(h), '') <> '';
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 30
     or length(v_name) not between 1 and 60 or coalesce(array_length(v_ids, 1), 0) > 500 then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  if p_id is null then
    insert into public.gl_holidays (date_from, date_to, name, host_ids, created_by, updated_by)
    values (p_from, p_to, v_name, v_ids, u.username, u.username) returning * into saved;
  else
    update public.gl_holidays set date_from = p_from, date_to = p_to, name = v_name, host_ids = v_ids, updated_by = u.username, updated_at = now()
     where id = p_id returning * into saved;
    if saved.id is null then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  end if;
  return jsonb_build_object('ok', true, 'row', jsonb_build_object('id', saved.id, 'date_from', saved.date_from, 'date_to', saved.date_to, 'name', saved.name, 'host_ids', to_jsonb(saved.host_ids)));
end $$;
revoke all on function public.gl_holiday_save(text, bigint, date, date, text, text[]) from public;
grant execute on function public.gl_holiday_save(text, bigint, date, date, text, text[]) to anon, authenticated;

-- แอดมิน: ลบวันหยุด
create or replace function public.gl_holiday_delete(p_token text, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  delete from public.gl_holidays where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.gl_holiday_delete(text, bigint) from public;
grant execute on function public.gl_holiday_delete(text, bigint) to anon, authenticated;
