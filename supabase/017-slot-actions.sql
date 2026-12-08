-- GO LIVE · ขั้นที่ 17: ยืนยันพร้อมไลฟ์ · ยกเลิกรอบ · แจ้งคนแทน · ระบุไม่ขึ้นไลฟ์
-- ต้องรัน 015 ก่อน · วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
-- อนุมัติโดยเจ้าของระบบ 2026-12-08
--
-- - ข้อมูลรอบ (วัน เวลา เจ้าของรอบ) อ่านจากตารางที่เผยแพร่จากชีต (gl_published) · ตารางในชีตไม่ถูกแก้
-- - ยืนยันพร้อมไลฟ์: เจ้าของรอบ ก่อนรอบเริ่ม
-- - ยกเลิก: เจ้าของรอบ ก่อนรอบเริ่ม · มีผลทันที · เก็บเวลาที่กด + ประเภท
--     OVER_24H = แจ้งล่วงหน้ามากกว่า 24 ชั่วโมง · OVER_4H = มากกว่า 4 ชั่วโมง (ไม่เกิน 24) · UNDER_4H = น้อยกว่า 4 ชั่วโมง
-- - แจ้งคนแทน: เจ้าของรอบเลือก MC → คนแทนกดรับ/ไม่รับ (ก่อนรอบเริ่ม) → รับแล้วรอบย้ายไปคนแทน
--     คนแทนยืนยันพร้อมไลฟ์เอง (ล้างการยืนยันของเจ้าของเดิม) · คนแทนยกเลิก/ส่งต่อต่อไม่ได้
--     นับเป็นการยกเลิกของเจ้าของรอบ ประเภทคิดจากเวลาที่ส่งคำขอ · ไม่รับ / ถอนคำขอ = ไม่นับ
-- - ไม่ขึ้นไลฟ์ตามกำหนด / ไม่แจ้งล่วงหน้า (NO_SHOW): แอดมินระบุ (รอบที่เริ่มแล้วและยังไม่มีบันทึกผล)
-- - แอดมินคืนสถานะรอบได้ (ล้างการยกเลิก/คนแทน) · ทุกการกระทำเก็บประวัติใน gl_slot_action_log

create table if not exists public.gl_slot_actions (
  schedule_id          text primary key,
  owner_host_id        text not null,
  owner_name           text,
  confirmed_at         timestamptz,
  confirmed_by         text,
  cancel_kind          text check (cancel_kind is null or cancel_kind in ('CANCEL', 'HANDOVER', 'NO_SHOW')),
  cancelled_at         timestamptz,
  cancel_lead          text check (cancel_lead is null or cancel_lead in ('OVER_24H', 'OVER_4H', 'UNDER_4H', 'NO_SHOW')),
  note                 text not null default '',
  handover_to          text,
  handover_to_name     text,
  handover_status      text check (handover_status is null or handover_status in ('PENDING', 'ACCEPTED', 'DECLINED', 'WITHDRAWN')),
  handover_at          timestamptz,
  handover_answered_at timestamptz,
  slot_date            date not null,
  slot_start           timestamptz not null,
  updated_by           text,
  updated_at           timestamptz not null default now()
);
create index if not exists gl_slot_actions_date_idx on public.gl_slot_actions (slot_date);
alter table public.gl_slot_actions enable row level security;
revoke all on public.gl_slot_actions from anon, authenticated;

create table if not exists public.gl_slot_action_log (
  id          bigserial primary key,
  schedule_id text not null,
  action      text not null,
  data        jsonb not null,
  by_user     text not null,
  at          timestamptz not null default now()
);
alter table public.gl_slot_action_log enable row level security;
revoke all on public.gl_slot_action_log from anon, authenticated;

-- ประเภทการยกเลิกจากเวลาที่เหลือก่อนรอบเริ่ม (เท่ากับ 4 ชม. พอดี = UNDER_4H · 24 ชม. พอดี = OVER_4H)
create or replace function public._gl_cancel_lead(p_start timestamptz, p_at timestamptz)
returns text language sql immutable as $$
  select case when p_start - p_at > interval '24 hours' then 'OVER_24H'
              when p_start - p_at > interval '4 hours' then 'OVER_4H'
              else 'UNDER_4H' end
