-- GO LIVE · ย้อนกลับขั้นที่ 34 (ใช้เมื่อหลังรัน 034 แล้วแอดมินทำงานบางอย่างไม่ได้)
-- วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run
-- - คืนฟังก์ชันของแอดมินทั้งหมดเป็นเวอร์ชันก่อน 034 (ตรวจแค่ role = 'ADMIN' เหมือนเดิม) · เปิดฟังก์ชันรุ่นเก่ากลับ
-- - ไม่ลบคอลัมน์/ตารางที่ 034 เพิ่ม (ประวัติการแก้ไขยังอยู่ · ไม่มีผลกับการทำงาน)

begin;

create or replace function public._gl_user_json(u public.gl_users)
returns jsonb language sql immutable as $$
  select jsonb_build_object('username', u.username, 'display_name', u.display_name, 'host_id', u.host_id,
                            'role', u.role, 'active', u.active, 'must_change', u.must_change,
                            'platforms', to_jsonb(u.platforms));
$$;

-- gl_admin_publish (คืนเป็นเวอร์ชันใน 020-app-schedule.sql)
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

-- gl_plan_get (คืนเป็นเวอร์ชันใน 020-app-schedule.sql)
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

-- gl_plan_save_draft (คืนเป็นเวอร์ชันใน 020-app-schedule.sql)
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

-- gl_plan_discard_draft (คืนเป็นเวอร์ชันใน 020-app-schedule.sql)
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

-- gl_plan_publish (คืนเป็นเวอร์ชันใน 020-app-schedule.sql)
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

-- gl_plan_set_from (คืนเป็นเวอร์ชันใน 020-app-schedule.sql)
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

-- gl_schedule_note_save (คืนเป็นเวอร์ชันใน 022-dayoff-row.sql)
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

-- gl_schedule_note_delete (คืนเป็นเวอร์ชันใน 021-schedule-notes.sql)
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

-- gl_get_schedule (คืนเป็นเวอร์ชันใน 004-hidden-shops.sql)
create or replace function public.gl_get_schedule(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; p public.gl_published; hidden text[]; sch jsonb; shp jsonb;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select coalesce(array_agg(shop_id), '{}') into hidden from public.gl_hidden_shops;
  select * into p from public.gl_published where id = 1;
  if not found then return jsonb_build_object('ok', true, 'data', null, 'hidden_shops', to_jsonb(hidden)); end if;
  if u.role = 'ADMIN' or cardinality(hidden) = 0 then
    return jsonb_build_object('ok', true, 'data', p.data, 'hidden_shops', to_jsonb(hidden));
  end if;
  select coalesce(jsonb_agg(s), '[]'::jsonb) into sch
    from jsonb_array_elements(p.data -> 'schedules') s
   where not (s ->> 'shopId' = any (hidden)) or (u.host_id is not null and s ->> 'hostId' = u.host_id);
  select coalesce(jsonb_agg(x), '[]'::jsonb) into shp
    from jsonb_array_elements(p.data -> 'shops') x
   where not (x ->> 'id' = any (hidden))
      or exists (select 1 from jsonb_array_elements(sch) s where s ->> 'shopId' = x ->> 'id');
  -- ส่งรายชื่อร้านที่ซ่อนไปด้วย เพื่อให้หน้าตารางรวมไม่แสดงร้านนั้น (รอบของตัวเองยังอยู่ในตารางไลฟ์ของฉัน)
  return jsonb_build_object('ok', true, 'data', p.data || jsonb_build_object('schedules', sch, 'shops', shp), 'hidden_shops', to_jsonb(hidden));
end $$;

-- gl_slot_actions (คืนเป็นเวอร์ชันใน 018-open-slots.sql)
create or replace function public.gl_slot_actions(p_token text, p_from date)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'rows', coalesce((
    select jsonb_agg(case when u.role = 'ADMIN' or u.host_id in (a.owner_host_id, a.handover_to, a.booked_by) then to_jsonb(a) - 'confirmed_by'
                          else to_jsonb(a) - 'confirmed_by' || jsonb_build_object('cancel_lead', null, 'cancelled_at', null, 'note', '',
                                                                 'handover_at', null, 'handover_answered_at', null, 'updated_by', null) end
           order by a.slot_start)
      from public.gl_slot_actions a where a.slot_date >= p_from), '[]'::jsonb),
    'dismissed', coalesce((select jsonb_agg(d.schedule_id) from public.gl_slot_dismissals d where d.username = u.username and d.at > now() - interval '60 days'), '[]'::jsonb));
end $$;

