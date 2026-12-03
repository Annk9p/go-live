-- Additive projection of the schedule currently stored in gl_published.data.
-- Run after 003-login.sql and 004-hidden-shops.sql. This does not switch app reads.
-- The existing JSONB row, accounts, reports, and audit history remain untouched.

begin;

create table if not exists public.gl_data_shops (
  id text primary key,
  platform text not null check (platform in ('SHOPEE', 'TIKTOK')),
  name text not null,
  active boolean not null,
  sort_order integer not null,
  created_at timestamptz,
  unique (id, platform)
);

create table if not exists public.gl_data_members (
  id text primary key,
  name text not null,
  nickname text not null default '',
  email text not null default '',
  role text not null check (role in ('ADMIN', 'EMPLOYEE')),
  is_host boolean not null,
  color text not null,
  active boolean not null
);

create table if not exists public.gl_data_schedules (
  id text primary key,
  date date not null,
  start_time text not null check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time text not null check (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  platform text not null check (platform in ('SHOPEE', 'TIKTOK')),
  shop_id text not null,
  shop_name text not null,
  host_id text not null references public.gl_data_members(id) deferrable initially deferred,
  host_name text not null,
  status text not null check (status in ('SCHEDULED', 'LIVE', 'DONE', 'CANCELLED')),
  source text not null,
  import_ref text,
  updated_at timestamptz,
  check (ends_at > starts_at),
  foreign key (shop_id, platform) references public.gl_data_shops(id, platform) deferrable initially deferred
);
create index if not exists gl_data_schedules_date_idx on public.gl_data_schedules (date);
create index if not exists gl_data_schedules_shop_date_idx on public.gl_data_schedules (shop_id, date);
create index if not exists gl_data_schedules_host_date_idx on public.gl_data_schedules (host_id, date);
create index if not exists gl_data_schedules_range_idx on public.gl_data_schedules (starts_at, ends_at);

alter table public.gl_data_shops enable row level security;
alter table public.gl_data_members enable row level security;
alter table public.gl_data_schedules enable row level security;
revoke all on public.gl_data_shops, public.gl_data_members, public.gl_data_schedules from anon, authenticated;

-- Provision and backfill only. The publish trigger is activated separately in
-- 011 after staging parity and publish behavior have been verified.
-- Do not link gl_users, live_reports or gl_hidden_shops with FKs here: their IDs can
-- legitimately refer to people/rounds/shops absent from the latest sheet snapshot.
create or replace function public._gl_project_published_data(d jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if jsonb_typeof(d -> 'shops') is distinct from 'array'
     or jsonb_typeof(d -> 'members') is distinct from 'array'
     or jsonb_typeof(d -> 'schedules') is distinct from 'array' then
    raise exception 'published shops, members and schedules must be arrays';
  end if;

  insert into public.gl_data_shops (id, platform, name, active, sort_order, created_at)
  select x->>'id', x->>'platform', x->>'name', (x->>'active')::boolean,
         (x->>'sortOrder')::integer, nullif(x->>'createdAt', '')::timestamptz
    from jsonb_array_elements(d->'shops') x
  on conflict (id) do update set platform = excluded.platform, name = excluded.name,
    active = excluded.active, sort_order = excluded.sort_order, created_at = excluded.created_at;

  insert into public.gl_data_members (id, name, nickname, email, role, is_host, color, active)
  select x->>'id', x->>'name', coalesce(x->>'nickname', ''), coalesce(x->>'email', ''),
         x->>'role', (x->>'isHost')::boolean, x->>'color', (x->>'active')::boolean
    from jsonb_array_elements(d->'members') x
  on conflict (id) do update set name = excluded.name, nickname = excluded.nickname,
    email = excluded.email, role = excluded.role, is_host = excluded.is_host,
    color = excluded.color, active = excluded.active;

  insert into public.gl_data_schedules
    (id, date, start_time, end_time, starts_at, ends_at, platform, shop_id, shop_name, host_id,
     host_name, status, source, import_ref, updated_at)
  select x->>'id', (x->>'date')::date, x->>'startTime', x->>'endTime',
         ((x->>'date')::date + (x->>'startTime')::time) at time zone 'Asia/Bangkok',
         (((x->>'date')::date + case when (x->>'endTime')::time <= (x->>'startTime')::time then 1 else 0 end)
           + (x->>'endTime')::time) at time zone 'Asia/Bangkok',
         x->>'platform', x->>'shopId', x->>'shopName', x->>'hostId',
         x->>'hostName', x->>'status', x->>'source', x->>'importRef',
         nullif(x->>'updatedAt', '')::timestamptz
    from jsonb_array_elements(d->'schedules') x
  on conflict (id) do update set date = excluded.date, start_time = excluded.start_time,
    end_time = excluded.end_time, starts_at = excluded.starts_at, ends_at = excluded.ends_at,
    platform = excluded.platform, shop_id = excluded.shop_id,
    shop_name = excluded.shop_name, host_id = excluded.host_id, host_name = excluded.host_name,
    status = excluded.status, source = excluded.source, import_ref = excluded.import_ref,
    updated_at = excluded.updated_at;

  delete from public.gl_data_schedules s where not exists
    (select 1 from jsonb_array_elements(d->'schedules') x where x->>'id' = s.id);
  delete from public.gl_data_shops s where not exists
    (select 1 from jsonb_array_elements(d->'shops') x where x->>'id' = s.id);
  delete from public.gl_data_members m where not exists
    (select 1 from jsonb_array_elements(d->'members') x where x->>'id' = m.id);
end $$;
revoke all on function public._gl_project_published_data(jsonb) from public, anon, authenticated;

-- Backfill the latest snapshot; gl_published itself is not updated.
select public._gl_project_published_data(data) from public.gl_published where id = 1;

commit;
