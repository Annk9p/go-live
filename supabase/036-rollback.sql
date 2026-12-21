-- GO LIVE · ย้อนกลับขั้นที่ 36 (ปิดการลบบัญชี)
-- วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run
-- บัญชีที่ลบไปแล้วจะไม่กลับมา (ประวัติการลบยังอยู่ในประวัติการแก้ไข)

drop function if exists public.gl_delete_user(text, text);
