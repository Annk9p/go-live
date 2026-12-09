-- GO LIVE · ขั้นที่ 18: ประกาศ Slot ว่าง (รอบที่มีคนยกเลิก) · จอง / ไม่สนใจ
-- ต้องรัน 017 ก่อน · วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
-- อนุมัติโดยเจ้าของระบบ 2026-12-08
--
-- - Slot ว่าง = รอบที่เจ้าของกด "ยกเลิก" (cancel_kind = CANCEL) ยังไม่มีคนจอง และยังไม่เริ่ม
-- - จอง (BOOK): MC คนอื่น (ไม่ใช่เจ้าของเดิม) กดจองได้รอบทันที คนแรกที่กดได้ · จองไม่ได้ถ้าเวลาชนกับรอบของตัวเอง
--     รอบย้ายไปเป็นของคนจอง · การยกเลิกยังนับเป็นของเจ้าของเดิมตามเดิม
--     คนจองยืนยันพร้อมไลฟ์เองได้ ยกเลิก/ส่งต่อไม่ได้ (แจ้งแอดมิน) · คนจองบันทึกผลไลฟ์ได้
-- - ไม่สนใจ (gl_slot_dismiss): ซ่อนประกาศนั้นสำหรับคนที่กด · เก็บใน gl_slot_dismissals
-- - แอดมิน "คืนสถานะ" (RESET) ล้างการจองด้วย
-- - ฟังก์ชันที่สร้างใหม่ทับของ 017: gl_slot_action, gl_slot_actions, gl_report_save (เพิ่มเฉพาะเรื่องการจอง ที่เหลือเหมือนเดิม)

alter table public.gl_slot_actions add column if not exists booked_by text;
alter table public.gl_slot_actions add column if not exists booked_by_name text;
alter table public.gl_slot_actions add column if not exists booked_at timestamptz;

create table if not exists public.gl_slot_dismissals (
  schedule_id text not null,
  username    text not null,
  at          timestamptz not null default now(),
  primary key (schedule_id, username)
);
alter table public.gl_slot_dismissals enable row level security;
revoke all on public.gl_slot_dismissals from anon, authenticated;

-- ช่วงเวลาของรอบจากตารางที่เผยแพร่ (เวลาไทย · จบหลังเที่ยงคืน = วันถัดไป)
create or replace function public._gl_slot_range(x jsonb)
returns tstzrange language sql stable as $$
  select tstzrange(st, case when en <= st then en + interval '1 day' else en end)
    from (select ((x->>'date') || ' ' || (x->>'startTime'))::timestamp at time zone 'Asia/Bangkok' as st,
                 ((x->>'date') || ' ' || (x->>'endTime'))::timestamp at time zone 'Asia/Bangkok' as en) t
$$;
revoke all on function public._gl_slot_range(jsonb) from public, anon, authenticated;

-- คนที่ไลฟ์รอบนี้แทนเจ้าของเดิม (คนแทนที่กดรับ หรือคนจอง Slot ว่าง)
create or replace function public._gl_slot_cover(a public.gl_slot_actions)
returns text language sql immutable as $$
  select case when a.cancel_kind = 'HANDOVER' and a.handover_status = 'ACCEPTED' then a.handover_to
              when a.cancel_kind = 'CANCEL' then a.booked_by end
$$;
revoke all on function public._gl_slot_cover(public.gl_slot_actions) from public, anon, authenticated;

