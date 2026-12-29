-- ย้อนกลับขั้นที่ 39 → กลับไปใช้ "ทำในแอปตั้งแต่เดือน" (schedule.app_from) อย่างเดียว
-- เดือนที่เลือก Google Sheets ไว้ตั้งแต่ app_from เป็นต้นไปจะกลับเป็นทำในแอป · รอบที่มีอยู่ในระบบคงไว้

begin;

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

create or replace function public.gl_sync_previous(p_key text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from public.gl_sync_keys where key_hash = encode(digest(coalesce(p_key, ''), 'sha256'), 'hex')) then
    return jsonb_build_object('ok', false, 'error', 'BAD_KEY');
  end if;
  return jsonb_build_object('ok', true, 'data', (select data from public.gl_published where id = 1), 'appFrom', public._gl_app_from());
end $$;

create or replace function public.gl_plan_get(p_token text, p_platform text default null, p_month text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; d public.gl_schedule_drafts;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if not public._gl_can(u, 'schedule', 'view') then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_platform is not null and p_month is not null then
    select * into d from public.gl_schedule_drafts where platform = p_platform and month = p_month;
  end if;
  return jsonb_build_object('ok', true, 'app_from', public._gl_app_from(),
    'draft', case when d.platform is null then null else jsonb_build_object('rows', d.rows, 'shops', d.shops, 'members', d.members, 'updated_by', d.updated_by, 'updated_at', d.updated_at) end);
end $$;

create or replace function public.gl_plan_save_draft(p_token text, p_platform text, p_month text, p_rows jsonb, p_shops jsonb, p_members jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; saved public.gl_schedule_drafts;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if not public._gl_can(u, 'schedule', 'manage') then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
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

create or replace function public.gl_plan_publish(p_token text, p_platform text, p_month text, p_rows jsonb, p_shops jsonb, p_members jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  u public.gl_users; p public.gl_published; d jsonb;
  v_old jsonb; v_others jsonb; v_new jsonb; v_removed text[]; v_added text[]; v_bad text[];
  v_shops jsonb; v_members jsonb; v_now timestamptz := now(); v_src text;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if not public._gl_can(u, 'schedule', 'manage') then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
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

drop function if exists public.gl_plan_set_source(text, text, text, text);
drop function if exists public._gl_is_app(text, text);
drop function if exists public._gl_plan_sources();
delete from public.gl_settings where key = 'schedule.sources';

commit;
