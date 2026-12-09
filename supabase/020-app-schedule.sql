-- GO LIVE · ขั้นที่ 20: แอดมินจัดตารางไลฟ์ในแอป (แทนชีต ตั้งแต่เดือนที่กำหนด)
-- ต้องรัน 003, 005, 011, 017, 018 ก่อน · วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูลเดิม)
-- อนุมัติโดยเจ้าของระบบ 2026-12-09
--
-- กติกา
-- - ตั้งแต่เดือน schedule.app_from (เริ่มต้น 2027-01) ตารางมาจากแอปเท่านั้น · เดือนก่อนหน้ายังมาจากชีตเหมือนเดิม
-- - รอบที่แอดมินเผยแพร่เก็บใน gl_published.data.schedules ที่เดิม (ไม่สร้างตารางข้อมูลรอบซ้ำ)
--   → ยืนยัน / ยกเลิก / ส่งต่อ / Slot ว่าง / บันทึกผลไลฟ์ / ค่าคอม ใช้กับรอบเหล่านี้ได้ทันที
-- - Sync จากชีต (GitHub Actions และปุ่มซิงก์ทันที) ไม่แทนที่เดือนที่ทำในแอป: ฝั่งฐานข้อมูลคงรอบของเดือนนั้นจากข้อมูลเดิมเสมอ
-- - ฉบับร่าง (gl_schedule_drafts) เห็นเฉพาะแอดมิน · MC เห็นเมื่อกด "เผยแพร่"
-- - เผยแพร่ไม่ได้ถ้า: ลบ/เปลี่ยนรอบที่มีการยกเลิก ส่งต่อ จอง หรือบันทึกผลแล้ว (LOCKED_ROUNDS) ·
--   เพิ่ม/ลบรอบที่เริ่มไปแล้ว (PAST_ROUNDS) · MC คนเดียวกันมีรอบเวลาชนกัน (HOST_CLASH)

begin;

insert into public.gl_settings (key, value) values ('schedule.app_from', '"2027-01"'::jsonb)
on conflict (key) do nothing;

create table if not exists public.gl_schedule_drafts (
  platform   text not null check (platform in ('SHOPEE', 'TIKTOK')),
  month      text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  rows       jsonb not null default '[]'::jsonb,
  shops      jsonb not null default '[]'::jsonb,
  members    jsonb not null default '[]'::jsonb,
  updated_by text not null,
  updated_at timestamptz not null default now(),
  primary key (platform, month)
);
alter table public.gl_schedule_drafts enable row level security;
revoke all on public.gl_schedule_drafts from anon, authenticated;

create table if not exists public.gl_schedule_plan_log (
  id       bigserial primary key,
  platform text not null,
  month    text not null,
  username text not null,
  added    integer not null,
  removed  integer not null,
  total    integer not null,
  at       timestamptz not null default now()
);
alter table public.gl_schedule_plan_log enable row level security;
revoke all on public.gl_schedule_plan_log from anon, authenticated;

/* ---------- เดือนแรกที่ทำตารางในแอป ---------- */
create or replace function public._gl_app_from()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select value #>> '{}' from public.gl_settings where key = 'schedule.app_from'), '9999-12')
$$;
revoke all on function public._gl_app_from() from public, anon, authenticated;