-- การกระทำกับรอบ · p_action: CONFIRM · CANCEL · HANDOVER (p_to) · WITHDRAW · ACCEPT · DECLINE · BOOK · NO_SHOW (แอดมิน) · RESET (แอดมิน)
create or replace function public.gl_slot_action(p_token text, p_schedule_id text, p_action text, p_to text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  u public.gl_users; s jsonb; a public.gl_slot_actions; v_start timestamptz; v_end timestamptz; v_owner text;
  v_to jsonb; v_me jsonb; v_note text := left(coalesce(trim(p_note), ''), 300); saved public.gl_slot_actions;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select x into s from public.gl_published p, jsonb_array_elements(p.data->'schedules') x where p.id = 1 and x->>'id' = p_schedule_id limit 1;
  if s is null then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  v_owner := s->>'hostId';
  v_start := lower(public._gl_slot_range(s)); v_end := upper(public._gl_slot_range(s));
  select * into a from public.gl_slot_actions where schedule_id = p_schedule_id for update;   -- จองพร้อมกัน: คนแรกได้
  if a.schedule_id is null then
    a.schedule_id := p_schedule_id; a.note := '';
  end if;
  a.owner_host_id := coalesce(a.owner_host_id, v_owner); a.owner_name := coalesce(a.owner_name, s->>'hostName');
  a.slot_date := (s->>'date')::date; a.slot_start := v_start;

  if p_action = 'CONFIRM' and u.host_id is not null and u.host_id = public._gl_slot_cover(a) then
    if now() >= v_start then return jsonb_build_object('ok', false, 'error', 'TOO_LATE'); end if;
    if a.confirmed_at is null then a.confirmed_at := now(); a.confirmed_by := u.username; end if;   -- คนแทน/คนจองยืนยันเอง
  elsif p_action = 'BOOK' then
    if a.cancel_kind is distinct from 'CANCEL' then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;
    if a.booked_by is not null then return jsonb_build_object('ok', false, 'error', 'TAKEN'); end if;
    if now() >= v_start then return jsonb_build_object('ok', false, 'error', 'TOO_LATE'); end if;
    select x into v_me from public.gl_published p, jsonb_array_elements(p.data->'members') x
     where p.id = 1 and x->>'id' = u.host_id and coalesce((x->>'isHost')::boolean, false) and coalesce((x->>'active')::boolean, true) limit 1;
    if u.host_id is null or v_me is null or u.host_id = a.owner_host_id then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
    -- เวลาชนกับรอบของตัวเอง (รวมรอบที่รับแทน/จองไว้ ไม่รวมที่ยกเลิก)
    if exists (
      select 1 from public.gl_published p cross join lateral jsonb_array_elements(p.data->'schedules') x
        left join public.gl_slot_actions b on b.schedule_id = x->>'id'
       where p.id = 1 and x->>'id' <> p_schedule_id and coalesce(x->>'status', '') <> 'CANCELLED'
         and coalesce(public._gl_slot_cover(b), x->>'hostId') = u.host_id
         and not (coalesce(b.cancel_kind, '') = 'NO_SHOW' or (coalesce(b.cancel_kind, '') = 'CANCEL' and b.booked_by is null))
         and public._gl_slot_range(x) && tstzrange(v_start, v_end)) then
      return jsonb_build_object('ok', false, 'error', 'CLASH');
    end if;
    a.booked_by := u.host_id; a.booked_by_name := coalesce(nullif(v_me->>'nickname', ''), v_me->>'name'); a.booked_at := now();
    a.confirmed_at := null; a.confirmed_by := null;
  elsif p_action in ('CONFIRM', 'CANCEL', 'HANDOVER', 'WITHDRAW') then
    if u.host_id is distinct from a.owner_host_id then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
    if now() >= v_start then return jsonb_build_object('ok', false, 'error', 'TOO_LATE'); end if;
    if p_action = 'WITHDRAW' then
      if a.handover_status is distinct from 'PENDING' then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;
      a.handover_status := 'WITHDRAWN'; a.handover_answered_at := now();
    else
      if a.cancel_kind is not null or a.handover_status = 'PENDING' or s->>'status' = 'CANCELLED' then
        return jsonb_build_object('ok', false, 'error', 'BAD_STATUS');
      end if;
      if p_action = 'CONFIRM' then
        if a.confirmed_at is null then a.confirmed_at := now(); a.confirmed_by := u.username; end if;
      elsif p_action = 'CANCEL' then
        a.cancel_kind := 'CANCEL'; a.cancelled_at := now(); a.cancel_lead := public._gl_cancel_lead(v_start, now()); a.note := v_note;
      else
        select x into v_to from public.gl_published p, jsonb_array_elements(p.data->'members') x
         where p.id = 1 and x->>'id' = p_to and coalesce((x->>'isHost')::boolean, false) and coalesce((x->>'active')::boolean, true) limit 1;
        if v_to is null or p_to = a.owner_host_id then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
        a.handover_to := p_to; a.handover_to_name := coalesce(nullif(v_to->>'nickname', ''), v_to->>'name');
        a.handover_status := 'PENDING'; a.handover_at := now(); a.handover_answered_at := null; a.note := v_note;
      end if;
    end if;
  elsif p_action in ('ACCEPT', 'DECLINE') then
    if a.handover_status is distinct from 'PENDING' then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;
    if u.host_id is distinct from a.handover_to then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
    if now() >= v_start then return jsonb_build_object('ok', false, 'error', 'TOO_LATE'); end if;
    a.handover_answered_at := now();
    if p_action = 'ACCEPT' then
      a.handover_status := 'ACCEPTED'; a.cancel_kind := 'HANDOVER'; a.cancelled_at := a.handover_at;
      a.cancel_lead := public._gl_cancel_lead(v_start, a.handover_at);
      a.confirmed_at := null; a.confirmed_by := null;
    else
      a.handover_status := 'DECLINED';
    end if;
  elsif p_action in ('NO_SHOW', 'RESET') then
    if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
    if p_action = 'NO_SHOW' then
      if now() < v_start or a.cancel_kind is not null
         or exists (select 1 from public.live_reports r where r.schedule_id = p_schedule_id) then
        return jsonb_build_object('ok', false, 'error', 'BAD_STATUS');
      end if;
      a.cancel_kind := 'NO_SHOW'; a.cancelled_at := now(); a.cancel_lead := 'NO_SHOW'; a.note := v_note;
    else
      a.cancel_kind := null; a.cancelled_at := null; a.cancel_lead := null; a.note := '';
      a.booked_by := null; a.booked_by_name := null; a.booked_at := null;
      if a.handover_status = 'PENDING' or a.handover_status = 'ACCEPTED' then a.handover_status := 'WITHDRAWN'; a.handover_answered_at := now(); end if;
    end if;
  else
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end if;

  a.updated_by := u.username; a.updated_at := now();
  insert into public.gl_slot_actions values (a.*)
  on conflict (schedule_id) do update set
    owner_host_id = excluded.owner_host_id, owner_name = excluded.owner_name, confirmed_at = excluded.confirmed_at, confirmed_by = excluded.confirmed_by,
    cancel_kind = excluded.cancel_kind, cancelled_at = excluded.cancelled_at, cancel_lead = excluded.cancel_lead, note = excluded.note,
    handover_to = excluded.handover_to, handover_to_name = excluded.handover_to_name, handover_status = excluded.handover_status,
    handover_at = excluded.handover_at, handover_answered_at = excluded.handover_answered_at,
    slot_date = excluded.slot_date, slot_start = excluded.slot_start, updated_by = excluded.updated_by, updated_at = excluded.updated_at,
    booked_by = excluded.booked_by, booked_by_name = excluded.booked_by_name, booked_at = excluded.booked_at
  returning * into saved;
  insert into public.gl_slot_action_log (schedule_id, action, data, by_user) values (p_schedule_id, p_action, to_jsonb(saved), u.username);
  return jsonb_build_object('ok', true, 'row', to_jsonb(saved));
end $$;

-- รายการตั้งแต่วันที่ · ทุกคนเห็นสถานะ (ยืนยัน/ยกเลิก/ส่งต่อ/จอง) · รายละเอียด (ประเภท เวลา หมายเหตุ) เฉพาะเจ้าของรอบ คนแทน คนจอง และแอดมิน
-- dismissed = รายการ Slot ว่างที่ฉันกด "ไม่สนใจ"
create or replace function public.gl_slot_actions(p_token text, p_from date)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'rows', coalesce((
    select jsonb_agg(case when u.role = 'ADMIN' or u.host_id in (a.owner_host_id, a.handover_to, a.booked_by) then to_jsonb(a) - 'confirmed_by'
                          else to_jsonb(a) - 'confirmed_by' || jsonb_build_object('cancel_lead', null, 'cancelled_at', null, 'note', '',
                                                                 'handover_at', null, 'handover_answered_at', null, 'updated_by', null) end
           order by a.slot_start)
      from public.gl_slot_actions a where a.slot_date >= p_from), '[]'::jsonb),
    'dismissed', coalesce((select jsonb_agg(d.schedule_id) from public.gl_slot_dismissals d where d.username = u.username and d.at > now() - interval '60 days'), '[]'::jsonb));
