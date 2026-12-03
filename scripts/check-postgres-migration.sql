-- Read-only verification after supabase/009-relational-schedule.sql.
-- Run with psql -X -v ON_ERROR_STOP=1 -f scripts/check-postgres-migration.sql
-- The DO block raises an error (psql exits nonzero) on missing source or mismatch.
do $$
declare bad integer;
begin
  if not exists (select 1 from public.gl_published where id = 1) then
    raise exception 'gl_published source row id=1 is missing';
  end if;

  select count(*) into bad from (
    select x->>'id' id, x from public.gl_published p, jsonb_array_elements(p.data->'shops') x where p.id = 1
  ) src full join public.gl_data_shops t on t.id = src.id
  where src.id is null or t.id is null
     or src.x->>'platform' is distinct from t.platform
     or src.x->>'name' is distinct from t.name
     or src.x->>'active' is distinct from t.active::text
     or src.x->>'sortOrder' is distinct from t.sort_order::text
     or nullif(src.x->>'createdAt', '')::timestamptz is distinct from t.created_at;
  if bad <> 0 then raise exception 'shop projection mismatch: % row(s)', bad; end if;

  select count(*) into bad from (
    select x->>'id' id, x from public.gl_published p, jsonb_array_elements(p.data->'members') x where p.id = 1
  ) src full join public.gl_data_members t on t.id = src.id
  where src.id is null or t.id is null
     or src.x->>'name' is distinct from t.name
     or coalesce(src.x->>'nickname', '') is distinct from t.nickname
     or coalesce(src.x->>'email', '') is distinct from t.email
     or src.x->>'role' is distinct from t.role
     or src.x->>'isHost' is distinct from t.is_host::text
     or src.x->>'color' is distinct from t.color
     or src.x->>'active' is distinct from t.active::text;
  if bad <> 0 then raise exception 'member projection mismatch: % row(s)', bad; end if;

  select count(*) into bad from (
    select x->>'id' id, x from public.gl_published p, jsonb_array_elements(p.data->'schedules') x where p.id = 1
  ) src full join public.gl_data_schedules t on t.id = src.id
  where src.id is null or t.id is null
     or src.x->>'date' is distinct from to_char(t.date, 'YYYY-MM-DD')
     or src.x->>'startTime' is distinct from t.start_time
     or src.x->>'endTime' is distinct from t.end_time
     or ((src.x->>'date')::date + (src.x->>'startTime')::time) at time zone 'Asia/Bangkok'
        is distinct from t.starts_at
     or (((src.x->>'date')::date + case when (src.x->>'endTime')::time <= (src.x->>'startTime')::time then 1 else 0 end)
          + (src.x->>'endTime')::time) at time zone 'Asia/Bangkok'
        is distinct from t.ends_at
     or src.x->>'platform' is distinct from t.platform
     or src.x->>'shopId' is distinct from t.shop_id
     or src.x->>'shopName' is distinct from t.shop_name
     or src.x->>'hostId' is distinct from t.host_id
     or src.x->>'hostName' is distinct from t.host_name
     or src.x->>'status' is distinct from t.status
     or src.x->>'source' is distinct from t.source
     or src.x->>'importRef' is distinct from t.import_ref
     or nullif(src.x->>'updatedAt', '')::timestamptz is distinct from t.updated_at;
  if bad <> 0 then raise exception 'schedule projection mismatch: % row(s)', bad; end if;

  if (select jsonb_array_length(data->'shops') from public.gl_published where id = 1)
     <> (select count(*) from public.gl_data_shops)
     or (select jsonb_array_length(data->'members') from public.gl_published where id = 1)
     <> (select count(*) from public.gl_data_members)
     or (select jsonb_array_length(data->'schedules') from public.gl_published where id = 1)
     <> (select count(*) from public.gl_data_schedules) then
    raise exception 'projection row counts differ from published JSONB';
  end if;
end $$;

with source as (
  select coalesce(data->'shops', '[]'::jsonb) shops,
         coalesce(data->'members', '[]'::jsonb) members,
         coalesce(data->'schedules', '[]'::jsonb) schedules,
         hash, generated_at
    from public.gl_published where id = 1
)
select hash, generated_at,
       jsonb_array_length(shops) as source_shops,
       (select count(*) from public.gl_data_shops) as pg_shops,
       jsonb_array_length(members) as source_members,
       (select count(*) from public.gl_data_members) as pg_members,
       jsonb_array_length(schedules) as source_schedules,
       (select count(*) from public.gl_data_schedules) as pg_schedules
  from source;

with source_ids as (
  select 'shop' kind, x->>'id' id from public.gl_published p, jsonb_array_elements(p.data->'shops') x where p.id = 1
  union all select 'member', x->>'id' from public.gl_published p, jsonb_array_elements(p.data->'members') x where p.id = 1
  union all select 'schedule', x->>'id' from public.gl_published p, jsonb_array_elements(p.data->'schedules') x where p.id = 1
), projected_ids as (
  select 'shop' kind, id from public.gl_data_shops
  union all select 'member', id from public.gl_data_members
  union all select 'schedule', id from public.gl_data_schedules
)
select coalesce(s.kind, p.kind) kind,
       count(*) filter (where s.id is null) extra_in_projection,
       count(*) filter (where p.id is null) missing_in_projection
  from source_ids s full join projected_ids p on p.kind = s.kind and p.id = s.id
 group by coalesce(s.kind, p.kind) order by 1;

-- These are observations, not automatically invalid rows: the latest sheet can
-- omit old rounds/hosts while historical reports and account links remain valid.
select 'report_schedule_absent_from_latest_sheet' kind, count(*) total
  from public.live_reports r left join public.gl_data_schedules s on s.id = r.schedule_id where s.id is null
union all select 'user_host_absent_from_latest_sheet', count(*)
  from public.gl_users u left join public.gl_data_members m on m.id = u.host_id where u.host_id is not null and m.id is null
union all select 'hidden_shop_absent_from_latest_sheet', count(*)
  from public.gl_hidden_shops h left join public.gl_data_shops s on s.id = h.shop_id where s.id is null;

-- Compare these counts with the recorded pre-migration counts. The projection
-- must not change any of these existing tables.
select 'gl_published' name, count(*) total from public.gl_published
union all select 'live_reports', count(*) from public.live_reports
union all select 'live_report_log', count(*) from public.live_report_log
union all select 'gl_users', count(*) from public.gl_users
union all select 'gl_sessions', count(*) from public.gl_sessions
union all select 'gl_hidden_shops', count(*) from public.gl_hidden_shops
union all select 'gl_avatars', count(*) from public.gl_avatars
union all select 'gl_feedback', count(*) from public.gl_feedback
union all select 'gl_sync_keys', count(*) from public.gl_sync_keys
order by 1;
