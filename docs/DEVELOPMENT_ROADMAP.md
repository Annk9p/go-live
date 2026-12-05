# DEVELOPMENT ROADMAP — GO LIVE

> แผนเสนอ ทุก Phase ต้องได้รับอนุมัติก่อนเริ่ม และต้องรักษาความสามารถเดิมทั้งหมด

## มาตรฐานการพัฒนา (ใช้ทุก Phase)

1. แยก UI / business logic / API / data access ตาม [PROJECT_STRUCTURE.md](PROJECT_STRUCTURE.md)
2. ใช้ shared components ใน `core/ui` ก่อนสร้างใหม่
3. Mobile-first: CSS ใหม่เขียนฐานมือถือแล้วขยายด้วย `min-width`; ใช้ token สีแทน hex
4. Permission ตรวจที่ server ทุกครั้ง; UI ใช้ `can(user, action)` จากที่เดียว รองรับหลาย role
5. ค่าธุรกิจอยู่ใน `gl_settings` ไม่ฝังในโค้ด
6. Schema เปลี่ยนผ่าน migration ที่มีเลขลำดับ + rollback + ทดสอบบน PostgreSQL local/staging
7. Docker compose สำหรับ PostgreSQL local
8. Error code มาตรฐานจาก RPC, audit log ฝั่ง server ทุก write สำคัญ
9. กันข้อมูลข้ามสิทธิ์: RLS + revoke + test สิทธิ์ใน SQL
10. Module ใหม่ต้องเพิ่มได้โดยไม่แก้ module อื่น (ยกเว้นลงทะเบียนเมนู/route)
11. CI gate: `npm test` + `npm run typecheck` + `npm run build:pages` ก่อน deploy

## Phase 0 — Audit และเอกสาร ✅ (รอบนี้)

เอกสาร 6 ไฟล์ใน `docs/` ไม่มีการแก้โค้ด

## Phase 1 — ความปลอดภัยของฐานรากและ CI (ไม่เปลี่ยนพฤติกรรม)

| งาน | เปลี่ยนอะไร | ความเสี่ยง |
|---|---|---|
| 1.1 เพิ่ม `typecheck` ใน workflow | `.github/workflows/pages.yml` | ต่ำ (ถ้ามี type error เดิม build จะล้ม ต้องแก้ก่อน) |
| 1.2 ตั้ง `gl_schema_migrations` + baseline จาก production จริง | SQL ใหม่ | ต่ำ |
| 1.3 ย้าย `schema.sql`, `002` ไป `supabase/legacy/` พร้อมคำเตือน | ย้ายไฟล์ | ต่ำ |
| 1.4 `docker-compose.yml` PostgreSQL local | ไฟล์ใหม่ | ต่ำ |
| 1.5 ส่ง `SUPABASE_URL/KEY` ผ่าน env ใน CI | workflow | ต่ำ |

## Phase 2 — Refactor โครงสร้าง (UI และ API คงเดิม)

ลำดับ: เริ่มจากส่วนที่ไม่มีใครพึ่ง แล้วไล่ขึ้น
1. `core/api/rpc.ts`, `core/time.ts`, `core/ui/*` (ย้าย + re-export)
2. `features/integrations/sheets`, `features/schedule/logic`
3. `features/live-ops`, `features/performance`, `features/dashboard`, `features/notifications`, `features/issues`
4. แตก `AppShell.tsx` → `core/layout/*`
5. แตก `ScheduleBoard.tsx` → `features/schedule/components/*`
6. แตก `store.tsx` เป็น provider ราย feature (ยังอ่าน/เขียน localStorage key เดิม)
7. รวม `Kpi`/`KpiCard`, ใช้ `platformByCode` แทน mapping ซ้ำ

ทุกขั้น: test + typecheck + build ผ่าน และ QA เทียบหน้าจอก่อน/หลัง

## Phase 3 — ข้อมูลกลางแทน localStorage (ต้องอนุมัติ: เปลี่ยน data flow)

- `gl_settings`, `gl_audit_log`, `gl_platforms`, `gl_published_history`
- ย้าย settings/ร้าน/สมาชิกจาก localStorage ของแอดมิน (export ผ่าน 010)
- ทำให้ `employeeTeamView` มีผลจริงที่ server (ขึ้นกับ P-20)
- ตัดสินใจเรื่อง `/admin/import` + AutoSync เดิม (เลิกใช้ หรือให้เขียน server)
- สลับ schedule ไปอ่าน relational `gl_data_*` ตาม POSTGRES-MIGRATION.md

## Phase 4 — Roles & Auth hardening (ต้องอนุมัติ: เปลี่ยน auth/permission)

- `gl_user_roles` + `can()` รองรับ MC + Admin (BR-05)
- ตรวจ `must_change` ที่ server, อายุ session สูงสุด, กรองร้านซ่อนใน `gl_reports`, ตรวจ report payload กับตาราง

## Phase 5 — Live Operations

- Scheduler ฝั่ง server (pg_cron / Edge Function)
- Pre-live reminder 30 นาที (BR-02) — ต้องรู้ P-05, P-06
- No-show alert ถึงแอดมิน ไม่เปลี่ยนสถานะ (BR-03) — ต้องรู้ P-07, P-08
- Notifications กลาง (`gl_notifications`) + ช่องทางภายนอก

## Phase 6 — Open Slots

- `gl_slots`, จองทันทีแบบ atomic (BR-01), ยกเลิกตามกฎ 4 ชั่วโมง (BR-04)
- ต้องรู้ P-01 ถึง P-04, P-09, P-10

## Phase 7 — Performance & Commission

- Shopee report import, TikTok API (P-15, P-16)
- Commission rules + ผลรายรอบ (P-13, P-14)

## Phase 8 — Announcements & Issue Reports

- บอร์ดประกาศ + การอ่าน (P-17)
- ต่อยอด feedback เป็น issue reports ผูกกับรอบไลฟ์ (P-18)

## Phase 9 — UX / Mobile-first cleanup

- ลด `!important`, เปลี่ยน hex เป็น token, ทยอยเปลี่ยนเป็น mobile-first, modal focus trap, แทน `confirm()`, i18n ให้ครบหน้า

## Dependencies ระหว่าง Phase

```mermaid
flowchart LR
  P0[0 Audit] --> P1[1 CI + migration] --> P2[2 Refactor]
  P2 --> P3[3 ข้อมูลกลาง]
  P3 --> P4[4 Roles/Auth]
  P4 --> P5[5 Live Ops]
  P4 --> P6[6 Open Slots]
  P5 --> P6
  P5 --> P7[7 Performance/Commission]
  P6 --> P7
  P3 --> P8[8 Announcements/Issues]
  P5 --> P8
  P2 --> P9[9 UX cleanup]
```