end $$;

-- ไม่สนใจ Slot ว่าง (ซ่อนประกาศสำหรับคนที่กด)
create or replace function public.gl_slot_dismiss(p_token text, p_schedule_id text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if coalesce(trim(p_schedule_id), '') = '' then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  insert into public.gl_slot_dismissals (schedule_id, username) values (p_schedule_id, u.username) on conflict do nothing;
  return jsonb_build_object('ok', true);
end $$;

/* ---------- บันทึกผลไลฟ์: เหมือน 017 ทุกอย่าง + คนจอง Slot ว่างบันทึกผลได้ ---------- */
create or replace function public.gl_report_save(p_token text, p_report jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  u public.gl_users; ex public.live_reports; v_owner text; st text; v_live text; saved public.live_reports;
  m1 int; m2 int; s1 numeric; s2 numeric; v_sales numeric; v_slot int; v_min int; v_grace int;
  v_claim boolean; v_bstatus text; v_bby text; v_bat timestamptz;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select * into ex from public.live_reports where schedule_id = p_report->>'schedule_id';
  v_owner := coalesce(ex.host_id, p_report->>'host_id');
  if not (u.role = 'ADMIN' or u.host_id = v_owner or (ex.schedule_id is not null and u.host_id = ex.live_host_id)
          or exists (select 1 from public.gl_slot_actions a where a.schedule_id = p_report->>'schedule_id'
                       and public._gl_slot_cover(a) = u.host_id)) then   -- 017/018: คนแทนที่รับแล้ว หรือคนจอง Slot ว่าง บันทึกผลได้
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;
  st := p_report->>'status';
  if st not in ('DONE', 'PARTIAL', 'RELIVE') then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;

  v_slot := (((split_part(p_report->>'end_time', ':', 1)::int * 60 + split_part(p_report->>'end_time', ':', 2)::int)
             - (split_part(p_report->>'start_time', ':', 1)::int * 60 + split_part(p_report->>'start_time', ':', 2)::int)) + 1440) % 1440;
  if v_slot = 0 then v_slot := 1440; end if;
  v_min := ceil(v_slot * public._gl_setting_int('report.min_per_2h', 110) / 120.0);
  v_grace := public._gl_setting_int('report.grace_min', 10);

  if st = 'RELIVE' then
    m1 := nullif(p_report->>'relive_min1', '')::int; m2 := nullif(p_report->>'relive_min2', '')::int;
    s1 := nullif(p_report->>'relive_sales1', '')::numeric; s2 := nullif(p_report->>'relive_sales2', '')::numeric;
    if coalesce(m1, 0) <= 0 or coalesce(m2, 0) <= 0 or m1 + m2 > v_slot + 2 * v_grace then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
    if s1 is null or s2 is null then return jsonb_build_object('ok', false, 'error', 'NO_SALES'); end if;
    if m1 + m2 < v_min and coalesce(trim(p_report->>'note'), '') = '' then return jsonb_build_object('ok', false, 'error', 'NO_NOTE'); end if;
    v_sales := s1 + s2;
  else
    if (p_report->>'sales') is null then return jsonb_build_object('ok', false, 'error', 'NO_SALES'); end if;
    if st = 'PARTIAL' and coalesce(trim(p_report->>'note'), '') = '' then return jsonb_build_object('ok', false, 'error', 'NO_NOTE'); end if;
    v_sales := (p_report->>'sales')::numeric;
  end if;
  v_live := coalesce(nullif(p_report->>'live_host_id', ''), ex.live_host_id, v_owner);

  v_claim := coalesce((p_report->>'bonus_claim')::boolean, false)
             and public._gl_bonus_eligible(p_report->>'platform', p_report->>'start_time', p_report->>'end_time');
  if not v_claim then
    v_bstatus := null; v_bby := null; v_bat := null;
  elsif u.role = 'ADMIN' then
    if ex.bonus_status = 'APPROVED' then v_bstatus := ex.bonus_status; v_bby := ex.bonus_by; v_bat := ex.bonus_at;
    else v_bstatus := 'APPROVED'; v_bby := u.username; v_bat := now(); end if;
  elsif coalesce(ex.bonus_claim, false) then
    v_bstatus := coalesce(ex.bonus_status, 'PENDING'); v_bby := ex.bonus_by; v_bat := ex.bonus_at;   -- ขอไว้แล้ว คงสถานะเดิม
  else
    v_bstatus := 'PENDING'; v_bby := null; v_bat := null;
  end if;

  insert into public.live_reports as t (
    schedule_id, platform, shop_id, shop_name, date, start_time, end_time, host_id, host_name,
    status, live_host_id, live_host_name, actual_start, actual_end, sales, note, recorded_by, recorded_by_name,
    relive_min1, relive_min2, relive_sales1, relive_sales2, bonus_claim, bonus_status, bonus_by, bonus_at)
  values (
    p_report->>'schedule_id', p_report->>'platform', p_report->>'shop_id', p_report->>'shop_name', (p_report->>'date')::date,
    p_report->>'start_time', p_report->>'end_time', v_owner, coalesce(ex.host_name, p_report->>'host_name'),
    st, v_live, coalesce(nullif(p_report->>'live_host_name', ''), v_live),
    case when st = 'PARTIAL' then p_report->>'actual_start' end, case when st = 'PARTIAL' then p_report->>'actual_end' end,
    v_sales, left(coalesce(trim(p_report->>'note'), ''), 500), coalesce(u.host_id, u.username), u.display_name,
    case when st = 'RELIVE' then m1 end, case when st = 'RELIVE' then m2 end, case when st = 'RELIVE' then s1 end, case when st = 'RELIVE' then s2 end,
    v_claim, v_bstatus, v_bby, v_bat)
  on conflict (schedule_id) do update set
    status = excluded.status, live_host_id = excluded.live_host_id, live_host_name = excluded.live_host_name,
    actual_start = excluded.actual_start, actual_end = excluded.actual_end, sales = excluded.sales, note = excluded.note,
    relive_min1 = excluded.relive_min1, relive_min2 = excluded.relive_min2, relive_sales1 = excluded.relive_sales1, relive_sales2 = excluded.relive_sales2,
    bonus_claim = excluded.bonus_claim, bonus_status = excluded.bonus_status, bonus_by = excluded.bonus_by, bonus_at = excluded.bonus_at,
    recorded_by = excluded.recorded_by, recorded_by_name = excluded.recorded_by_name, updated_at = now()
  returning * into saved;

  insert into public.live_report_log (schedule_id, action, data, by_host) values (saved.schedule_id, 'save', to_jsonb(saved), u.username);
  return jsonb_build_object('ok', true, 'report', to_jsonb(saved));
end $$;

do $$
declare f text;
begin
  foreach f in array array['gl_slot_action(text,text,text,text,text)', 'gl_slot_actions(text,date)', 'gl_slot_dismiss(text,text)', 'gl_report_save(text,jsonb)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
