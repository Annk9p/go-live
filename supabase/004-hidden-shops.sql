-- GO LIVE · ขั้นที่ 4: แอดมินเลือกซ่อนตารางของบางร้านจากพนักงาน
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run (รันซ้ำได้ · ไม่ลบข้อมูล)
--
-- - ร้านที่ซ่อน: พนักงานจะไม่เห็นตาราง/ชื่อร้านนั้นเลย (กรองที่ฐานข้อมูล ไม่ใช่แค่ซ่อนบนหน้าจอ)
--   ยกเว้นรอบที่ตัวเองเป็นคนไลฟ์ (ยังเห็นในตารางไลฟ์ของฉัน)
-- - แอดมินเห็นทุกร้านเสมอ พร้อมป้ายว่าร้านไหนซ่อนอยู่
-- - หน้าตารางรวม/หน้าร้าน/เมนู ของพนักงานจะไม่แสดงร้านที่ซ่อน

create table if not exists public.gl_hidden_shops (
  shop_id   text primary key,
  hidden_by text not null,
  hidden_at timestamptz not null default now()
);
alter table public.gl_hidden_shops enable row level security;
revoke all on public.gl_hidden_shops from anon, authenticated;

-- ตารางไลฟ์ (แทนที่ฟังก์ชันเดิมจาก 003) — กรองร้านที่ซ่อนสำหรับพนักงาน
create or replace function public.gl_get_schedule(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users; p public.gl_published; hidden text[]; sch jsonb; shp jsonb;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  select coalesce(array_agg(shop_id), '{}') into hidden from public.gl_hidden_shops;
  select * into p from public.gl_published where id = 1;
  if not found then return jsonb_build_object('ok', true, 'data', null, 'hidden_shops', to_jsonb(hidden)); end if;
  if u.role = 'ADMIN' or cardinality(hidden) = 0 then
    return jsonb_build_object('ok', true, 'data', p.data, 'hidden_shops', to_jsonb(hidden));
  end if;
  select coalesce(jsonb_agg(s), '[]'::jsonb) into sch
    from jsonb_array_elements(p.data -> 'schedules') s
   where not (s ->> 'shopId' = any (hidden)) or (u.host_id is not null and s ->> 'hostId' = u.host_id);
  select coalesce(jsonb_agg(x), '[]'::jsonb) into shp
    from jsonb_array_elements(p.data -> 'shops') x
   where not (x ->> 'id' = any (hidden))
      or exists (select 1 from jsonb_array_elements(sch) s where s ->> 'shopId' = x ->> 'id');
  -- ส่งรายชื่อร้านที่ซ่อนไปด้วย เพื่อให้หน้าตารางรวมไม่แสดงร้านนั้น (รอบของตัวเองยังอยู่ในตารางไลฟ์ของฉัน)
  return jsonb_build_object('ok', true, 'data', p.data || jsonb_build_object('schedules', sch, 'shops', shp), 'hidden_shops', to_jsonb(hidden));
end $$;

-- แอดมิน: ซ่อน / แสดงร้านให้พนักงาน
create or replace function public.gl_set_shop_hidden(p_token text, p_shop_id text, p_hidden boolean)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.gl_users;
begin
  u := public._gl_user(p_token);
  if u.username is null then return jsonb_build_object('ok', false, 'error', 'AUTH'); end if;
  if u.role <> 'ADMIN' then return jsonb_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if coalesce(trim(p_shop_id), '') = '' then return jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); end if;
  if p_hidden then
    insert into public.gl_hidden_shops (shop_id, hidden_by) values (p_shop_id, u.username)
    on conflict (shop_id) do update set hidden_by = excluded.hidden_by, hidden_at = now();
  else
    delete from public.gl_hidden_shops where shop_id = p_shop_id;
  end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.gl_get_schedule(text) from public;
revoke all on function public.gl_set_shop_hidden(text, text, boolean) from public;
grant execute on function public.gl_get_schedule(text) to anon, authenticated;
grant execute on function public.gl_set_shop_hidden(text, text, boolean) to anon, authenticated;