$$;
revoke all on function public._gl_cancel_lead(timestamptz, timestamptz) from public, anon, authenticated;

-- การกระทำกับรอบ · p_action: CONFIRM · CANCEL · HANDOVER (p_to) · WITHDRAW · ACCEPT · DECLINE · NO_SHOW (แอดมิน) · RESET (แอดมิน)
create or replace function public.gl_slot_action(p_token text, p_schedule_id text, p_action text, p_to text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  u public.gl_users; s jsonb; a public.gl_slot_actions; v_start timestamptz; v_end timestamptz; v_owner text;
  v_to jsonb; v_note text := left(coalesce(trim(p_note), ''), 300); saved public.gl_slot_actions;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select x into s from public.gl_published p, jsonb_array_elements(p.data->'schedules') x where p.id = 1 and x->>'id' = p_schedule_id limit 1;
  if s is null then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  v_owner := s->>'hostId';
  v_start := ((s->>'date') || ' ' || (s->>'startTime'))::timestamp at time zone 'Asia/Bangkok';
  v_end := ((s->>'date') || ' ' || (s->>'endTime'))::timestamp at time zone 'Asia/Bangkok';
  if v_end <= v_start then v_end := v_end + interval '1 day'; end if;
  select * into a from public.gl_slot_actions where schedule_id = p_schedule_id;
  if a.schedule_id is null then
    a.schedule_id := p_schedule_id; a.note := '';
  end if;
  a.owner_host_id := coalesce(a.owner_host_id, v_owner); a.owner_name := coalesce(a.owner_name, s->>'hostName');
  a.slot_date := (s->>'date')::date; a.slot_start := v_start;

  if p_action = 'CONFIRM' and a.cancel_kind = 'HANDOVER' and a.handover_status = 'ACCEPTED' and u.host_id = a.handover_to then
    if now() >= v_start then return jsonb_build_object('ok', false, 'error', 'TOO_LATE'); end if;
    if a.confirmed_at is null then a.confirmed_at := now(); a.confirmed_by := u.username; end if;   -- คนแทนยืนยันเอง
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
    slot_date = excluded.slot_date, slot_start = excluded.slot_start, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  returning * into saved;
  insert into public.gl_slot_action_log (schedule_id, action, data, by_user) values (p_schedule_id, p_action, to_jsonb(saved), u.username);
  return jsonb_build_object('ok', true, 'row', to_jsonb(saved));
end $$;

-- รายการตั้งแต่วันที่ · ทุกคนเห็นสถานะ (ยืนยัน/ยกเลิก/ส่งต่อ) · รายละเอียด (ประเภท เวลา หมายเหตุ) เฉพาะเจ้าของรอบ คนแทน และแอดมิน
create or replace function public.gl_slot_actions(p_token text, p_from date)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'rows', coalesce((
    select jsonb_agg(case when u.role = 'ADMIN' or u.host_id in (a.owner_host_id, a.handover_to) then to_jsonb(a) - 'confirmed_by'
                          else to_jsonb(a) - 'confirmed_by' || jsonb_build_object('cancel_lead', null, 'cancelled_at', null, 'note', '',
                                                                 'handover_at', null, 'handover_answered_at', null, 'updated_by', null) end
           order by a.slot_start)
      from public.gl_slot_actions a where a.slot_date >= p_from), '[]'::jsonb));
end $$;

/* ---------- บันทึกผลไลฟ์: เหมือน 015 ทุกอย่าง + คนแทนที่รับแล้วบันทึกผลได้ ---------- */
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
                       and a.handover_status = 'ACCEPTED' and a.handover_to = u.host_id)) then   -- 017: คนแทนที่รับแล้วบันทึกผลได้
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
  foreach f in array array['gl_slot_action(text,text,text,text,text)', 'gl_slot_actions(text,date)', 'gl_report_save(text,jsonb)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