-- gl_slot_action (คืนเป็นเวอร์ชันใน 024-late-confirm.sql)
create or replace function public.gl_slot_action(p_token text, p_schedule_id text, p_action text, p_to text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  u public.gl_users; s jsonb; a public.gl_slot_actions; v_start timestamptz; v_end timestamptz; v_owner text;
  v_to jsonb; v_me jsonb; v_note text := left(coalesce(trim(p_note), ''), 300); saved public.gl_slot_actions;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select x into s from public.gl_published p, jsonb_array_elements(p.data->'schedules') x where p.id = 1 and x->>'id' = p_schedule_id limit 1;
  if s is null then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  v_owner := s->>'hostId';
  v_start := lower(public._gl_slot_range(s)); v_end := upper(public._gl_slot_range(s));
  select * into a from public.gl_slot_actions where schedule_id = p_schedule_id for update;   -- จองพร้อมกัน: คนแรกได้
  if a.schedule_id is null then
    a.schedule_id := p_schedule_id; a.note := '';
  end if;
  a.owner_host_id := coalesce(a.owner_host_id, v_owner); a.owner_name := coalesce(a.owner_name, s->>'hostName');
  a.slot_date := (s->>'date')::date; a.slot_start := v_start;

  if p_action = 'CONFIRM' and u.host_id is not null and u.host_id = public._gl_slot_cover(a) then
    if now() >= v_end then return jsonb_build_object('ok', false, 'error', 'TOO_LATE'); end if;   -- 024: ยืนยันช้าได้จนจบรอบ
    if a.confirmed_at is null then a.confirmed_at := now(); a.confirmed_by := u.username; end if;   -- คนแทน/คนจองยืนยันเอง
  elsif p_action = 'BOOK' then
    if a.cancel_kind is distinct from 'CANCEL' then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;
    if a.booked_by is not null then return jsonb_build_object('ok', false, 'error', 'TAKEN'); end if;
    if now() >= v_start then return jsonb_build_object('ok', false, 'error', 'TOO_LATE'); end if;
    select x into v_me from public.gl_published p, jsonb_array_elements(p.data->'members') x
     where p.id = 1 and x->>'id' = u.host_id and coalesce((x->>'isHost')::boolean, false) and coalesce((x->>'active')::boolean, true) limit 1;
    if u.host_id is null or v_me is null or u.host_id = a.owner_host_id then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
    -- เวลาชนกับรอบของตัวเอง (รวมรอบที่รับแทน/จองไว้ ไม่รวมที่ยกเลิก)
    if exists (
      select 1 from public.gl_published p cross join lateral jsonb_array_elements(p.data->'schedules') x
        left join public.gl_slot_actions b on b.schedule_id = x->>'id'
       where p.id = 1 and x->>'id' <> p_schedule_id and coalesce(x->>'status', '') <> 'CANCELLED'
         and coalesce(public._gl_slot_cover(b), x->>'hostId') = u.host_id
         and not (coalesce(b.cancel_kind, '') = 'NO_SHOW' or (coalesce(b.cancel_kind, '') = 'CANCEL' and b.booked_by is null))
         and public._gl_slot_range(x) && tstzrange(v_start, v_end)) then
      return jsonb_build_object('ok', false, 'error', 'CLASH');
    end if;
    a.booked_by := u.host_id; a.booked_by_name := coalesce(nullif(v_me->>'nickname', ''), v_me->>'name'); a.booked_at := now();
    a.confirmed_at := null; a.confirmed_by := null;
  elsif p_action in ('CONFIRM', 'CANCEL', 'HANDOVER', 'WITHDRAW') then
    if u.host_id is distinct from a.owner_host_id then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
    -- 024: ยืนยันพร้อมไลฟ์ได้จนจบรอบ (ยืนยันช้า) · ยกเลิก / แจ้งคนแทน / ถอนคำขอ ยังต้องทำก่อนรอบเริ่ม
    if now() >= (case when p_action = 'CONFIRM' then v_end else v_start end) then return jsonb_build_object('ok', false, 'error', 'TOO_LATE'); end if;
    if p_action = 'WITHDRAW' then
      if a.handover_status is distinct from 'PENDING' then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;
      a.handover_status := 'WITHDRAWN'; a.handover_answered_at := now();
    else
      if a.cancel_kind is not null or a.handover_status = 'PENDING' or s->>'status' = 'CANCELLED' then
        return jsonb_build_object('ok', false, 'error', 'BAD_STATUS');
      end if;
      if p_action = 'CONFIRM' then
        if a.confirmed_at is null then a.confirmed_at := now(); a.confirmed_by := u.username; end if;
      elsif p_action = 'CANCEL' then
        a.cancel_kind := 'CANCEL'; a.cancelled_at := now(); a.cancel_lead := public._gl_cancel_lead(v_start, now()); a.note := v_note;
      else
        select x into v_to from public.gl_published p, jsonb_array_elements(p.data->'members') x
         where p.id = 1 and x->>'id' = p_to and coalesce((x->>'isHost')::boolean, false) and coalesce((x->>'active')::boolean, true) limit 1;
        if v_to is null or p_to = a.owner_host_id then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
        a.handover_to := p_to; a.handover_to_name := coalesce(nullif(v_to->>'nickname', ''), v_to->>'name');
        a.handover_status := 'PENDING'; a.handover_at := now(); a.handover_answered_at := null; a.note := v_note;
      end if;
    end if;
  elsif p_action in ('ACCEPT', 'DECLINE') then
    if a.handover_status is distinct from 'PENDING' then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;
    if u.host_id is distinct from a.handover_to then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
    if now() >= v_start then return jsonb_build_object('ok', false, 'error', 'TOO_LATE'); end if;
    a.handover_answered_at := now();
    if p_action = 'ACCEPT' then
      a.handover_status := 'ACCEPTED'; a.cancel_kind := 'HANDOVER'; a.cancelled_at := a.handover_at;
      a.cancel_lead := public._gl_cancel_lead(v_start, a.handover_at);
      a.confirmed_at := null; a.confirmed_by := null;
    else
      a.handover_status := 'DECLINED';
    end if;
  elsif p_action in ('NO_SHOW', 'RESET') then
    if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
    if p_action = 'NO_SHOW' then
      if now() < v_start or a.cancel_kind is not null
         or exists (select 1 from public.live_reports r where r.schedule_id = p_schedule_id) then
        return jsonb_build_object('ok', false, 'error', 'BAD_STATUS');
      end if;
      a.cancel_kind := 'NO_SHOW'; a.cancelled_at := now(); a.cancel_lead := 'NO_SHOW'; a.note := v_note;
    else
      a.cancel_kind := null; a.cancelled_at := null; a.cancel_lead := null; a.note := '';
      a.booked_by := null; a.booked_by_name := null; a.booked_at := null;
      if a.handover_status = 'PENDING' or a.handover_status = 'ACCEPTED' then a.handover_status := 'WITHDRAWN'; a.handover_answered_at := now(); end if;
    end if;
  else
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;

  a.updated_by := u.username; a.updated_at := now();
  insert into public.gl_slot_actions values (a.*)
  on conflict (schedule_id) do update set
    owner_host_id = excluded.owner_host_id, owner_name = excluded.owner_name, confirmed_at = excluded.confirmed_at, confirmed_by = excluded.confirmed_by,
    cancel_kind = excluded.cancel_kind, cancelled_at = excluded.cancelled_at, cancel_lead = excluded.cancel_lead, note = excluded.note,
    handover_to = excluded.handover_to, handover_to_name = excluded.handover_to_name, handover_status = excluded.handover_status,
    handover_at = excluded.handover_at, handover_answered_at = excluded.handover_answered_at,
    slot_date = excluded.slot_date, slot_start = excluded.slot_start, updated_by = excluded.updated_by, updated_at = excluded.updated_at,
    booked_by = excluded.booked_by, booked_by_name = excluded.booked_by_name, booked_at = excluded.booked_at
  returning * into saved;
  insert into public.gl_slot_action_log (schedule_id, action, data, by_user) values (p_schedule_id, p_action, to_jsonb(saved), u.username);
  return jsonb_build_object('ok', true, 'row', to_jsonb(saved));
end $$;

-- gl_report_save (คืนเป็นเวอร์ชันใน 033-live-report-admin.sql)
create or replace function public.gl_report_save(p_token text, p_report jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  u public.gl_users; ex public.live_reports; v_owner text; st text; v_live text; saved public.live_reports;
  m1 int; m2 int; s1 numeric; s2 numeric; v_sales numeric; v_slot int; v_min int; v_gs int; v_ge int;
  v_claim boolean; v_bstatus text; v_bby text; v_bat timestamptz; v_blind boolean;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select * into ex from public.live_reports where schedule_id = p_report->>'schedule_id';
  v_owner := coalesce(ex.host_id, p_report->>'host_id');
  if not (u.role = 'ADMIN' or u.host_id = v_owner or (ex.schedule_id is not null and u.host_id = ex.live_host_id)
          or exists (select 1 from public.gl_slot_actions a where a.schedule_id = p_report->>'schedule_id'
                       and public._gl_slot_cover(a) = u.host_id)) then
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;
  st := p_report->>'status';
  if st not in ('DONE', 'PARTIAL', 'RELIVE') then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;
  v_live := coalesce(nullif(p_report->>'live_host_id', ''), ex.live_host_id, v_owner);
  -- แอดมินที่ไม่ใช่คนไลฟ์รอบนี้ = ไม่เห็นยอด จึงไม่ต้องกรอกยอด
  v_blind := u.role = 'ADMIN' and coalesce(u.host_id, '') <> v_live;

  v_slot := (((split_part(p_report->>'end_time', ':', 1)::int * 60 + split_part(p_report->>'end_time', ':', 2)::int)
             - (split_part(p_report->>'start_time', ':', 1)::int * 60 + split_part(p_report->>'start_time', ':', 2)::int)) + 1440) % 1440;
  if v_slot = 0 then v_slot := 1440; end if;
  v_min := ceil(v_slot * public._gl_setting_int('report.min_per_2h', 110) / 120.0);
  v_gs := public._gl_setting_int('report.grace_start_min', public._gl_setting_int('report.grace_min', 10));
  v_ge := public._gl_setting_int('report.grace_end_min', public._gl_setting_int('report.grace_min', 10));

  if st = 'RELIVE' then
    m1 := nullif(p_report->>'relive_min1', '')::int; m2 := nullif(p_report->>'relive_min2', '')::int;
    s1 := nullif(p_report->>'relive_sales1', '')::numeric; s2 := nullif(p_report->>'relive_sales2', '')::numeric;
    if coalesce(m1, 0) <= 0 or coalesce(m2, 0) <= 0 or m1 + m2 > v_slot + v_gs + v_ge then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
    if v_blind and s1 is null and s2 is null then
      s1 := ex.relive_sales1; s2 := ex.relive_sales2;   -- คงยอดเดิมของ MC
    elsif s1 is null or s2 is null then return jsonb_build_object('ok', false, 'error', 'NO_SALES'); end if;
    if m1 + m2 < v_min and coalesce(trim(p_report->>'note'), '') = '' then return jsonb_build_object('ok', false, 'error', 'NO_NOTE'); end if;
    v_sales := case when s1 is null and s2 is null then ex.sales else coalesce(s1, 0) + coalesce(s2, 0) end;
  else
    if (p_report->>'sales') is null then
      if not v_blind then return jsonb_build_object('ok', false, 'error', 'NO_SALES'); end if;
      v_sales := ex.sales;                               -- คงยอดเดิมของ MC
    else
      v_sales := (p_report->>'sales')::numeric;
    end if;
    if st = 'PARTIAL' and coalesce(trim(p_report->>'note'), '') = '' then return jsonb_build_object('ok', false, 'error', 'NO_NOTE'); end if;
  end if;

  v_claim := coalesce((p_report->>'bonus_claim')::boolean, false)
             and public._gl_bonus_eligible(p_report->>'platform', p_report->>'start_time', p_report->>'end_time');
  if not v_claim then
    v_bstatus := null; v_bby := null; v_bat := null;
  elsif u.role = 'ADMIN' then
    if ex.bonus_status = 'APPROVED' then v_bstatus := ex.bonus_status; v_bby := ex.bonus_by; v_bat := ex.bonus_at;
    else v_bstatus := 'APPROVED'; v_bby := u.username; v_bat := now(); end if;
  elsif coalesce(ex.bonus_claim, false) then
    v_bstatus := coalesce(ex.bonus_status, 'PENDING'); v_bby := ex.bonus_by; v_bat := ex.bonus_at;
  else
    v_bstatus := 'PENDING'; v_bby := null; v_bat := null;
  end if;

  insert into public.live_reports as t (
    schedule_id, platform, shop_id, shop_name, date, start_time, end_time, host_id, host_name,
    status, live_host_id, live_host_name, actual_start, actual_end, sales, note, recorded_by, recorded_by_name,
    relive_min1, relive_min2, relive_sales1, relive_sales2, bonus_claim, bonus_status, bonus_by, bonus_at, recorded_by_admin)
  values (
    p_report->>'schedule_id', p_report->>'platform', p_report->>'shop_id', p_report->>'shop_name', (p_report->>'date')::date,
    p_report->>'start_time', p_report->>'end_time', v_owner, coalesce(ex.host_name, p_report->>'host_name'),
    st, v_live, coalesce(nullif(p_report->>'live_host_name', ''), v_live),
    case when st = 'PARTIAL' then p_report->>'actual_start' end, case when st = 'PARTIAL' then p_report->>'actual_end' end,
    v_sales, left(coalesce(trim(p_report->>'note'), ''), 500), coalesce(u.host_id, u.username), u.display_name,
    case when st = 'RELIVE' then m1 end, case when st = 'RELIVE' then m2 end, case when st = 'RELIVE' then s1 end, case when st = 'RELIVE' then s2 end,
    v_claim, v_bstatus, v_bby, v_bat, u.role = 'ADMIN' and coalesce(u.host_id, '') <> v_live)
  on conflict (schedule_id) do update set
    status = excluded.status, live_host_id = excluded.live_host_id, live_host_name = excluded.live_host_name,
    actual_start = excluded.actual_start, actual_end = excluded.actual_end, sales = excluded.sales, note = excluded.note,
    relive_min1 = excluded.relive_min1, relive_min2 = excluded.relive_min2, relive_sales1 = excluded.relive_sales1, relive_sales2 = excluded.relive_sales2,
    bonus_claim = excluded.bonus_claim, bonus_status = excluded.bonus_status, bonus_by = excluded.bonus_by, bonus_at = excluded.bonus_at,
    recorded_by = excluded.recorded_by, recorded_by_name = excluded.recorded_by_name, recorded_by_admin = excluded.recorded_by_admin, updated_at = now()
  returning * into saved;

  insert into public.live_report_log (schedule_id, action, data, by_host) values (saved.schedule_id, 'save', to_jsonb(saved), u.username);
  return jsonb_build_object('ok', true, 'report', public._gl_report_view(saved, u));
end $$;

-- gl_report_clear (คืนเป็นเวอร์ชันใน 003-login.sql)
create or replace function public.gl_report_clear(p_token text, p_schedule_id text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; ex public.live_reports;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select * into ex from public.live_reports where schedule_id = p_schedule_id;
  if not found then return jsonb_build_object('ok', true); end if;
  if not (u.role = 'ADMIN' or u.host_id = ex.host_id or u.host_id = ex.live_host_id) then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  insert into public.live_report_log (schedule_id, action, data, by_host) values (p_schedule_id, 'clear', to_jsonb(ex), u.username);
  delete from public.live_reports where schedule_id = p_schedule_id;
  return jsonb_build_object('ok', true);
end $$;

-- gl_report_remind (คืนเป็นเวอร์ชันใน 033-live-report-admin.sql)
create or replace function public.gl_report_remind(p_token text, p_schedule_id text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; x jsonb; b public.gl_slot_actions; v_host text; v_name text; v_start timestamptz; n int; v_what text; saved public.gl_report_nudges;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  select e into x from public.gl_published p cross join lateral jsonb_array_elements(p.data->'schedules') e
   where p.id = 1 and e->>'id' = p_schedule_id limit 1;
  if x is null then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  select * into b from public.gl_slot_actions where schedule_id = p_schedule_id;
  v_start := lower(public._gl_slot_range(x));
  if now() < v_start or coalesce(x->>'status', '') = 'CANCELLED'
     or b.cancel_kind = 'NO_SHOW' or (b.cancel_kind = 'CANCEL' and b.booked_by is null)
     or exists (select 1 from public.live_reports r where r.schedule_id = p_schedule_id) then
    return jsonb_build_object('ok', false, 'error', 'BAD_STATUS');
  end if;
  if exists (select 1 from public.gl_report_nudges where schedule_id = p_schedule_id and created_at > now() - interval '30 minutes') then
    return jsonb_build_object('ok', false, 'error', 'TOO_MANY');
  end if;
  v_host := coalesce(public._gl_slot_cover(b), x->>'hostId');
  v_name := case when v_host = x->>'hostId' then coalesce(x->>'hostName', v_host)
                 when b.cancel_kind = 'CANCEL' then coalesce(b.booked_by_name, v_host) else coalesce(b.handover_to_name, v_host) end;
  select count(*) into n from public.gl_push_subs s join public.gl_users gu on gu.username = s.username where gu.host_id = v_host and gu.active;
  if n = 0 then return jsonb_build_object('ok', false, 'error', 'NO_DEVICE'); end if;
  v_what := to_char((x->>'date')::date, 'DD/MM') || ' ' || (x->>'startTime') || '–' || (x->>'endTime') || ' · '
            || (case when x->>'platform' = 'SHOPEE' then 'Shopee' else 'TikTok' end) || ' · ' || coalesce(x->>'shopName', '');
  insert into public.gl_report_nudges (schedule_id, slot_date, host_id, host_name, what, sent_by, sent_by_name)
  values (p_schedule_id, (x->>'date')::date, v_host, v_name, v_what, u.username, u.display_name)
  returning * into saved;
  return jsonb_build_object('ok', true, 'devices', n, 'row', to_jsonb(saved));
end $$;

-- gl_report_nudges_list (คืนเป็นเวอร์ชันใน 033-live-report-admin.sql)
create or replace function public.gl_report_nudges_list(p_token text, p_from date)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  return jsonb_build_object('ok', true, 'rows', coalesce((
    select jsonb_agg(to_jsonb(n) order by n.created_at) from public.gl_report_nudges n where n.slot_date >= p_from), '[]'::jsonb));
end $$;

-- gl_list_users (คืนเป็นเวอร์ชันใน 003-login.sql)
create or replace function public.gl_list_users(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  return jsonb_build_object('ok', true, 'users', coalesce((
    select jsonb_agg(public._gl_user_json(x) || jsonb_build_object(
             'locked', coalesce(x.locked_until > now(), false),
             'last_seen', (select max(s.last_seen) from public.gl_sessions s where s.username = x.username))
           order by x.role, x.username)
      from public.gl_users x), '[]'::jsonb));
end $$;

-- gl_mc_color_set (คืนเป็นเวอร์ชันใน 030-mc-colors.sql)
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

-- gl_user_platforms_set (คืนเป็นเวอร์ชันใน 023-mc-platforms.sql)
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

-- gl_signup_list (คืนเป็นเวอร์ชันใน 031-signup-requests.sql)
create or replace function public.gl_signup_list(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  return jsonb_build_object('ok', true, 'requests', coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', x.id, 'username', x.username, 'display_name', x.display_name, 'note', x.note, 'status', x.status,
             'host_id', x.host_id, 'role', x.role, 'reason', x.reason, 'decided_by', x.decided_by, 'decided_at', x.decided_at,
             'created_at', x.created_at, 'username_taken', exists (select 1 from public.gl_users g where g.username = x.username))
           order by (x.status = 'PENDING') desc, coalesce(x.decided_at, x.created_at) desc)
      from (select * from public.gl_signup_requests where status = 'PENDING'
            union all
            (select * from public.gl_signup_requests where status <> 'PENDING' order by decided_at desc limit 30)) x), '[]'::jsonb));
end $$;

-- gl_signup_decide (คืนเป็นเวอร์ชันใน 031-signup-requests.sql)
create or replace function public.gl_signup_decide(p_token text, p_id bigint, p_approve boolean, p_host_id text, p_role text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; r public.gl_signup_requests; h text := nullif(trim(coalesce(p_host_id, '')), ''); saved public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  select * into r from public.gl_signup_requests where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  if r.status <> 'PENDING' then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;

  if not coalesce(p_approve, false) then
    update public.gl_signup_requests
       set status = 'REJECTED', reason = left(trim(coalesce(p_reason, '')), 200), decided_by = u.username, decided_at = now()
     where id = r.id;
    return jsonb_build_object('ok', true, 'status', 'REJECTED');
  end if;

  if coalesce(p_role, '') not in ('ADMIN', 'EMPLOYEE') then return jsonb_build_object('ok', false, 'error', 'BAD_ROLE'); end if;
  if exists (select 1 from public.gl_users where username = r.username) then return jsonb_build_object('ok', false, 'error', 'USERNAME_TAKEN'); end if;
  if h is not null and exists (select 1 from public.gl_users where host_id = h) then return jsonb_build_object('ok', false, 'error', 'HOST_TAKEN'); end if;

  -- ใช้รหัสที่ผู้ขอตั้งเอง จึงไม่ต้องบังคับเปลี่ยนรหัสตอนเข้าครั้งแรก
  insert into public.gl_users (username, display_name, host_id, role, active, pass_hash, must_change)
  values (r.username, r.display_name, h, p_role, true, r.pass_hash, false)
  returning * into saved;
  update public.gl_signup_requests
     set status = 'APPROVED', host_id = h, role = p_role, decided_by = u.username, decided_at = now()
   where id = r.id;
  return jsonb_build_object('ok', true, 'status', 'APPROVED', 'user', public._gl_user_json(saved));
end $$;

-- gl_save_user (คืนเป็นเวอร์ชันใน 003-login.sql)
create or replace function public.gl_save_user(p_token text, p_username text, p_display_name text, p_host_id text, p_role text, p_active boolean, p_password text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; uname text := lower(trim(coalesce(p_username, ''))); ex public.gl_users; saved public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if uname !~ '^[a-z0-9._-]{3,32}$' then return jsonb_build_object('ok', false, 'error', 'BAD_USERNAME'); end if;
  if coalesce(p_role, '') not in ('ADMIN', 'EMPLOYEE') then return jsonb_build_object('ok', false, 'error', 'BAD_ROLE'); end if;
  if p_password is not null and length(p_password) < 6 then return jsonb_build_object('ok', false, 'error', 'WEAK'); end if;
  if uname = u.username and (p_role <> 'ADMIN' or not coalesce(p_active, true)) then
    return jsonb_build_object('ok', false, 'error', 'SELF_LOCKOUT');
  end if;
  if nullif(trim(coalesce(p_host_id, '')), '') is not null and exists (select 1 from public.gl_users where host_id = trim(p_host_id) and username <> uname) then
    return jsonb_build_object('ok', false, 'error', 'HOST_TAKEN');
  end if;
  select * into ex from public.gl_users where username = uname;
  if not found then
    if p_password is null then return jsonb_build_object('ok', false, 'error', 'NEED_PASSWORD'); end if;
    insert into public.gl_users (username, display_name, host_id, role, active, pass_hash, must_change)
    values (uname, coalesce(nullif(trim(p_display_name), ''), uname), nullif(trim(coalesce(p_host_id, '')), ''), p_role, coalesce(p_active, true), crypt(p_password, gen_salt('bf')), true)
    returning * into saved;
  else
    update public.gl_users set
      display_name = coalesce(nullif(trim(p_display_name), ''), display_name),
      host_id = nullif(trim(coalesce(p_host_id, '')), ''),
      role = p_role, active = coalesce(p_active, true),
      pass_hash = case when p_password is null then pass_hash else crypt(p_password, gen_salt('bf')) end,
      must_change = case when p_password is null then must_change else true end,
      failed = case when p_password is null then failed else 0 end,
      locked_until = case when p_password is null then locked_until else null end,
      updated_at = now()
    where username = uname returning * into saved;
    if p_password is not null or not saved.active then delete from public.gl_sessions where username = uname; end if;
  end if;
  return jsonb_build_object('ok', true, 'user', public._gl_user_json(saved));
end $$;

-- gl_set_shop_hidden (คืนเป็นเวอร์ชันใน 004-hidden-shops.sql)
create or replace function public.gl_set_shop_hidden(p_token text, p_shop_id text, p_hidden boolean)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if coalesce(trim(p_shop_id), '') = '' then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;
  if p_hidden then
    insert into public.gl_hidden_shops (shop_id, hidden_by) values (p_shop_id, u.username)
    on conflict (shop_id) do update set hidden_by = excluded.hidden_by, hidden_at = now();
  else
    delete from public.gl_hidden_shops where shop_id = p_shop_id;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- gl_settings_set (คืนเป็นเวอร์ชันใน 015-commission-platform.sql)
create or replace function public.gl_settings_set(p_token text, p_key text, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; v numeric;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if jsonb_typeof(p_value) <> 'number' then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  v := (p_value #>> '{}')::numeric;
  if not public._gl_setting_ok(p_key, v) then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  insert into public.gl_settings (key, value, updated_by, updated_at) values (p_key, to_jsonb(v), u.username, now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- gl_settings_set_many (คืนเป็นเวอร์ชันใน 015-commission-platform.sql)
create or replace function public.gl_settings_set_many(p_token text, p_values jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; k text; j jsonb;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if jsonb_typeof(p_values) <> 'object' then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  for k, j in select * from jsonb_each(p_values) loop
    if jsonb_typeof(j) <> 'number' or not public._gl_setting_ok(k, (j #>> '{}')::numeric) then
      return jsonb_build_object('ok', false, 'error', 'BAD_DATA', 'key', k);
    end if;
  end loop;
  insert into public.gl_settings (key, value, updated_by, updated_at)
  select key, to_jsonb((value #>> '{}')::numeric), u.username, now() from jsonb_each(p_values)
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- gl_settings_get (คืนเป็นเวอร์ชันใน 014-commission.sql)
create or replace function public.gl_settings_get(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'settings', coalesce((
    select jsonb_object_agg(key, value) from public.gl_settings
     where u.role = 'ADMIN' or key not like 'commission.%' or key in ('commission.work_start', 'commission.work_end')), '{}'::jsonb));
end $$;

-- gl_holiday_save (คืนเป็นเวอร์ชันใน 019-holidays.sql)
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

-- gl_holiday_delete (คืนเป็นเวอร์ชันใน 019-holidays.sql)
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

-- gl_holidays_list (คืนเป็นเวอร์ชันใน 019-holidays.sql)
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

-- gl_commission_get (คืนเป็นเวอร์ชันใน 016-mc-work-schedule.sql)
create or replace function public.gl_commission_get(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; t text; other text; me jsonb;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role = 'ADMIN' then
    return jsonb_build_object('ok', true, 'schedules', true,
      'types', coalesce((select jsonb_agg(jsonb_build_object('host_id', host_id, 'mc_type', mc_type,
                  'work_days', work_days, 'work_start', work_start, 'work_end', work_end) order by host_id) from public.gl_mc_commission), '[]'::jsonb),
      'config', coalesce((select jsonb_object_agg(key, value) from public.gl_settings where key like 'commission.%'), '{}'::jsonb));
  end if;
  if u.host_id is null then return jsonb_build_object('ok', true, 'schedules', true, 'types', '[]'::jsonb, 'config', '{}'::jsonb); end if;
  t := public._gl_mc_type(u.host_id);
  other := case t when 'INTERNAL' then '.freelance.' else '.internal.' end;
  select jsonb_build_object('host_id', u.host_id, 'mc_type', t, 'work_days', c.work_days, 'work_start', c.work_start, 'work_end', c.work_end)
    into me from public.gl_mc_commission c where c.host_id = u.host_id;
  if me is null then
    me := jsonb_build_object('host_id', u.host_id, 'mc_type', t, 'work_days', 'MON_FRI', 'work_start', 480, 'work_end', 960);
  end if;
  return jsonb_build_object('ok', true, 'schedules', true,
    'types', jsonb_build_array(me),
    'config', coalesce((select jsonb_object_agg(key, value) from public.gl_settings where key like 'commission.%' and position(other in key) = 0), '{}'::jsonb));
end $$;

-- gl_commission_set_type (คืนเป็นเวอร์ชันใน 015-commission-platform.sql)
create or replace function public.gl_commission_set_type(p_token text, p_host_ids text[], p_type text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; n int;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_type not in ('INTERNAL', 'FREELANCE') or coalesce(array_length(p_host_ids, 1), 0) = 0 or array_length(p_host_ids, 1) > 500 then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  insert into public.gl_mc_commission (host_id, mc_type, updated_by, updated_at)
  select distinct trim(h), p_type, u.username, now() from unnest(p_host_ids) h where coalesce(trim(h), '') <> ''
  on conflict (host_id) do update set mc_type = excluded.mc_type, updated_by = excluded.updated_by, updated_at = now();
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'count', n);
end $$;

-- gl_commission_set_mc (คืนเป็นเวอร์ชันใน 014-commission.sql)
create or replace function public.gl_commission_set_mc(p_token text, p_host_id text, p_type text, p_rate_in numeric, p_rate_out numeric)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if coalesce(trim(p_host_id), '') = '' or p_type not in ('INTERNAL', 'FREELANCE')
     or (p_rate_in is not null and (p_rate_in < 0 or p_rate_in > 50 or p_rate_in <> round(p_rate_in, 2)))
     or (p_rate_out is not null and (p_rate_out < 0 or p_rate_out > 50 or p_rate_out <> round(p_rate_out, 2))) then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  insert into public.gl_mc_commission (host_id, mc_type, rate_in, rate_out, updated_by, updated_at)
  values (trim(p_host_id), p_type, p_rate_in, p_rate_out, u.username, now())
  on conflict (host_id) do update set mc_type = excluded.mc_type, rate_in = excluded.rate_in, rate_out = excluded.rate_out,
    updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- gl_commission_recalc (คืนเป็นเวอร์ชันใน 015-commission-platform.sql)
create or replace function public.gl_commission_recalc(p_token text, p_from date)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; n int;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_from is null then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  update public.live_reports set commission = null where date >= p_from and sales is not null;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'count', n);
end $$;

-- gl_mc_schedule_set (คืนเป็นเวอร์ชันใน 016-mc-work-schedule.sql)
create or replace function public.gl_mc_schedule_set(p_token text, p_host_ids text[], p_days text, p_start int, p_end int)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; n int;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_days not in ('MON_FRI', 'MON_SAT') or p_start is null or p_end is null
     or p_start < 0 or p_start > 1439 or p_end < 1 or p_end > 1440 or p_start >= p_end
     or coalesce(array_length(p_host_ids, 1), 0) = 0 or array_length(p_host_ids, 1) > 500 then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;
  insert into public.gl_mc_commission (host_id, work_days, work_start, work_end, updated_by, updated_at)
  select distinct trim(h), p_days, p_start, p_end, u.username, now() from unnest(p_host_ids) h where coalesce(trim(h), '') <> ''
  on conflict (host_id) do update set work_days = excluded.work_days, work_start = excluded.work_start, work_end = excluded.work_end,
    updated_by = excluded.updated_by, updated_at = now();
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'count', n);
end $$;

-- gl_report_bonus (คืนเป็นเวอร์ชันใน 032-mc-sales-private.sql)
create or replace function public.gl_report_bonus(p_token text, p_schedule_id text, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; saved public.live_reports;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  update public.live_reports
     set bonus_status = case when p_approve then 'APPROVED' else 'REJECTED' end, bonus_by = u.username, bonus_at = now(), updated_at = now()
   where schedule_id = p_schedule_id and bonus_claim
  returning * into saved;
  if saved.schedule_id is null then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  insert into public.live_report_log (schedule_id, action, data, by_host)
  values (saved.schedule_id, case when p_approve then 'bonus_approve' else 'bonus_reject' end, to_jsonb(saved), u.username);
  return jsonb_build_object('ok', true, 'report', public._gl_report_view(saved, u));
end $$;

-- gl_announcement_save (คืนเป็นเวอร์ชันใน 012-announcements.sql)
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

-- gl_announcements_list (คืนเป็นเวอร์ชันใน 012-announcements.sql)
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

-- gl_feedback_list (คืนเป็นเวอร์ชันใน 007-feedback.sql)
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

-- gl_feedback_image (คืนเป็นเวอร์ชันใน 007-feedback.sql)
create or replace function public.gl_feedback_image(p_token text, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; v text;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select image into v from public.gl_feedback where id = p_id and (u.role = 'ADMIN' or username = u.username);
  return jsonb_build_object('ok', true, 'image', coalesce(v, ''));
end $$;

-- gl_feedback_update (คืนเป็นเวอร์ชันใน 007-feedback.sql)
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

do $$ begin
  if to_regprocedure('public.gl_my_sales(text, text, date)') is not null then
    grant execute on function public.gl_my_sales(text, text, date) to anon, authenticated;
  end if;
end $$;
revoke execute on function public.gl_admin_perms_set(text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.gl_audit_list(text, date, date, text, text, int) from public, anon, authenticated;

commit;
