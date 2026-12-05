# DATABASE ARCHITECTURE — GO LIVE

> ข้อเสนอ ยังไม่ได้เปลี่ยน schema จริง รายละเอียดการย้ายข้อมูลชุดก่อนอยู่ใน [POSTGRES-MIGRATION.md](POSTGRES-MIGRATION.md) และ [DATA-MODEL.md](DATA-MODEL.md)

## 1. สถานะเดิม

| กลุ่ม | ตาราง (Supabase) | ไฟล์ | หมายเหตุ |
|---|---|---|---|
| Auth | `gl_users`, `gl_sessions`, `gl_sync_keys` | 003, 008 | 1 role ต่อบัญชี, `host_id` unique |
| Schedule | `gl_published` (id=1, `data` JSONB, hash) | 003, 005 | เขียนทับทั้งก้อน ไม่มีประวัติ |
| Schedule (เตรียมไว้) | `gl_data_shops/members/schedules` | 009, 011 | projection จาก JSONB ยังไม่ใช้อ่าน |
| Live result | `live_reports`, `live_report_log` | schema.sql, 003 | status ในตารางมี 4 ค่า แต่ RPC รับแค่ DONE/PARTIAL |
| Visibility | `gl_hidden_shops` | 004 | |
| Profile | `gl_avatars` (base64 ≤200 KB) | 006 | |
| Issues | `gl_feedback` (รูป ≤600 KB ในตาราง) | 007 | |
| Staging | `gl_local_*` | 010 | สำหรับนำเข้าข้อมูลจาก localStorage |
| ไม่ได้ใช้ | Prisma `platforms, shops, members, schedules, settings, audit_logs ...` | prisma/ | |
| เก่า/อันตราย | `gl_pins` + RPC PIN | schema.sql, 002 | 003 drop แล้ว แต่รันไฟล์ซ้ำจะกลับมา |

ปัญหา
1. ไม่มีตารางติดตาม migration → ไม่รู้ว่า production อยู่เวอร์ชันไหน
2. Schedule เป็น JSONB ก้อนเดียว → join กับ booking/confirmation/commission ไม่ได้
3. Settings, ร้าน, สมาชิก, audit อยู่ใน localStorage
4. ไฟล์ binary (avatar, รูป feedback) อยู่ในตาราง
5. Schema 3 ชุดไม่ตรงกัน

## 2. หลักการใหม่

- **Supabase SQL เป็น schema หลักชุดเดียว**; Prisma เลิกใช้เป็นแหล่งความจริง (เก็บไว้อ้างอิงหรือลบ — ต้องอนุมัติ)
- Migration เป็นไฟล์เรียงเลข + ตาราง `gl_schema_migrations(version, applied_at, checksum)`; ทุกไฟล์ additive และรันซ้ำได้อย่างปลอดภัย
- ตารางใหม่ทุกตาราง: RLS on + `revoke all from anon, authenticated` + เข้าถึงผ่าน `SECURITY DEFINER` RPC เท่านั้น (แนวเดิม)
- เวลาเก็บเป็น `timestamptz`, ตีความวันที่/เวลาไลฟ์ใน `Asia/Bangkok`
- ทุก write สำคัญเขียน `gl_audit_log` ภายใน RPC เดียวกัน

## 3. Schema ที่เสนอ (ร่าง)

### 3.1 Core / Auth / Roles

```sql
gl_user_roles (user_id → gl_users, role text CHECK (role IN ('ADMIN','MC')), PRIMARY KEY (user_id, role))
-- MC + Admin = มีทั้งสองแถว; สิทธิ์เทียบเท่า ADMIN ทุกอย่าง (BUSINESS_RULES BR-05)
-- ช่วงเปลี่ยนผ่าน: เติมจาก gl_users.role + host_id โดยไม่ลบคอลัมน์เดิม
gl_audit_log (id bigserial, at timestamptz, actor_user_id, action text, entity text, entity_id text,
              before jsonb, after jsonb, meta jsonb)
gl_settings (key text PRIMARY KEY, value jsonb, updated_by, updated_at)
-- ย้าย employeeTeamView, dayStart/EndHour, รอบ sync, เกณฑ์ต่าง ๆ จาก localStorage
gl_schema_migrations (version text PRIMARY KEY, applied_at timestamptz, checksum text)
```

### 3.2 Schedule

