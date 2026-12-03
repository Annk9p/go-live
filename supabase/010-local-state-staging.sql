-- Additive staging for browser-local Db exports. Nothing here changes app reads.
-- Run with a privileged PostgreSQL connection after 003-login.sql.
begin;

create table if not exists public.gl_local_exports (
  id uuid primary key default gen_random_uuid(),
  username text not null,
  db_version integer not null,
  current_user_id text not null,
  payload jsonb not null,
  staged_at timestamptz not null default now()
);

create table if not exists public.gl_local_sources (
  export_id uuid not null references public.gl_local_exports(id) on delete cascade,
  id text not null,
  name text not null,
  csv_url text not null,
  platform text not null check (platform in ('SHOPEE', 'TIKTOK')),
  shop_id text not null,
  enabled boolean not null,
  last_hash text,
  last_synced_at timestamptz,
  last_status text,
  primary key (export_id, id)
);

create table if not exists public.gl_local_imports (
  export_id uuid not null references public.gl_local_exports(id) on delete cascade,
  id text not null,
  created_at timestamptz not null,
  trigger_kind text not null check (trigger_kind in ('MANUAL', 'AUTO')),
  source_name text not null,
  scope_month text not null check (scope_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  scope_platform text not null check (scope_platform in ('SHOPEE', 'TIKTOK')),
  scope_shop_id text not null,
  status text not null check (status in ('APPLIED', 'REJECTED', 'SKIPPED_NO_CHANGE', 'ROLLED_BACK')),
  row_count integer not null,
  added integer not null,
  removed integer not null,
  unchanged integer not null,
  error_count integer not null,
  hash text not null,
  actor text not null,
  backup jsonb not null default '[]'::jsonb check (jsonb_typeof(backup) = 'array'),
  rolled_back_at timestamptz,
  primary key (export_id, id)
);

-- Errors can outlive the matching batch in localStorage because the two arrays
-- have independent retention caps. Keep batch_id as data, without an FK.
create table if not exists public.gl_local_import_errors (
  export_id uuid not null references public.gl_local_exports(id) on delete cascade,
  id text not null,
  batch_id text not null,
  created_at timestamptz not null,
  row_number integer not null,
  field text not null,
  message text not null,
  primary key (export_id, id)
);

create table if not exists public.gl_local_settings (
  export_id uuid primary key references public.gl_local_exports(id) on delete cascade,
  value jsonb not null check (jsonb_typeof(value) = 'object')
);

create table if not exists public.gl_local_audit (
  export_id uuid not null references public.gl_local_exports(id) on delete cascade,
  id text not null,
  at timestamptz not null,
  actor text not null,
  action text not null,
  detail text not null,
  primary key (export_id, id)
);

alter table public.gl_local_exports enable row level security;
alter table public.gl_local_sources enable row level security;
alter table public.gl_local_imports enable row level security;
alter table public.gl_local_import_errors enable row level security;
alter table public.gl_local_settings enable row level security;
alter table public.gl_local_audit enable row level security;
revoke all on public.gl_local_exports, public.gl_local_sources, public.gl_local_imports,
  public.gl_local_import_errors, public.gl_local_settings, public.gl_local_audit from anon, authenticated;

-- Privileged admin import only; no browser RPC/grant. One export remains one
-- separate namespace so conflicting browser histories are never merged blindly.
create or replace function public._gl_stage_local_export(p_username text, d jsonb)
returns uuid language plpgsql set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if nullif(trim(p_username), '') is null or jsonb_typeof(d) is distinct from 'object'
     or jsonb_typeof(d->'sources') is distinct from 'array'
     or jsonb_typeof(d->'imports') is distinct from 'array'
     or jsonb_typeof(d->'importErrors') is distinct from 'array'
     or jsonb_typeof(d->'audit') is distinct from 'array'
     or jsonb_typeof(d->'settings') is distinct from 'object' then
    raise exception 'invalid browser-local Db export';
  end if;
  insert into public.gl_local_exports (username, db_version, current_user_id, payload)
  values (p_username, (d->>'version')::integer, d->>'currentUserId', d)
  returning id into v_id;

  insert into public.gl_local_sources
    (export_id, id, name, csv_url, platform, shop_id, enabled, last_hash, last_synced_at, last_status)
  select v_id, x->>'id', x->>'name', x->>'csvUrl', x->>'platform', x->>'shopId',
         (x->>'enabled')::boolean, x->>'lastHash', nullif(x->>'lastSyncedAt', '')::timestamptz, x->>'lastStatus'
    from jsonb_array_elements(d->'sources') x;

  insert into public.gl_local_imports
    (export_id, id, created_at, trigger_kind, source_name, scope_month, scope_platform,
     scope_shop_id, status, row_count, added, removed, unchanged, error_count, hash,
     actor, backup, rolled_back_at)
  select v_id, x->>'id', (x->>'createdAt')::timestamptz, x->>'trigger', x->>'sourceName',
         x->'scope'->>'month', x->'scope'->>'platform', x->'scope'->>'shopId',
         x->>'status', (x->>'rowCount')::integer, (x->>'added')::integer,
         (x->>'removed')::integer, (x->>'unchanged')::integer, (x->>'errorCount')::integer,
         x->>'hash', x->>'actor', coalesce(x->'backup', '[]'::jsonb),
         nullif(x->>'rolledBackAt', '')::timestamptz
    from jsonb_array_elements(d->'imports') x;

  insert into public.gl_local_import_errors
    (export_id, id, batch_id, created_at, row_number, field, message)
  select v_id, x->>'id', x->>'batchId', (x->>'createdAt')::timestamptz,
         (x->>'row')::integer, x->>'field', x->>'message'
    from jsonb_array_elements(d->'importErrors') x;

  insert into public.gl_local_settings (export_id, value) values (v_id, d->'settings');

  insert into public.gl_local_audit (export_id, id, at, actor, action, detail)
  select v_id, x->>'id', (x->>'at')::timestamptz, x->>'actor', x->>'action', x->>'detail'
    from jsonb_array_elements(d->'audit') x;
  return v_id;
end $$;
revoke all on function public._gl_stage_local_export(text, jsonb) from public, anon, authenticated;

commit;
