-- GO LIVE · บันทึกผลรอบไลฟ์ (ยอดขาย / ไลฟ์ไม่ครบ / ยกเลิก / ส่งต่อ)
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run (รันซ้ำได้ ไม่ลบข้อมูลเดิม)
--
-- ความปลอดภัย
-- - หน้าเว็บใช้คีย์ anon (เปิดเผยได้): อ่านตาราง live_reports ได้อย่างเดียว เขียนตรงไม่ได้
-- - การเขียนทุกครั้งผ่านฟังก์ชัน gl_* ที่ตรวจ PIN ของผู้บันทึก (เก็บแบบ bcrypt hash ในตาราง gl_pins ซึ่ง anon อ่านไม่ได้)
-- - ใส่ PIN ผิด 5 ครั้งติด → ล็อก 15 นาที
-- - สิทธิ์: แอดมิน · Host เจ้าของรอบ · คนที่รับไลฟ์แทน (ตามบันทึกล่าสุด)

create extension if not exists pgcrypto with schema extensions;

/* ---------- ตาราง ---------- */
create table if not exists public.gl_pins (
  host_id      text primary key,
  pin_hash     text not null,
  is_admin     boolean not null default false,
  failed       int not null default 0,
  locked_until timestamptz,
  updated_at   timestamptz not null default now()
);

create table if not exists public.live_reports (
  schedule_id      text primary key,
  platform         text not null check (platform in ('SHOPEE','TIKTOK')),
  shop_id          text not null,
  shop_name        text not null,
  date             date not null,
  start_time       text not null,
  end_time         text not null,
  host_id          text not null,             -- เจ้าของรอบตามชีต
  host_name        text not null,
  status           text not null check (status in ('DONE','PARTIAL','CANCELLED','HANDOVER')),
  live_host_id     text not null,             -- คนที่ไลฟ์จริง / คนที่รับไลฟ์แทน
  live_host_name   text not null,
  actual_start     text,
  actual_end       text,
  sales            numeric(14,2) check (sales is null or sales >= 0),
  note             text not null default '',
  recorded_by      text not null,
  recorded_by_name text not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists live_reports_date_idx on public.live_reports (date);

-- ประวัติการบันทึกทุกครั้ง (ใครแก้อะไร เมื่อไร)
create table if not exists public.live_report_log (
  id          bigserial primary key,
  schedule_id text not null,
  action      text not null,                  -- save / clear
  data        jsonb,
  by_host     text not null,
  at          timestamptz not null default now()
);

/* ---------- สิทธิ์การเข้าถึง ---------- */
alter table public.gl_pins         enable row level security;
alter table public.live_reports    enable row level security;
alter table public.live_report_log enable row level security;

revoke all on public.gl_pins, public.live_report_log from anon, authenticated;
revoke insert, update, delete on public.live_reports from anon, authenticated;
grant select on public.live_reports to anon, authenticated;

drop policy if exists "anyone can read reports" on public.live_reports;
create policy "anyone can read reports" on public.live_reports for select to anon, authenticated using (true);

/* ---------- ตรวจ PIN (ใช้ภายในเท่านั้น) ----------
   คืน jsonb แทนการ raise เพื่อให้ตัวนับครั้งที่ผิดถูกบันทึกจริง (raise จะย้อนการอัปเดตทั้งหมด) */
create or replace function public._gl_auth(p_host text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r public.gl_pins;
begin
  select * into r from public.gl_pins where host_id = p_host for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'NO_PIN'); end if;
  if r.locked_until is not null and r.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'LOCKED', 'until', r.locked_until);
  end if;
  if p_pin is null or r.pin_hash <> crypt(p_pin, r.pin_hash) then
    update public.gl_pins
       set failed = failed + 1,
           locked_until = case when failed + 1 >= 5 then now() + interval '15 minutes' else null end
     where host_id = p_host;
    return jsonb_build_object('ok', false, 'error', case when r.failed + 1 >= 5 then 'LOCKED' else 'BAD_PIN' end, 'left', greatest(0, 4 - r.failed));
  end if;
  update public.gl_pins set failed = 0, locked_until = null where host_id = p_host;
  return jsonb_build_object('ok', true, 'is_admin', r.is_admin);
end $$;
revoke all on function public._gl_auth(text, text) from public, anon, authenticated;