ใช้ `gl_data_shops / gl_data_members / gl_data_schedules` (009) เป็นฐาน relational หลังผ่าน staging ตาม POSTGRES-MIGRATION.md; เพิ่ม
```sql
gl_platforms (code PK, name, active)            -- แทนรายการฮาร์ดโค้ดใน lib/types.ts
gl_published_history (id, data jsonb, hash, published_by, source, published_at)  -- ประวัติ publish
```
คงเงื่อนไข: ชีตยังเป็นแหล่งข้อมูลตารางจนกว่าจะอนุมัติให้ Open Slots เป็นแหล่งข้อมูลที่สอง (ดู BUSINESS_RULES P-01)

### 3.3 Open Slots

```sql
gl_slots (id uuid, shop_id, platform, starts_at, ends_at, status text -- OPEN | BOOKED | CANCELLED
          , booked_by_user_id, booked_at, created_by, created_at)
-- จองทันที: UPDATE ... WHERE status='OPEN' RETURNING (atomic, กันจองซ้อน)
-- ยังไม่กำหนด: คุณสมบัติผู้จอง, จำนวนสูงสุด, การผูกกับ schedule จากชีต (PENDING)
```

### 3.4 Live Operations

```sql
gl_live_confirmations (schedule_ref, user_id, reminder_sent_at, confirmed_at, method)
gl_live_events (id, schedule_ref, type text -- NO_SHOW_ALERT | CANCEL | RELIVE ...
                , at, actor_user_id, meta jsonb)
-- No-show: บันทึกเหตุการณ์ + แจ้งแอดมิน ไม่เปลี่ยน status (BR-03)
-- live_reports เดิมคงไว้; ยังไม่เพิ่ม status ใหม่จนกว่ากฎ re-live ชัด
```

### 3.5 Performance / Commission

```sql
gl_sales_imports (id, source text -- SHOPEE_REPORT | TIKTOK_API, period, file_meta, imported_by, at)
gl_sales_lines (import_id, schedule_ref, shop_id, gmv numeric, orders int, raw jsonb)
gl_commission_rules (id, version, effective_from, definition jsonb, approved_by)  -- PENDING
gl_commission_results (period, user_id, amount numeric, rule_version, detail jsonb, locked_at)
```

### 3.6 Notifications / Announcements / Issues

```sql
gl_notifications (id, user_id, type, title, body, link, created_at, read_at, channel_status jsonb)
gl_announcements (id, title, body, audience jsonb, pinned, publish_at, expire_at, created_by)
gl_announcement_reads (announcement_id, user_id, read_at)
-- Issue Reports: ต่อยอด gl_feedback เพิ่มคอลัมน์ schedule_ref, category, assignee (nullable, additive)
```

### 3.7 ไฟล์

ย้าย avatar และรูป feedback ไป Supabase Storage (เก็บแค่ path ในตาราง) — ต้องอนุมัติ เพราะเปลี่ยน API ของ avatar

## 4. ER (ร่าง)

```mermaid
erDiagram
  gl_users ||--o{ gl_user_roles : has
  gl_users ||--o{ gl_sessions : has
  gl_data_members ||--o| gl_users : "host_id"
  gl_data_shops ||--o{ gl_data_schedules : has
  gl_data_members ||--o{ gl_data_schedules : hosts
  gl_data_schedules ||--o| live_reports : result
  gl_data_schedules ||--o{ gl_live_confirmations : confirm
  gl_data_schedules ||--o{ gl_live_events : events
  gl_data_shops ||--o{ gl_slots : offers
  gl_users ||--o{ gl_slots : books
  gl_sales_imports ||--o{ gl_sales_lines : lines
  gl_users ||--o{ gl_commission_results : earns
  gl_users ||--o{ gl_notifications : receives
  gl_announcements ||--o{ gl_announcement_reads : read
```

## 5. สิ่งที่ต้องระวังก่อน Migration

1. ตรวจว่า production apply ไฟล์ใดแล้ว (เทียบฟังก์ชัน/ตารางจริง) ก่อนสร้าง `gl_schema_migrations` baseline
2. **ห้ามรัน `schema.sql` หรือ `002` ซ้ำ** บน production — จะคืน PIN RPC และสิทธิ์ anon
3. `schedule_id` ของชีตต้องคงที่ข้ามรอบ sync ก่อนผูก FK กับ confirmation/booking/commission (ตรวจใน `lib/published.ts`)
4. ข้อมูลใน localStorage ต้อง export จากเครื่องแอดมินที่ใช้งานจริงก่อนย้าย (`scripts/export-local-db.js` + 010)
5. Backup ก่อนทุก migration, ทดสอบบน staging, มี rollback script คู่กัน
6. Trigger 011 ทำให้ publish ล้มทั้งก้อนถ้าข้อมูลไม่ผ่าน constraint — เปิดหลังพิสูจน์กับ snapshot จริงเท่านั้น
