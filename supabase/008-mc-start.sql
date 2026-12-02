-- GO LIVE · ขั้นที่ 8: เริ่มนับ "ยังไม่บันทึกผล" ตั้งแต่ MC เข้าใช้งานแอปครั้งแรก (ไม่นับย้อนหลัง)
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- - gl_users.started_at = เวลาที่บัญชีนี้เริ่มใช้แอปครั้งแรก (ตั้งครั้งเดียว ไม่เปลี่ยนอีก)
-- - รอบไลฟ์ที่จบก่อนเวลานี้ ไม่ต้องบันทึกผล · MC ที่ยังไม่เคยเข้าใช้ ยังไม่ถูกนับ
-- - คนที่เคยใช้มาก่อนแล้ว: ใช้เวลาล็อกอินที่เก่าที่สุดที่ยังมีอยู่ หรือเวลาที่บันทึกผลครั้งแรก (อันที่เก่ากว่า)

alter table public.gl_users add column if not exists started_at timestamptz;

update public.gl_users x set started_at = least(
    (select min(s.created_at) from public.gl_sessions s where s.username = x.username),
    (select min(r.created_at) from public.live_reports r where r.recorded_by in (x.username, coalesce(x.host_id, x.username)))
  )
 where x.started_at is null;

-- หาผู้ใช้จาก token (เหมือนเดิม) + บันทึกเวลาเริ่มใช้งานครั้งแรก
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
  if u.started_at is null then
    update public.gl_users set started_at = now() where username = u.username and started_at is null;
    u.started_at := now();
  end if;
  return u;
end $$;
revoke all on function public._gl_user(text) from public, anon, authenticated;

-- เวลาเริ่มใช้งานของ MC ทุกคน (ทุกคนที่ล็อกอินอ่านได้ · ใช้ตัดสินว่ารอบไหนต้องบันทึกผล)
create or replace function public.gl_mc_starts(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  return jsonb_build_object('ok', true, 'starts', coalesce((
    select jsonb_agg(jsonb_build_object('host_id', x.host_id, 'started_at', x.started_at))
      from public.gl_users x
     where x.host_id is not null and x.started_at is not null
  ), '[]'::jsonb));
end $$;
revoke all on function public.gl_mc_starts(text) from public;
grant execute on function public.gl_mc_starts(text) to anon, authenticated;

-- ตรวจผล: รายชื่อ MC กับเวลาเริ่มใช้งาน (ว่าง = ยังไม่เคยเข้าใช้)
select username, display_name, host_id, started_at from public.gl_users where host_id is not null order by started_at nulls last, username;