/* ---------- ตรวจ PIN (ปุ่ม "ยืนยัน PIN" ในหน้าเว็บ) ---------- */
create or replace function public.gl_verify_pin(p_host text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  return public._gl_auth(p_host, p_pin);
end $$;

/* ---------- บันทึก / แก้ไขผลรอบไลฟ์ ---------- */
create or replace function public.gl_save_report(p_recorder text, p_recorder_name text, p_pin text, p_report jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  a jsonb; ex public.live_reports; v_owner text; st text; v_live text; saved public.live_reports;
begin
  a := public._gl_auth(p_recorder, p_pin);
  if not (a->>'ok')::boolean then return a; end if;

  select * into ex from public.live_reports where schedule_id = p_report->>'schedule_id';
  v_owner := coalesce(ex.host_id, p_report->>'host_id');      -- บันทึกเดิมมีแล้ว ยึดเจ้าของเดิม
  if not ((a->>'is_admin')::boolean or p_recorder = v_owner or (ex.schedule_id is not null and p_recorder = ex.live_host_id)) then
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;

  st := p_report->>'status';
  v_live := nullif(p_report->>'live_host_id', '');
  if st not in ('DONE','PARTIAL','CANCELLED','HANDOVER') then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;
  if v_live is null then v_live := coalesce(ex.live_host_id, v_owner); end if;
  if st = 'HANDOVER' and v_live = v_owner then return jsonb_build_object('ok', false, 'error', 'BAD_HANDOVER'); end if;
  if st in ('DONE','PARTIAL') and (p_report->>'sales') is null then return jsonb_build_object('ok', false, 'error', 'NO_SALES'); end if;
  if st in ('CANCELLED','PARTIAL') and coalesce(trim(p_report->>'note'), '') = '' then return jsonb_build_object('ok', false, 'error', 'NO_NOTE'); end if;

  insert into public.live_reports as t (
    schedule_id, platform, shop_id, shop_name, date, start_time, end_time, host_id, host_name,
    status, live_host_id, live_host_name, actual_start, actual_end, sales, note, recorded_by, recorded_by_name)
  values (
    p_report->>'schedule_id', p_report->>'platform', p_report->>'shop_id', p_report->>'shop_name', (p_report->>'date')::date,
    p_report->>'start_time', p_report->>'end_time', v_owner, coalesce(ex.host_name, p_report->>'host_name'),
    st, v_live, coalesce(nullif(p_report->>'live_host_name', ''), v_live),
    case when st = 'PARTIAL' then p_report->>'actual_start' end, case when st = 'PARTIAL' then p_report->>'actual_end' end,
    case when st in ('DONE','PARTIAL') then (p_report->>'sales')::numeric end,
    left(coalesce(trim(p_report->>'note'), ''), 500), p_recorder, coalesce(nullif(p_recorder_name, ''), p_recorder))
  on conflict (schedule_id) do update set
    status = excluded.status, live_host_id = excluded.live_host_id, live_host_name = excluded.live_host_name,
    actual_start = excluded.actual_start, actual_end = excluded.actual_end, sales = excluded.sales, note = excluded.note,
    recorded_by = excluded.recorded_by, recorded_by_name = excluded.recorded_by_name, updated_at = now()
  returning * into saved;

  insert into public.live_report_log (schedule_id, action, data, by_host) values (saved.schedule_id, 'save', to_jsonb(saved), p_recorder);
  return jsonb_build_object('ok', true, 'report', to_jsonb(saved));
end $$;

/* ---------- ล้างบันทึก (เช่น ยกเลิกการส่งต่อ หรือบันทึกผิดรอบ) ---------- */
create or replace function public.gl_clear_report(p_recorder text, p_pin text, p_schedule_id text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare a jsonb; ex public.live_reports;
begin
  a := public._gl_auth(p_recorder, p_pin);
  if not (a->>'ok')::boolean then return a; end if;
  select * into ex from public.live_reports where schedule_id = p_schedule_id;
  if not found then return jsonb_build_object('ok', true); end if;
  if not ((a->>'is_admin')::boolean or p_recorder = ex.host_id or p_recorder = ex.live_host_id) then
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;
  insert into public.live_report_log (schedule_id, action, data, by_host) values (p_schedule_id, 'clear', to_jsonb(ex), p_recorder);
  delete from public.live_reports where schedule_id = p_schedule_id;
  return jsonb_build_object('ok', true);
end $$;

/* ---------- ตั้ง / เปลี่ยน PIN ----------
   แอดมินตั้งให้ใครก็ได้ · Host เปลี่ยน PIN ของตัวเองได้ (ยืนยันด้วย PIN เดิม) */
create or replace function public.gl_set_pin(p_actor text, p_actor_pin text, p_host text, p_new_pin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare a jsonb;
begin
  if p_new_pin is null or p_new_pin !~ '^\d{4}$' then return jsonb_build_object('ok', false, 'error', 'BAD_NEW_PIN'); end if;
  a := public._gl_auth(p_actor, p_actor_pin);
  if not (a->>'ok')::boolean then return a; end if;
  if not ((a->>'is_admin')::boolean or p_actor = p_host) then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  insert into public.gl_pins (host_id, pin_hash) values (p_host, crypt(p_new_pin, gen_salt('bf')))
  on conflict (host_id) do update set pin_hash = excluded.pin_hash, failed = 0, locked_until = null, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

/* ---------- รายชื่อคนที่ตั้ง PIN แล้ว (ไม่เปิดเผย PIN) ---------- */
create or replace function public.gl_pin_status()
returns table (host_id text, is_admin boolean, locked boolean, updated_at timestamptz)
language sql security definer set search_path = public as $$
  select host_id, is_admin, coalesce(locked_until > now(), false), updated_at from public.gl_pins order by host_id;
$$;

grant execute on function public.gl_verify_pin(text, text) to anon, authenticated;
grant execute on function public.gl_save_report(text, text, text, jsonb) to anon, authenticated;
grant execute on function public.gl_clear_report(text, text, text) to anon, authenticated;
grant execute on function public.gl_set_pin(text, text, text, text) to anon, authenticated;
grant execute on function public.gl_pin_status() to anon, authenticated;

/* ---------- PIN แอดมินคนแรก ----------
   เปลี่ยน 0000 เป็น PIN 4 หลักของคุณก่อนกด Run (รันซ้ำ = รีเซ็ต PIN แอดมิน)
   จากนั้นตั้ง PIN ให้ Host แต่ละคนได้ที่หน้า "จัดการพนักงาน" ในแอป */
insert into public.gl_pins (host_id, pin_hash, is_admin)
values ('mem_admin', extensions.crypt('0000', extensions.gen_salt('bf')), true)
on conflict (host_id) do update set pin_hash = excluded.pin_hash, is_admin = true, failed = 0, locked_until = null, updated_at = now();
