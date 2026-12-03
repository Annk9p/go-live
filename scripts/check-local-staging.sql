-- Read-only count check for every browser export staged by 010.
-- psql -X -v ON_ERROR_STOP=1 -f scripts/check-local-staging.sql
do $$
declare bad integer;
begin
  if not exists (select 1 from public.gl_local_exports) then
    raise exception 'no browser-local exports have been staged';
  end if;
  select count(*) into bad from public.gl_local_exports e
   where jsonb_array_length(e.payload->'sources') <> (select count(*) from public.gl_local_sources s where s.export_id = e.id)
      or jsonb_array_length(e.payload->'imports') <> (select count(*) from public.gl_local_imports i where i.export_id = e.id)
      or jsonb_array_length(e.payload->'importErrors') <> (select count(*) from public.gl_local_import_errors i where i.export_id = e.id)
      or jsonb_array_length(e.payload->'audit') <> (select count(*) from public.gl_local_audit a where a.export_id = e.id)
      or not exists (select 1 from public.gl_local_settings s where s.export_id = e.id and s.value = e.payload->'settings');
  if bad <> 0 then raise exception 'browser-local staging mismatch: % export(s)', bad; end if;
end $$;

select id, username, db_version, current_user_id, staged_at,
       jsonb_array_length(payload->'sources') sources,
       jsonb_array_length(payload->'imports') imports,
       jsonb_array_length(payload->'importErrors') import_errors,
       jsonb_array_length(payload->'audit') audit_rows
  from public.gl_local_exports order by staged_at desc;
