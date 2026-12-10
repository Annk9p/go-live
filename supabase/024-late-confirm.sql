-- GO LIVE · ขั้นที่ 24: ยืนยันพร้อมไลฟ์ช้าได้จนจบรอบ (อนุมัติ 2026-12-10)
-- ต้องรัน 018 ก่อน · วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- - เดิม: กดยืนยันได้เฉพาะก่อนรอบเริ่ม · ใหม่: กดได้จนครบเวลาไลฟ์ (เวลาที่กดเก็บไว้ แอดมินเห็นว่ายืนยันช้ากี่นาที)
-- - ยกเลิก / แจ้งคนแทน / ถอนคำขอ / รับ-ไม่รับแทน / จอง Slot ว่าง: ยังต้องทำก่อนรอบเริ่มเหมือนเดิม
-- - "ขาดไลฟ์" = รอบที่จบแล้ว ไม่ยืนยัน ไม่ยกเลิก/ส่งต่อ และไม่มีบันทึกผล → แอปแสดงเอง (ไม่เก็บในฐานข้อมูล)
--   MC บันทึกยอดภายหลังได้ตามกติกาเดิม (บันทึกแล้วไม่เป็นขาดไลฟ์) · แอดมินยังกด "ไม่ขึ้นไลฟ์" ได้เหมือนเดิม
-- - ฟังก์ชันอื่นของ 017/018 ไม่เปลี่ยน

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
    if now() >= v_end then return jsonb_build_object('ok', false, 'error', 'TOO_LATE'); end if;   -- 024: ยืนยันช้าได้จนจบรอบ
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
    -- 024: ยืนยันพร้อมไลฟ์ได้จนจบรอบ (ยืนยันช้า) · ยกเลิก / แจ้งคนแทน / ถอนคำขอ ยังต้องทำก่อนรอบเริ่ม
    if now() >= (case when p_action = 'CONFIRM' then v_end else v_start end) then return jsonb_build_object('ok', false, 'error', 'TOO_LATE'); end if;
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
