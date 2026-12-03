-- Optional cutover for future publishes only. Run after 009, parity checks,
-- and successful staging tests of sync, ERROR_KEPT, and admin publish.
begin;
create or replace function public._gl_project_published_trigger()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._gl_project_published_data(new.data);
  return new;
end $$;
revoke all on function public._gl_project_published_trigger() from public, anon, authenticated;
drop trigger if exists gl_project_published on public.gl_published;
create trigger gl_project_published after insert or update of data on public.gl_published
for each row execute function public._gl_project_published_trigger();
-- Catch any publish that happened between 009 backfill and this activation.
-- This also verifies the latest snapshot before the trigger becomes permanent.
select public._gl_project_published_data(data) from public.gl_published where id = 1;
commit;
