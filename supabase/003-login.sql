-- GO LIVE · ขั้นที่ 3: ล็อกอินจริงรายคน (ชื่อผู้ใช้ + รหัสผ่าน) และย้ายตารางไลฟ์มาเก็บใน Supabase
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run
--   ผลลัพธ์ด้านล่างจะแสดง "รหัสผ่านแรกของ admin" และ "SYNC_KEY" — จดไว้ (แสดงครั้งเดียว)
--   รันซ้ำได้: ไม่ลบบัญชี/ข้อมูลเดิม · ได้ SYNC_KEY ใหม่ทุกครั้ง (อันเก่าใช้ไม่ได้)
--
-- หลักการ
-- - หน้าเว็บใช้คีย์ publishable (เปิดเผยได้) เข้าถึงตารางตรงไม่ได้เลย ทุกอย่างผ่านฟังก์ชัน gl_* ที่ตรวจ token การล็อกอิน
-- - รหัสผ่านเก็บแบบ bcrypt · token เก็บแบบ sha256 (ไม่เก็บ token จริง) · อายุ 30 วัน ต่ออายุอัตโนมัติเมื่อใช้งาน
-- - ใส่รหัสผิด 5 ครั้งติด → ล็อกบัญชี 15 นาที
-- - ตารางไลฟ์จากชีต: GitHub Actions ส่งเข้ามาด้วย SYNC_KEY (เก็บเป็น Secret ใน GitHub) แล้วคนที่ล็อกอินเท่านั้นที่อ่านได้
-- - ยอดขาย: Host เห็นเฉพาะรอบที่ตัวเองไลฟ์ · แอดมินเห็นทั้งหมด

create extension if not exists pgcrypto with schema extensions;

