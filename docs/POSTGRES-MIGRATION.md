# PostgreSQL migration path

## Current state and scope

Supabase is already PostgreSQL in the running code. `lib/backend.ts` calls Supabase RPCs with a login token; `gl_published.data` holds the current Google Sheets snapshot as JSONB. `live_reports`, `live_report_log`, `gl_users`, `gl_sessions`, `gl_hidden_shops`, `gl_avatars`, and `gl_feedback` are separate PostgreSQL tables. Admin import history, sources, settings, and audit in `lib/store.tsx` are still browser-local.

`prisma/schema.prisma` and `prisma/migrations/0001_init` describe an older Railway model. The app does **not** use Prisma Client. Do not apply that migration to the Supabase database: its `shops`/`members`/`schedules` tables are a different data model, and its `members.email` is unique while published members can have empty email.

`supabase/009-relational-schedule.sql` adds `gl_data_shops`, `gl_data_members`, and `gl_data_schedules` as a relational projection of the existing JSONB snapshot. It keeps the IDs, creates shop/member references, and backfills the latest snapshot. It does **not** activate the publish trigger. Only `supabase/011-activate-relational-schedule.sql`, after staging checks, makes later publishes update the projection in the same transaction. If projection validation then fails, the publish fails and the previous `gl_published` row remains. Disable the trigger (see rollback below) to restore the old sync path while investigating. Reports and account/hidden-shop references intentionally have no FK to the latest snapshot because historical rows or inactive people/shops may no longer be in the sheet.

`supabase/010-local-state-staging.sql` creates separate, private PostgreSQL staging tables for each browser's `sources`, `imports` (including `backup`), `importErrors`, `settings`, and `audit`. The full original `Db` JSON is retained per export, including local shops/members/schedules. Each export has its own UUID namespace; nothing is merged or used by the app yet. This prevents one browser's local settings or history from silently overwriting another's.

## Before applying to a database

1. Confirm the current SQL chain was applied in order: `schema.sql`, `002-private-sales.sql`, `003-login.sql`, then `004` through `008`. These files are manual SQL, not Prisma migrations. Do not rerun `003-login.sql` casually: it rotates the sync key.
2. Take a full PostgreSQL backup with `pg_dump -Fc --no-owner --no-acl "$DATABASE_URL" > go-live-before-009.dump` from a trusted admin machine. Keep the dump out of Git and check that `pg_restore --list go-live-before-009.dump` succeeds.
3. Record row counts and a few IDs from `gl_published`, `live_reports`, `live_report_log`, `gl_users`, `gl_sessions`, `gl_hidden_shops`, `gl_avatars`, `gl_feedback`, and `gl_sync_keys`. Save the current `gl_published.hash`, `generated_at`, and `data` length. Do not export plaintext passwords or session tokens.
4. Inspect the published JSON for missing shop/member references, invalid dates/times, and duplicate IDs. The migration fails and rolls back if a FK, type cast, or constraint fails.

## Apply and verify in staging first

Run `psql -X -v ON_ERROR_STOP=1 "$DATABASE_URL" -f supabase/009-relational-schedule.sql`, then `psql -X -v ON_ERROR_STOP=1 "$DATABASE_URL" -f scripts/check-postgres-migration.sql`. The second script is read-only and exits nonzero if the source row is missing or IDs, counts, fields, or Bangkok timestamps differ. At this point the sync trigger is still off. Orphan counts for old reports, user host links, and hidden shops are informational; investigate each before adding any future FK.

In staging, apply `011-activate-relational-schedule.sql` only after the first parity check. It reprojects the latest JSONB snapshot in the same transaction as trigger creation, covering publishes that occurred since `009`. Repeat the check after a valid sync and after a rejected sheet tab. Confirm the previous data survives `ERROR_KEPT`, auth still limits schedule access, employees cannot see other hosts' sales, and an admin publish updates the projection. If a sync fails because of the new projection, stop new publishes, save the error and source snapshot, disable the trigger with the SQL below, then retry through the existing JSONB path. Run `npm test` and `npm run typecheck` before any app cutover. The SQL cannot be fully validated without a PostgreSQL instance carrying the existing schema and representative data.

## Stage browser-local data without merging it

Apply `supabase/010-local-state-staging.sql` in staging. On each browser/profile that contains admin edits, run `scripts/export-local-db.js` as a DevTools Snippet while on the go-live site. It downloads only `live-schedule:db`, not the login token. Keep each JSON file private and label its browser/owner; repeat for every relevant browser because `localStorage` is device-local. With a privileged PostgreSQL connection, run `python3 scripts/stage-local-db.py --username ADMIN_USERNAME path/to/export.json` with `DATABASE_URL` set, then run `psql -X -v ON_ERROR_STOP=1 "$DATABASE_URL" -f scripts/check-local-staging.sql`. The staging function is not granted to browser roles. Do not upload the JSON through the public app or commit it.

Review exports against one another before deciding canonical settings, sources, import history, and local shop/member additions. No automatic promotion is provided: browser state can conflict, and export ownership is supplied by the operator rather than proved by a server token. After reconciliation, add authenticated server write/read APIs and separately cut the UI over. `gl_local_exports.payload` preserves each original snapshot for this work.

## Cutover remains separate

GitHub Pages serves static files and cannot run a Prisma/NestJS server. The current backend path is browser → Supabase RPC → PostgreSQL. Switching app reads to the new tables needs a server API or new authenticated RPCs, plus a plan for per-user hidden shops and report visibility. Browser-local admin data needs reconciliation, ownership rules, and server-side write APIs before it can become shared production data. Deploy and data transfer should be scheduled only after those parts and the validation above are complete.

## Disable projection after a sync failure

Run `drop trigger if exists gl_project_published on public.gl_published;` with a privileged PostgreSQL connection. This restores the previous publish behavior and leaves the projection tables available for diagnosis. Confirm sync succeeds and `gl_published.hash` advances as expected. The projection will be stale until `011` is applied again; recheck parity afterward.

## Rollback of this additive projection

Keep the app on its current JSONB/RPC path. If the projection causes a publish failure, run the following in a transaction after saving diagnostics; it leaves `gl_published` and existing tables intact:

```sql
begin;
drop trigger if exists gl_project_published on public.gl_published;
drop function if exists public._gl_project_published_trigger();
drop function if exists public._gl_project_published_data(jsonb);
drop table if exists public.gl_data_schedules;
drop table if exists public.gl_data_members;
drop table if exists public.gl_data_shops;
commit;
```

Restoring the full dump is a separate disaster recovery action because it would overwrite later production writes.

The browser-local staging tables from `010` have no app read path. Keep them until exports have been reconciled and backed up; remove them only as a separate reviewed cleanup.
