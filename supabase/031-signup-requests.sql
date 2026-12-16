-- GO LIVE · ขั้นที่ 31: ขอสร้างบัญชีเอง แล้วรอแอดมินอนุมัติ
-- วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- - คนที่ยังไม่มีบัญชีส่ง "คำขอ" จากหน้าเข้าสู่ระบบ → เก็บในตารางใหม่ gl_signup_requests (ยังเข้าใช้ไม่ได้)
-- - รหัสผ่านเก็บแบบเข้ารหัส (bcrypt) เหมือนบัญชีปกติ · ไม่มีใครเห็นรหัสจริง รวมทั้งแอดมิน
-- - บัญชีจริงใน gl_users ถูกสร้างตอนแอดมินกด "อนุมัติ" เท่านั้น (แอดมินเลือก MC ที่ผูก + สิทธิ์ ADMIN/EMPLOYEE)
-- - ไม่แก้ฟังก์ชันเดิม (gl_login / gl_save_user / gl_list_users ฯลฯ) · สิทธิ์และวิธีเข้าสู่ระบบเหมือนเดิมทุกอย่าง
-- - กันส่งรัว: คำขอที่รออยู่ได้ไม่เกิน 50 รายการ และทั้งระบบส่งได้ไม่เกิน 10 คำขอต่อ 10 นาที

begin;

create table if not exists public.gl_signup_requests (
  id            bigserial primary key,
  username      text not null check (username ~ '^[a-z0-9._-]{3,32}$'),
  display_name  text not null check (length(display_name) between 1 and 60),
  note          text not null default '' check (length(note) <= 200),   -- ชื่อเล่น / ทีม / ช่องทางติดต่อ (ไม่บังคับ)
  pass_hash     text not null,
  status        text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  host_id       text,                                                     -- MC ที่แอดมินผูกตอนอนุมัติ
  role          text check (role is null or role in ('ADMIN', 'EMPLOYEE')),
  reason        text not null default '' check (length(reason) <= 200),  -- เหตุผลที่ปฏิเสธ
  decided_by    text,
  decided_at    timestamptz,
  created_at    timestamptz not null default now()
);
-- ชื่อผู้ใช้เดียวกันมีคำขอที่รออยู่ได้ครั้งละ 1 รายการ
create unique index if not exists gl_signup_requests_pending_uidx on public.gl_signup_requests (username) where status = 'PENDING';
create index if not exists gl_signup_requests_created_idx on public.gl_signup_requests (created_at desc);
alter table public.gl_signup_requests enable row level security;
revoke all on public.gl_signup_requests from anon, authenticated;

/* ---------- ส่งคำขอ (ไม่ต้องล็อกอิน) ---------- */
create or replace function public.gl_signup_request(p_username text, p_display_name text, p_password text, p_note text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare uname text := lower(trim(coalesce(p_username, ''))); dname text := trim(coalesce(p_display_name, '')); nt text := trim(coalesce(p_note, ''));
begin
  perform pg_sleep(0.3);
  if uname !~ '^[a-z0-9._-]{3,32}$' then return jsonb_build_object('ok', false, 'error', 'BAD_USERNAME'); end if;
  if length(dname) < 1 or length(dname) > 60 or length(nt) > 200 then return jsonb_build_object('ok', false, 'error', 'BAD_NAME'); end if;
  if p_password is null or length(p_password) < 6 then return jsonb_build_object('ok', false, 'error', 'WEAK'); end if;
  if exists (select 1 from public.gl_users where username = uname) then return jsonb_build_object('ok', false, 'error', 'USERNAME_TAKEN'); end if;
  if exists (select 1 from public.gl_signup_requests where username = uname and status = 'PENDING') then
    return jsonb_build_object('ok', false, 'error', 'PENDING_EXISTS');
  end if;
  if (select count(*) from public.gl_signup_requests where status = 'PENDING') >= 50
     or (select count(*) from public.gl_signup_requests where created_at > now() - interval '10 minutes') >= 10 then
    return jsonb_build_object('ok', false, 'error', 'TOO_MANY');
  end if;
  insert into public.gl_signup_requests (username, display_name, note, pass_hash)
  values (uname, dname, nt, crypt(p_password, gen_salt('bf')));
  return jsonb_build_object('ok', true);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', 'PENDING_EXISTS');
end $$;

/* ---------- เช็กสถานะคำขอของตัวเอง (ต้องใส่รหัสที่ตั้งไว้ตอนขอ) — หน้าเข้าสู่ระบบใช้บอกว่า "รออนุมัติ" ---------- */
create or replace function public.gl_signup_status(p_username text, p_password text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare uname text := lower(trim(coalesce(p_username, ''))); r public.gl_signup_requests;
begin
  perform pg_sleep(0.3);
  select * into r from public.gl_signup_requests where username = uname and status in ('PENDING', 'REJECTED')
   order by created_at desc limit 1;
  if not found or p_password is null or r.pass_hash <> crypt(p_password, r.pass_hash) then
    return jsonb_build_object('ok', true, 'status', 'NONE');
  end if;
  -- คำขอที่ถูกปฏิเสธ: แจ้งได้ 30 วัน · หลังจากนั้นถือว่าไม่มีคำขอ (ส่งใหม่ได้)
  if r.status = 'REJECTED' and r.decided_at < now() - interval '30 days' then return jsonb_build_object('ok', true, 'status', 'NONE'); end if;
  return jsonb_build_object('ok', true, 'status', r.status, 'reason', r.reason, 'created_at', r.created_at);
end $$;

/* ---------- แอดมิน: รายการคำขอ (รออนุมัติทั้งหมด + ที่ตัดสินแล้ว 30 รายการล่าสุด) ---------- */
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

/* ---------- แอดมิน: อนุมัติ (สร้างบัญชีจริง) หรือปฏิเสธ ---------- */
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

/* ---------- สิทธิ์เรียกฟังก์ชัน ---------- */
do $$
declare f text;
begin
  foreach f in array array[
    'gl_signup_request(text,text,text,text)', 'gl_signup_status(text,text)',
    'gl_signup_list(text)', 'gl_signup_decide(text,bigint,boolean,text,text,text)'
  ] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

commit;