/* ---------- ตาราง ---------- */
create table if not exists public.gl_users (
  username     text primary key check (username ~ '^[a-z0-9._-]{3,32}$'),
  display_name text not null,
  host_id      text,                                   -- ผูกกับ Host ในชีต (null = แอดมินที่ไม่ได้เป็น Host)
  role         text not null default 'EMPLOYEE' check (role in ('ADMIN','EMPLOYEE')),
  pass_hash    text not null,
  active       boolean not null default true,
  must_change  boolean not null default true,          -- บังคับเปลี่ยนรหัสหลังเข้าครั้งแรก / หลังแอดมินรีเซ็ต
  failed       int not null default 0,
  locked_until timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index if not exists gl_users_host_uidx on public.gl_users (host_id) where host_id is not null;

create table if not exists public.gl_sessions (
  token_hash text primary key,
  username   text not null references public.gl_users (username) on delete cascade on update cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_seen  timestamptz not null default now()
);
create index if not exists gl_sessions_user_idx on public.gl_sessions (username);

create table if not exists public.gl_published (
  id           int primary key default 1 check (id = 1),
  data         jsonb not null,
  hash         text not null,
  generated_at timestamptz not null,
  updated_at   timestamptz not null default now()
);

create table if not exists public.gl_sync_keys (
  key_hash   text primary key,
  created_at timestamptz not null default now()
);

alter table public.gl_users     enable row level security;
alter table public.gl_sessions  enable row level security;
alter table public.gl_published enable row level security;
alter table public.gl_sync_keys enable row level security;
revoke all on public.gl_users, public.gl_sessions, public.gl_published, public.gl_sync_keys from anon, authenticated;
revoke all on public.live_reports, public.live_report_log from anon, authenticated;

/* ---------- ภายใน: หาผู้ใช้จาก token ---------- */
create or replace function public._gl_user(p_token text)
returns public.gl_users language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; h text;
begin
  if p_token is null or length(p_token) < 32 then return null; end if;
  h := encode(digest(p_token, 'sha256'), 'hex');
  select x.* into u from public.gl_sessions s join public.gl_users x on x.username = s.username
   where s.token_hash = h and s.expires_at > now() and x.active;
  if not found then return null; end if;
  -- ต่ออายุเมื่อมีการใช้งาน (อัปเดตอย่างมากชั่วโมงละครั้ง)
  update public.gl_sessions set last_seen = now(), expires_at = now() + interval '30 days'
   where token_hash = h and last_seen < now() - interval '1 hour';
  return u;
end $$;

create or replace function public._gl_user_json(u public.gl_users)
returns jsonb language sql immutable as $$
  select jsonb_build_object('username', u.username, 'display_name', u.display_name, 'host_id', u.host_id,
                            'role', u.role, 'active', u.active, 'must_change', u.must_change);
$$;

/* ---------- ล็อกอิน / ออกจากระบบ / ข้อมูลตัวเอง ---------- */
create or replace function public.gl_login(p_username text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; tok text;
begin
  select * into u from public.gl_users where username = lower(trim(coalesce(p_username, ''))) for update;
  if not found or not u.active then
    perform pg_sleep(0.4);
    return jsonb_build_object('ok', false, 'error', 'BAD_LOGIN');
  end if;
  if u.locked_until is not null and u.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'LOCKED', 'until', u.locked_until);
  end if;
  if p_password is null or u.pass_hash <> crypt(p_password, u.pass_hash) then
    update public.gl_users
       set failed = failed + 1,
           locked_until = case when failed + 1 >= 5 then now() + interval '15 minutes' else null end
     where username = u.username;
    return jsonb_build_object('ok', false, 'error', case when u.failed + 1 >= 5 then 'LOCKED' else 'BAD_LOGIN' end);
  end if;
  update public.gl_users set failed = 0, locked_until = null where username = u.username;
  tok := encode(gen_random_bytes(32), 'hex');
  insert into public.gl_sessions (token_hash, username, expires_at) values (encode(digest(tok, 'sha256'), 'hex'), u.username, now() + interval '30 days');
  delete from public.gl_sessions where expires_at < now();
  return jsonb_build_object('ok', true, 'token', tok, 'user', public._gl_user_json(u));
end $$;

create or replace function public.gl_logout(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  delete from public.gl_sessions where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.gl_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'user', public._gl_user_json(u));
end $$;

create or replace function public.gl_change_password(p_token text, p_old text, p_new text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if p_old is null or u.pass_hash <> crypt(p_old, u.pass_hash) then return jsonb_build_object('ok', false, 'error', 'BAD_OLD'); end if;
  if p_new is null or length(p_new) < 6 then return jsonb_build_object('ok', false, 'error', 'WEAK'); end if;
  if p_new = p_old then return jsonb_build_object('ok', false, 'error', 'SAME'); end if;
  update public.gl_users set pass_hash = crypt(p_new, gen_salt('bf')), must_change = false, updated_at = now() where username = u.username;
  -- ออกจากระบบเครื่องอื่นทั้งหมด (คงเครื่องนี้ไว้)
  delete from public.gl_sessions where username = u.username and token_hash <> encode(digest(p_token, 'sha256'), 'hex');
  return jsonb_build_object('ok', true);
end $$;

/* ---------- แอดมิน: จัดการบัญชี ---------- */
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

-- สร้างหรือแก้บัญชี · ใส่ p_password = ตั้ง/รีเซ็ตรหัส (ผู้ใช้ต้องเปลี่ยนเองตอนเข้าครั้งถัดไป และถูกออกจากระบบทุกเครื่อง)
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

/* ---------- ตารางไลฟ์ (จากชีต) ---------- */
create or replace function public.gl_get_schedule(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; p public.gl_published;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select * into p from public.gl_published where id = 1;
  if not found then return jsonb_build_object('ok', true, 'data', null); end if;
  return jsonb_build_object('ok', true, 'data', p.data);
end $$;

-- ใช้โดย GitHub Actions เท่านั้น (ต้องมี SYNC_KEY)
create or replace function public.gl_sync_previous(p_key text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from public.gl_sync_keys where key_hash = encode(digest(coalesce(p_key, ''), 'sha256'), 'hex')) then
    return jsonb_build_object('ok', false, 'error', 'BAD_KEY');
  end if;
  return jsonb_build_object('ok', true, 'data', (select data from public.gl_published where id = 1));
end $$;

create or replace function public.gl_publish_schedule(p_key text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare old_hash text;
begin
  if not exists (select 1 from public.gl_sync_keys where key_hash = encode(digest(coalesce(p_key, ''), 'sha256'), 'hex')) then
    return jsonb_build_object('ok', false, 'error', 'BAD_KEY');
  end if;
  if p_data is null or jsonb_typeof(p_data -> 'schedules') <> 'array' then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  select hash into old_hash from public.gl_published where id = 1;
  insert into public.gl_published (id, data, hash, generated_at) values (1, p_data, coalesce(p_data ->> 'hash', ''), coalesce((p_data ->> 'generatedAt')::timestamptz, now()))
  on conflict (id) do update set data = excluded.data, hash = excluded.hash, generated_at = excluded.generated_at, updated_at = now();
  return jsonb_build_object('ok', true, 'changed', old_hash is distinct from (p_data ->> 'hash'));
end $$;

/* ---------- บันทึกผลรอบไลฟ์ (ใช้ token แทน PIN) ---------- */
-- รายการบันทึก: ยอดขายเห็นเฉพาะรอบที่ตัวเองไลฟ์ (แอดมินเห็นทั้งหมด)
create or replace function public.gl_reports(p_token text, p_from date)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'rows', coalesce((
    select jsonb_agg(case when u.role = 'ADMIN' or r.live_host_id = u.host_id then to_jsonb(r) else to_jsonb(r) || jsonb_build_object('sales', null) end
           order by r.date, r.schedule_id)
      from public.live_reports r where r.date >= p_from), '[]'::jsonb));
end $$;

create or replace function public.gl_report_save(p_token text, p_report jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; ex public.live_reports; v_owner text; st text; v_live text; saved public.live_reports;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select * into ex from public.live_reports where schedule_id = p_report->>'schedule_id';
  v_owner := coalesce(ex.host_id, p_report->>'host_id');
  if not (u.role = 'ADMIN' or u.host_id = v_owner or (ex.schedule_id is not null and u.host_id = ex.live_host_id)) then
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;
  st := p_report->>'status';
  if st not in ('DONE', 'PARTIAL') then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;
  if (p_report->>'sales') is null then return jsonb_build_object('ok', false, 'error', 'NO_SALES'); end if;
  if st = 'PARTIAL' and coalesce(trim(p_report->>'note'), '') = '' then return jsonb_build_object('ok', false, 'error', 'NO_NOTE'); end if;
  v_live := coalesce(nullif(p_report->>'live_host_id', ''), ex.live_host_id, v_owner);

  insert into public.live_reports as t (
    schedule_id, platform, shop_id, shop_name, date, start_time, end_time, host_id, host_name,
    status, live_host_id, live_host_name, actual_start, actual_end, sales, note, recorded_by, recorded_by_name)
  values (
    p_report->>'schedule_id', p_report->>'platform', p_report->>'shop_id', p_report->>'shop_name', (p_report->>'date')::date,
    p_report->>'start_time', p_report->>'end_time', v_owner, coalesce(ex.host_name, p_report->>'host_name'),
    st, v_live, coalesce(nullif(p_report->>'live_host_name', ''), v_live),
    case when st = 'PARTIAL' then p_report->>'actual_start' end, case when st = 'PARTIAL' then p_report->>'actual_end' end,
    (p_report->>'sales')::numeric, left(coalesce(trim(p_report->>'note'), ''), 500), coalesce(u.host_id, u.username), u.display_name)
  on conflict (schedule_id) do update set
    status = excluded.status, live_host_id = excluded.live_host_id, live_host_name = excluded.live_host_name,
    actual_start = excluded.actual_start, actual_end = excluded.actual_end, sales = excluded.sales, note = excluded.note,
    recorded_by = excluded.recorded_by, recorded_by_name = excluded.recorded_by_name, updated_at = now()
  returning * into saved;

  insert into public.live_report_log (schedule_id, action, data, by_host) values (saved.schedule_id, 'save', to_jsonb(saved), u.username);
  return jsonb_build_object('ok', true, 'report', to_jsonb(saved));
end $$;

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

/* ---------- เลิกใช้ระบบ PIN เดิม ---------- */
drop function if exists public.gl_verify_pin(text, text);
drop function if exists public.gl_save_report(text, text, text, jsonb);
drop function if exists public.gl_clear_report(text, text, text);
drop function if exists public.gl_set_pin(text, text, text, text);
drop function if exists public.gl_pin_status();
drop function if exists public.gl_public_reports(date);
drop function if exists public.gl_my_sales(text, text, date);
drop function if exists public._gl_auth(text, text);
drop table if exists public.gl_pins;

/* ---------- สิทธิ์เรียกฟังก์ชัน ---------- */
revoke all on function public._gl_user(text) from public, anon, authenticated;
revoke all on function public._gl_user_json(public.gl_users) from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'gl_login(text,text)', 'gl_logout(text)', 'gl_me(text)', 'gl_change_password(text,text,text)',
    'gl_list_users(text)', 'gl_save_user(text,text,text,text,text,boolean,text)',
    'gl_get_schedule(text)', 'gl_sync_previous(text)', 'gl_publish_schedule(text,jsonb)',
    'gl_reports(text,date)', 'gl_report_save(text,jsonb)', 'gl_report_clear(text,text)'
  ] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

/* ---------- บัญชี admin คนแรก + SYNC_KEY (แสดงผลครั้งเดียวด้านล่าง) ---------- */
with pw as (select substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 10) as p),
ins as (
  insert into public.gl_users (username, display_name, role, pass_hash, must_change)
  select 'admin', 'ผู้ดูแลระบบ', 'ADMIN', extensions.crypt(p, extensions.gen_salt('bf')), true from pw
  on conflict (username) do nothing
  returning username
),
k as (select encode(extensions.gen_random_bytes(24), 'hex') as key),
del as (delete from public.gl_sync_keys returning 1),
kins as (insert into public.gl_sync_keys (key_hash) select encode(extensions.digest(key, 'sha256'), 'hex') from k returning 1)
select
  'admin' as username,
  case when exists (select 1 from ins) then (select p from pw) else '(มีบัญชี admin อยู่แล้ว — ใช้รหัสเดิม)' end as admin_password,
  (select key from k) as sync_key_for_github,
  (select count(*) from kins) as sync_key_saved;
