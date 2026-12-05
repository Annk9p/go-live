# PROJECT STRUCTURE — GO LIVE

> ข้อเสนอโครงสร้างโฟลเดอร์ ยังไม่ได้ย้ายไฟล์ใด ๆ

## 1. โครงสร้างเดิม

```
app/                     routes (ทุกหน้า "use client" ยกเว้น platform/[slug])
  api/sheet/route.ts     proxy CSV (ไม่ถูก build ใน static)
components/              15 ไฟล์ — AppShell 652, ScheduleBoard 785 บรรทัด
lib/                     types, backend(rpc), store(context+localStorage), import, sync,
                         sheet-*, published, stats, live-report, notifications, time, i18n, mock-data
supabase/                schema.sql, 002–011 (รันมือ)
prisma/                  schema + 0001_init (ไม่ได้ใช้ runtime)
scripts/                 sync-sheet, build-pages, gen-icons, migration helpers
tests/                   node --test 5 ไฟล์
docs/                    DATA-MODEL, POSTGRES-MIGRATION
```

ปัญหา: logic ของหลายโดเมนกองรวมใน `lib/` และ component ใหญ่; ไม่มีขอบเขต module; `store.tsx` เป็นศูนย์กลางของทุกอย่าง

## 2. โครงสร้างที่เสนอ (เข้ากับ Next.js App Router เดิม)

```
app/                         ← คง URL เดิมทุกหน้า; page.tsx เหลือแค่ประกอบ feature
  (routes เดิม)
  slots/                     ← ใหม่ (Phase 3)
  announcements/             ← ใหม่
  admin/commission/          ← ใหม่
core/
  api/rpc.ts                 ← แยกจาก lib/backend.ts:76-86
  api/errors.ts
  auth/session.ts            ← token storage
  config/env.ts              ← อ่าน NEXT_PUBLIC_* ที่เดียว
  time.ts                    ← จาก lib/time.ts
  i18n.tsx
  ui/                        ← จาก components/ui.tsx, charts.tsx, icons.tsx (แตกไฟล์)
  layout/                    ← AppShell แตกเป็น Sidebar, BottomNav, Header, ProfileMenu
features/
  auth/        components/ (LoginScreen, ChangePassword, Accounts)  api.ts  hooks.ts
  roles/       permissions.ts (can(user, action))  visibility.ts
  dashboard/   components/HomeDashboard  logic.ts (lib/home.ts)
  schedule/    components/ (ScheduleBoard แตกเป็น Filters, CalendarGrid, MonthView, Agenda, EventModal)
               logic/conflicts.ts  api.ts
  open-slots/  (ใหม่)
  live-ops/    components/LiveReport  logic.ts (lib/live-report.ts)  api.ts
  performance/ components/TeamSummary  logic.ts (lib/stats.ts)  api.ts
  commission/  (ใหม่ — รอกฎ)
  notifications/ logic.ts (lib/notifications.ts)  components/Bell  api.ts
  announcements/ (ใหม่)
  issues/      components/Feedback  api.ts
  integrations/ sheets/ (sheet-sync, sheet-matrix, sheet-url, published)  shopee/  tiktok/
  settings/    components/  api.ts
supabase/
  migrations/  NNNN_name.sql ← ไฟล์ใหม่ทั้งหมดตามลำดับ + ตารางติดตาม
  legacy/      schema.sql, 002 (ย้ายพร้อมคำเตือนห้ามรันซ้ำ — ต้องอนุมัติ)
  tests/       SQL test ของ RPC/permission
scripts/                     คงเดิม
tests/                       คงเดิม + test ของ features ใหม่
docker/ + docker-compose.yml PostgreSQL local สำหรับ migration test
docs/
```

กติกา
- `features/<x>` import ได้จาก `core/*` และ `index.ts` ของ feature อื่นที่อยู่ต้นทาง (ดูกราฟใน SYSTEM_ARCHITECTURE.md) เท่านั้น
- `app/**/page.tsx` ห้ามเรียก API ตรง (ตอนนี้ `/feedback` เรียก `backend.listFeedback` ตรง)
- ใช้ path alias `@/core/*`, `@/features/*` (tsconfig มี `@/*` อยู่แล้ว ไม่ต้องติดตั้งเพิ่ม)

## 3. แผนย้ายไฟล์

ย้ายแบบ "ย้าย + re-export จากที่เดิม" เพื่อไม่ให้ import เดิมพัง แล้วค่อยลบ re-export เมื่อไม่เหลือผู้ใช้

| ไฟล์เดิม | ปลายทาง | ประเภท |
|---|---|---|
| `lib/backend.ts` | `core/api/rpc.ts` + `features/*/api.ts` | แตกไฟล์, signature คงเดิม |
| `lib/store.tsx` | `features/settings`, `features/schedule`, `core/auth/session` | แตก + ลด localStorage (ต้องอนุมัติ) |
| `components/AppShell.tsx` | `core/layout/*` | แตกไฟล์ |
| `components/ScheduleBoard.tsx` | `features/schedule/components/*` | แตกไฟล์ |
| `components/ui.tsx`, `charts.tsx`, `icons.tsx` | `core/ui/*` | ย้าย, รวม `Kpi`/`KpiCard` |
| `lib/conflicts.ts`, `lib/time.ts` | `features/schedule/logic`, `core/time.ts` | ย้าย |
| `lib/live-report.ts`, `LiveReport.tsx` | `features/live-ops/*` | ย้าย |
| `lib/stats.ts`, `TeamSummary.tsx` | `features/performance/*` | ย้าย |
| `lib/home.ts`, `HomeDashboard.tsx` | `features/dashboard/*` | ย้าย |
| `lib/notifications.ts` | `features/notifications/*` | ย้าย |
| `components/Feedback.tsx` | `features/issues/*` | ย้าย |
| `lib/sheet-*.ts`, `lib/published.ts` | `features/integrations/sheets/*` | ย้าย |
| `lib/visibility.ts`, `AdminOnly.tsx` | `features/roles/*` | ย้าย |
| `Auth.tsx`, `Accounts.tsx`, `AvatarEditor.tsx` | `features/auth/*` | ย้าย |
| `lib/mock-data.ts` | แยก `REAL_SHOPS` ออกไป config/DB; mock เหลือใช้ใน test/local-dev | ต้องอนุมัติ |
| `lib/sync.ts`, `AutoSync.tsx`, `lib/import.ts` + `/admin/import` | ตัดสินใจ: เลิกใช้ หรือเปลี่ยนให้เขียน server | ต้องอนุมัติ |
| `prisma/`, `@prisma/client` | เก็บเป็น reference หรือลบ | ต้องอนุมัติ |
| `supabase/schema.sql`, `002-*.sql` | `supabase/legacy/` | ต้องอนุมัติ |

## 4. สิ่งที่ห้ามเปลี่ยนระหว่างย้าย

- URL ทุกหน้า, ชื่อและ payload ของ RPC, key localStorage ที่ยังใช้ (`live-schedule:session` ฯลฯ), ผลลัพธ์ UI
- ทุกขั้นต้องผ่าน `npm test` + `npm run typecheck` + `npm run build:pages`