/* ---------- Sync จากชีต: คงรอบของเดือนที่ทำในแอปจากข้อมูลเดิม ---------- */
create or replace function public._gl_keep_app_months(p_new jsonb, p_old jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_cut text := public._gl_app_from() || '-01';
  v_sch jsonb; v_kept jsonb; v_members jsonb; v_shops jsonb; v_tabs jsonb;
begin
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v_kept
    from jsonb_array_elements(coalesce(p_old -> 'schedules', '[]'::jsonb)) x where x ->> 'date' >= v_cut;
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v_sch
    from jsonb_array_elements(p_new -> 'schedules') x where x ->> 'date' < v_cut;
  v_sch := v_sch || v_kept;

  -- MC และร้านของรอบที่คงไว้ต้องยังอยู่ในรายชื่อ
  select coalesce(p_new -> 'members', '[]'::jsonb) || coalesce(jsonb_agg(m), '[]'::jsonb) into v_members
    from jsonb_array_elements(coalesce(p_old -> 'members', '[]'::jsonb)) m
   where exists (select 1 from jsonb_array_elements(v_kept) k where k ->> 'hostId' = m ->> 'id')
     and not exists (select 1 from jsonb_array_elements(coalesce(p_new -> 'members', '[]'::jsonb)) n where n ->> 'id' = m ->> 'id');
  select coalesce(p_new -> 'shops', '[]'::jsonb) || coalesce(jsonb_agg(s), '[]'::jsonb) into v_shops
    from jsonb_array_elements(coalesce(p_old -> 'shops', '[]'::jsonb)) s
   where exists (select 1 from jsonb_array_elements(v_kept) k where k ->> 'shopId' = s ->> 'id')
     and not exists (select 1 from jsonb_array_elements(coalesce(p_new -> 'shops', '[]'::jsonb)) n where n ->> 'id' = s ->> 'id');
  -- แท็บของเดือนที่ทำในแอป = ข้าม (ไม่ใช้ข้อมูลจากชีต)
  select coalesce(jsonb_agg(case when coalesce(t ->> 'month', '') >= public._gl_app_from()
           then t || jsonb_build_object('status', 'APP_MANAGED', 'errors', '[]'::jsonb,
                  'sessions', (select count(*) from jsonb_array_elements(v_kept) k where k ->> 'platform' = t ->> 'platform' and left(k ->> 'date', 7) = t ->> 'month'))
           else t end), '[]'::jsonb) into v_tabs
    from jsonb_array_elements(coalesce(p_new -> 'tabs', '[]'::jsonb)) t;

  return p_new || jsonb_build_object('schedules', v_sch, 'members', v_members, 'shops', v_shops, 'tabs', v_tabs,
    'hash', md5(coalesce(p_new ->> 'hash', '') || coalesce((select string_agg(k ->> 'id', ',' order by k ->> 'id') from jsonb_array_elements(v_kept) k), '')));
end $$;
revoke all on function public._gl_keep_app_months(jsonb, jsonb) from public, anon, authenticated;

-- ใช้โดย GitHub Actions (SYNC_KEY) · เพิ่ม appFrom ให้สคริปต์ข้ามแท็บของเดือนที่ทำในแอป
create or replace function public.gl_sync_previous(p_key text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from public.gl_sync_keys where key_hash = encode(digest(coalesce(p_key, ''), 'sha256'), 'hex')) then
    return jsonb_build_object('ok', false, 'error', 'BAD_KEY');
  end if;
  return jsonb_build_object('ok', true, 'data', (select data from public.gl_published where id = 1), 'appFrom', public._gl_app_from());
end $$;

create or replace function public.gl_publish_schedule(p_key text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare old public.gl_published; v_data jsonb;
begin
  if not exists (select 1 from public.gl_sync_keys where key_hash = encode(digest(coalesce(p_key, ''), 'sha256'), 'hex')) then
    return jsonb_build_object('ok', false, 'error', 'BAD_KEY');
  end if;
  if p_data is null or jsonb_typeof(p_data -> 'schedules') <> 'array' then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  select * into old from public.gl_published where id = 1 for update;
  v_data := public._gl_keep_app_months(p_data, old.data);
  insert into public.gl_published (id, data, hash, generated_at) values (1, v_data, coalesce(v_data ->> 'hash', ''), coalesce((v_data ->> 'generatedAt')::timestamptz, now()))
  on conflict (id) do update set data = excluded.data, hash = excluded.hash, generated_at = excluded.generated_at, updated_at = now();
  return jsonb_build_object('ok', true, 'changed', old.hash is distinct from (v_data ->> 'hash'));
end $$;

create or replace function public.gl_admin_publish(p_token text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; old public.gl_published; v_data jsonb;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_data is null or jsonb_typeof(p_data -> 'schedules') <> 'array' or jsonb_typeof(p_data -> 'shops') <> 'array'
     or jsonb_typeof(p_data -> 'members') <> 'array' or (p_data ->> 'version') is distinct from '1' then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  select * into old from public.gl_published where id = 1 for update;
  v_data := public._gl_keep_app_months(p_data, old.data);
  insert into public.gl_published (id, data, hash, generated_at) values (1, v_data, coalesce(v_data ->> 'hash', ''), coalesce((v_data ->> 'generatedAt')::timestamptz, now()))
  on conflict (id) do update set data = excluded.data, hash = excluded.hash, generated_at = excluded.generated_at, updated_at = now();
  return jsonb_build_object('ok', true, 'changed', old.hash is distinct from (v_data ->> 'hash'));
end $$;

/* ---------- ตรวจข้อมูลรอบที่แอดมินส่งมา ---------- */
create or replace function public._gl_plan_rows_ok(p_platform text, p_month text, p_rows jsonb)
returns boolean language sql immutable as $$
  select jsonb_typeof(p_rows) = 'array'
     and jsonb_array_length(p_rows) <= 3000
     and not exists (
       select 1 from jsonb_array_elements(p_rows) x
        where coalesce(x ->> 'id', '') !~ '^sch_[a-z0-9]{4,20}$'
           or x ->> 'platform' is distinct from p_platform
           or left(coalesce(x ->> 'date', ''), 7) <> p_month
           or coalesce(x ->> 'date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           or coalesce(x ->> 'startTime', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
           or coalesce(x ->> 'endTime', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
           or x ->> 'startTime' = x ->> 'endTime'
           or coalesce(x ->> 'shopId', '') !~ '^shp_'
           or coalesce(trim(x ->> 'shopName'), '') = ''
           or coalesce(x ->> 'hostId', '') !~ '^host_'
           or coalesce(trim(x ->> 'hostName'), '') = '')
     and (select count(distinct x ->> 'id') = count(*) from jsonb_array_elements(p_rows) x)
$$;
revoke all on function public._gl_plan_rows_ok(text, text, jsonb) from public, anon, authenticated;

/* ---------- แอดมิน: อ่านค่าตั้ง + ฉบับร่าง ---------- */
-- p_platform / p_month ว่าง = คืนเฉพาะเดือนแรกที่ทำในแอป
create or replace function public.gl_plan_get(p_token text, p_platform text default null, p_month text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; d public.gl_schedule_drafts;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_platform is not null and p_month is not null then
    select * into d from public.gl_schedule_drafts where platform = p_platform and month = p_month;
  end if;
  return jsonb_build_object('ok', true, 'app_from', public._gl_app_from(),
    'draft', case when d.platform is null then null else jsonb_build_object('rows', d.rows, 'shops', d.shops, 'members', d.members, 'updated_by', d.updated_by, 'updated_at', d.updated_at) end);
end $$;

create or replace function public.gl_plan_set_from(p_token text, p_month text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if coalesce(p_month, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  insert into public.gl_settings (key, value, updated_by, updated_at) values ('schedule.app_from', to_jsonb(p_month), u.username, now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('ok', true, 'app_from', p_month);
end $$;

create or replace function public.gl_plan_save_draft(p_token text, p_platform text, p_month text, p_rows jsonb, p_shops jsonb, p_members jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; saved public.gl_schedule_drafts;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if coalesce(p_month, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or p_platform not in ('SHOPEE', 'TIKTOK') then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  if p_month < public._gl_app_from() then return jsonb_build_object('ok', false, 'error', 'NOT_APP_MONTH'); end if;
  if not public._gl_plan_rows_ok(p_platform, p_month, p_rows) or jsonb_typeof(coalesce(p_shops, '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_members, '[]'::jsonb)) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  insert into public.gl_schedule_drafts as t (platform, month, rows, shops, members, updated_by, updated_at)
  values (p_platform, p_month, p_rows, coalesce(p_shops, '[]'::jsonb), coalesce(p_members, '[]'::jsonb), u.username, now())
  on conflict (platform, month) do update set rows = excluded.rows, shops = excluded.shops, members = excluded.members, updated_by = excluded.updated_by, updated_at = now()
  returning * into saved;
  return jsonb_build_object('ok', true, 'updated_at', saved.updated_at, 'updated_by', saved.updated_by);
end $$;

create or replace function public.gl_plan_discard_draft(p_token text, p_platform text, p_month text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  delete from public.gl_schedule_drafts where platform = p_platform and month = p_month;
  return jsonb_build_object('ok', true);
end $$;

/* ---------- แอดมิน: เผยแพร่ตารางของ Platform + เดือน (แทนที่ทั้ง Scope) ---------- */
-- p_shops / p_members = ร้านและ MC ที่ยังไม่มีในระบบ (เพิ่มให้ · ที่มีอยู่แล้วไม่แก้)
create or replace function public.gl_plan_publish(p_token text, p_platform text, p_month text, p_rows jsonb, p_shops jsonb, p_members jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  u public.gl_users; p public.gl_published; d jsonb;
  v_old jsonb; v_others jsonb; v_new jsonb; v_removed text[]; v_added text[]; v_bad text[];
  v_shops jsonb; v_members jsonb; v_now timestamptz := now(); v_src text;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if coalesce(p_month, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or p_platform not in ('SHOPEE', 'TIKTOK') then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  if p_month < public._gl_app_from() then return jsonb_build_object('ok', false, 'error', 'NOT_APP_MONTH'); end if;
  if not public._gl_plan_rows_ok(p_platform, p_month, p_rows) then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;

  select * into p from public.gl_published where id = 1 for update;   -- กันชนกับ Sync / แอดมินอีกคน
  if p.id is null then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  d := p.data;

  -- ร้าน / MC ใหม่ (ถ้ามี)
  select coalesce(jsonb_agg(jsonb_build_object('id', s ->> 'id', 'platform', p_platform, 'name', trim(s ->> 'name'), 'active', true,
           'sortOrder', 200 + n, 'createdAt', v_now)), '[]'::jsonb) into v_shops
    from jsonb_array_elements(coalesce(p_shops, '[]'::jsonb)) with ordinality as t(s, n)
   where coalesce(s ->> 'id', '') ~ '^shp_' and coalesce(trim(s ->> 'name'), '') <> '' and s ->> 'platform' = p_platform
     and not exists (select 1 from jsonb_array_elements(d -> 'shops') x where x ->> 'id' = s ->> 'id');
  select coalesce(jsonb_agg(jsonb_build_object('id', m ->> 'id', 'name', trim(m ->> 'name'), 'nickname', trim(m ->> 'name'), 'email', '',
           'role', 'EMPLOYEE', 'isHost', true, 'color', case when coalesce(m ->> 'color', '') ~ '^#[0-9a-fA-F]{6}$' then m ->> 'color' else '#e1122d' end, 'active', true)), '[]'::jsonb) into v_members
    from jsonb_array_elements(coalesce(p_members, '[]'::jsonb)) m
   where coalesce(m ->> 'id', '') ~ '^host_' and coalesce(trim(m ->> 'name'), '') <> ''
     and not exists (select 1 from jsonb_array_elements(d -> 'members') x where x ->> 'id' = m ->> 'id');
  if exists (select 1 from jsonb_array_elements(p_rows) r
              where not exists (select 1 from jsonb_array_elements((d -> 'shops') || v_shops) s where s ->> 'id' = r ->> 'shopId' and s ->> 'platform' = p_platform)
                 or not exists (select 1 from jsonb_array_elements((d -> 'members') || v_members) m where m ->> 'id' = r ->> 'hostId')) then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;

  select coalesce(jsonb_agg(x), '[]'::jsonb) into v_old from jsonb_array_elements(d -> 'schedules') x where x ->> 'platform' = p_platform and left(x ->> 'date', 7) = p_month;
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v_others from jsonb_array_elements(d -> 'schedules') x where not (x ->> 'platform' = p_platform and left(x ->> 'date', 7) = p_month);
  select coalesce(array_agg(o ->> 'id'), '{}') into v_removed from jsonb_array_elements(v_old) o
   where not exists (select 1 from jsonb_array_elements(p_rows) r where r ->> 'id' = o ->> 'id');
  select coalesce(array_agg(r ->> 'id'), '{}') into v_added from jsonb_array_elements(p_rows) r
   where not exists (select 1 from jsonb_array_elements(v_old) o where o ->> 'id' = r ->> 'id');

  -- รอบที่มีการยกเลิก / ส่งต่อ / จอง / บันทึกผลแล้ว ห้ามลบหรือเปลี่ยน
  select coalesce(array_agg(x), '{}') into v_bad from unnest(v_removed) x
   where exists (select 1 from public.live_reports r where r.schedule_id = x)
      or exists (select 1 from public.gl_slot_actions a where a.schedule_id = x
                  and (a.cancel_kind is not null or a.handover_status in ('PENDING', 'ACCEPTED') or a.booked_by is not null));
  if array_length(v_bad, 1) > 0 then return jsonb_build_object('ok', false, 'error', 'LOCKED_ROUNDS', 'ids', to_jsonb(v_bad)); end if;

  -- รอบที่เริ่มไปแล้ว ห้ามเพิ่ม/ลบ
  select coalesce(array_agg(x ->> 'id'), '{}') into v_bad
    from (select o from jsonb_array_elements(v_old) o where o ->> 'id' = any (v_removed)
          union all select r from jsonb_array_elements(p_rows) r where r ->> 'id' = any (v_added)) t(x)
   where lower(public._gl_slot_range(x)) <= v_now;
  if array_length(v_bad, 1) > 0 then return jsonb_build_object('ok', false, 'error', 'PAST_ROUNDS', 'ids', to_jsonb(v_bad)); end if;

  -- MC คนเดียวกันอยู่สองที่พร้อมกันไม่ได้ (เทียบกับทุกร้าน ทุก Platform)
  select coalesce(array_agg(distinct a ->> 'id'), '{}') into v_bad
    from jsonb_array_elements(p_rows) a
    join jsonb_array_elements(v_others || p_rows) b
      on b ->> 'hostId' = a ->> 'hostId' and b ->> 'id' <> a ->> 'id'
     and public._gl_slot_range(a) && public._gl_slot_range(b)
     and coalesce(b ->> 'status', '') <> 'CANCELLED';
  if array_length(v_bad, 1) > 0 then return jsonb_build_object('ok', false, 'error', 'HOST_CLASH', 'ids', to_jsonb(v_bad)); end if;

  -- รอบเดิมที่ไม่เปลี่ยน = คงไว้ทั้งก้อน · รอบใหม่ = สร้างจากข้อมูลที่ส่งมา
  v_src := 'app:' || u.username;
  select coalesce(jsonb_agg(coalesce(o, jsonb_build_object(
           'id', r ->> 'id', 'date', r ->> 'date', 'startTime', r ->> 'startTime', 'endTime', r ->> 'endTime', 'platform', p_platform,
           'shopId', r ->> 'shopId', 'shopName', trim(r ->> 'shopName'), 'hostId', r ->> 'hostId', 'hostName', trim(r ->> 'hostName'),
           'status', 'SCHEDULED', 'source', v_src, 'importRef', null, 'updatedAt', v_now))
         order by r ->> 'date', r ->> 'startTime', r ->> 'shopId'), '[]'::jsonb) into v_new
    from jsonb_array_elements(p_rows) r
    left join lateral (select o from jsonb_array_elements(v_old) o where o ->> 'id' = r ->> 'id' limit 1) k on true;

  d := d || jsonb_build_object(
    'schedules', v_others || v_new,
    'shops', (d -> 'shops') || v_shops,
    'members', (d -> 'members') || v_members,
    'hash', md5(coalesce(d ->> 'hash', '') || '|plan|' || p_platform || p_month || coalesce((select string_agg(r ->> 'id', ',' order by r ->> 'id') from jsonb_array_elements(v_new) r), '')));
  update public.gl_published set data = d, hash = d ->> 'hash', updated_at = now() where id = 1;
  delete from public.gl_schedule_drafts where platform = p_platform and month = p_month;
  insert into public.gl_schedule_plan_log (platform, month, username, added, removed, total)
  values (p_platform, p_month, u.username, coalesce(array_length(v_added, 1), 0), coalesce(array_length(v_removed, 1), 0), jsonb_array_length(v_new));
  return jsonb_build_object('ok', true, 'added', coalesce(array_length(v_added, 1), 0), 'removed', coalesce(array_length(v_removed, 1), 0), 'total', jsonb_array_length(v_new));
end $$;

revoke all on function public.gl_plan_get(text, text, text) from public;
revoke all on function public.gl_plan_set_from(text, text) from public;
revoke all on function public.gl_plan_save_draft(text, text, text, jsonb, jsonb, jsonb) from public;
revoke all on function public.gl_plan_discard_draft(text, text, text) from public;
revoke all on function public.gl_plan_publish(text, text, text, jsonb, jsonb, jsonb) from public;
grant execute on function public.gl_plan_get(text, text, text) to anon, authenticated;
grant execute on function public.gl_plan_set_from(text, text) to anon, authenticated;
grant execute on function public.gl_plan_save_draft(text, text, text, jsonb, jsonb, jsonb) to anon, authenticated;
grant execute on function public.gl_plan_discard_draft(text, text, text) to anon, authenticated;
grant execute on function public.gl_plan_publish(text, text, text, jsonb, jsonb, jsonb) to anon, authenticated;

commit;
