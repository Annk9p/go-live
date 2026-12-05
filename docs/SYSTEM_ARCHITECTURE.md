# SYSTEM ARCHITECTURE — GO LIVE

> เอกสารเสนอ ยังไม่ได้เปลี่ยนโค้ด ข้อเท็จจริงของระบบเดิมอ้างอิงจาก [PROJECT_AUDIT.md](PROJECT_AUDIT.md)

## 1. สถาปัตยกรรมเดิม

```mermaid
flowchart LR
  GS[Google Sheets] -->|cron 30 นาที<br/>scripts/sync-sheet.ts| GHA[GitHub Actions]
  GHA -->|gl_publish_schedule + SYNC_KEY| SB[(Supabase PostgreSQL<br/>gl_published JSONB<br/>live_reports, gl_users ...)]
  GHA -->|build:pages| GP[GitHub Pages<br/>Next.js static export]
  Browser[เบราว์เซอร์ MC/Admin] --> GP
  Browser -->|RPC gl_* + token| SB
  Browser -->|อ่านชีตตรง แล้ว gl_admin_publish| GS
  Browser <-->|settings, ร้าน, สมาชิก, audit,<br/>import history| LS[(localStorage)]
```

ลักษณะสำคัญ
- ไม่มี application server ใน production; business rule ฝั่ง server อยู่ใน PL/pgSQL (`SECURITY DEFINER` RPC)
- Business logic ฝั่ง client อยู่ใน `lib/*` ปนกับ `lib/store.tsx` และ component ขนาดใหญ่
- ข้อมูลส่วนหนึ่งอยู่ใน localStorage จึงไม่ใช่ข้อมูลกลาง

## 2. หลักการของสถาปัตยกรรมใหม่

1. **Server เป็นแหล่งความจริงเดียว** — ทุกข้อมูลที่ต้องแชร์ (settings, ร้าน, สมาชิก, audit, booking, การยืนยัน) อยู่ใน PostgreSQL; localStorage ใช้แค่ค่าแสดงผลส่วนตัว (theme, lang, view)
2. **Permission ตรวจที่ server เสมอ** — UI gating เป็นแค่ UX
3. **แยกชั้น**: UI → Feature hooks/logic → API client → Data access (RPC/SQL)
4. **Module แยกกัน** สื่อสารผ่าน interface/type ที่ export จาก `index.ts` ของแต่ละ module
5. **Config ที่แอดมินปรับได้อยู่ในฐานข้อมูล** ไม่ฝังในโค้ด
6. **งานตามเวลา (reminder, no-show, cancel window) ทำฝั่ง server** ไม่พึ่งเบราว์เซอร์ที่เปิดอยู่

## 3. สถาปัตยกรรมที่เสนอ

```mermaid
flowchart TB
  subgraph Client[Next.js static - GitHub Pages]
    UI[app/ routes - บางเบา] --> F[features/* : components + hooks + logic]
    F --> API[features/*/api.ts]
    API --> CORE[core/rpc.ts, core/session.ts, core/errors.ts]
  end
  subgraph Server[Supabase PostgreSQL]
    RPC[RPC gl_* : auth + role check + validation]
    T[(Tables: core, auth, schedule, slots,<br/>live_ops, performance, commission,<br/>notifications, announcements, issues,<br/>settings, audit_log)]
    JOBS[Scheduled jobs<br/>reminder 30 นาที / no-show]
    RPC --> T
    JOBS --> T
  end
  CORE -->|HTTPS + token| RPC
  SYNC[Integrations worker<br/>Sheets / Shopee / TikTok] --> RPC
  JOBS --> NOTI[Notification channel - PENDING]
```

### ทางเลือกด้าน runtime (ต้องอนุมัติ)

| ทางเลือก | รายละเอียด | ข้อดี | ข้อเสีย |
|---|---|---|---|
| **A. คง static + Supabase (แนะนำในระยะแรก)** | ตรรกะ server อยู่ใน RPC/SQL; งานตามเวลาใช้ `pg_cron` หรือ Supabase Edge Functions | ไม่ต้องดูแล server, ต่อจากของเดิมได้ทันที | logic ใน PL/pgSQL ทดสอบยากกว่า, ผูกกับ Supabase |
| B. เพิ่ม API server (Next.js server / Node) บน Docker + PostgreSQL | ย้าย business logic ไป TypeScript server | test ง่าย, ย้ายผู้ให้บริการ DB ได้ | ต้องมีที่ host, เปลี่ยน API contract และ auth — ห้ามในรอบนี้ |

แผนนี้ออกแบบให้ **เริ่มจาก A** โดยแยก `features/*/api.ts` ไว้ เพื่อให้ย้ายไป B ภายหลังได้โดยแก้แค่ชั้น API

> GitHub Actions cron (ปัจจุบันทุก 30 นาที และอาจดีเลย์) **ไม่เหมาะ** กับการแจ้งเตือนก่อนไลฟ์ 30 นาที ต้องใช้ scheduler ที่ละเอียดระดับนาที

## 4. Modules และหน้าที่

| Module | หน้าที่ | ของเดิมที่เกี่ยวข้อง |
|---|---|---|
| Core | RPC client, session, error, time (Asia/Bangkok), i18n, design tokens, layout shell | `lib/backend.ts` (rpc), `lib/time.ts`, `lib/i18n.tsx`, `AppShell.tsx`, `ui.tsx` |
| Auth | login, logout, เปลี่ยนรหัส, จัดการบัญชี | `components/Auth.tsx`, `Accounts.tsx`, `003-login.sql` |
| Roles | role/permission, MC + Admin, `can()` helper | `store.tsx:87,346-347`, `AdminOnly.tsx`, `lib/visibility.ts` |
| Dashboard | หน้าแรกแอดมิน/MC | `HomeDashboard.tsx`, `lib/home.ts` |
| Schedule | ตารางส่วนตัว/รวม/แพลตฟอร์ม/ร้าน, conflict | `ScheduleBoard.tsx`, `MonthOverview.tsx`, `lib/conflicts.ts` |
| Open Slots | เปิด slot, จองทันที, ยกเลิก | ใหม่ |
| Live Operations | ยืนยันก่อนไลฟ์, สถานะไลฟ์, no-show, re-live, บันทึกผลไลฟ์ | `LiveReport.tsx`, `lib/live-report.ts`, `live_reports` |
| Performance | ยอดขาย สถิติ รายงาน | `lib/stats.ts`, `TeamSummary.tsx`, `/admin/reports` |
| Commission | คำนวณคอมมิชชัน | ใหม่ (กฎ PENDING) |
| Notifications | แจ้งเตือนในแอป + ช่องทางภายนอก | `lib/notifications.ts` |
| Announcements | บอร์ดประกาศ | ใหม่ |
| Issue Reports | แจ้งปัญหา | `/feedback`, `gl_feedback` (ต่อยอด) |
| Integrations | Google Sheets, Shopee report, TikTok API | `lib/sheet-*.ts`, `lib/published.ts`, `scripts/sync-sheet.ts` |
| Database | schema, migration, data access | `supabase/*.sql` |
| Settings | config ที่แอดมินปรับได้ + audit | `/admin/settings`, `store.tsx` settings |

## 5. Dependencies ระหว่าง Module

```mermaid
flowchart LR
  Core --> Auth --> Roles
  Roles --> Settings
  Roles --> Schedule
  Integrations --> Schedule
  Schedule --> OpenSlots[Open Slots]
  Schedule --> LiveOps[Live Operations]
  OpenSlots --> LiveOps
  LiveOps --> Performance --> Commission
  LiveOps --> Notifications
  OpenSlots --> Notifications
  Announcements --> Notifications
  IssueReports[Issue Reports] --> Notifications
  Performance --> Dashboard
  Schedule --> Dashboard
  Settings -.config.-> OpenSlots & LiveOps & Notifications & Commission
  Audit[(Audit Trail)]:::x
  classDef x fill:#eee
```

กฎ: ลูกศรชี้ทางเดียว ห้าม module ปลายทางย้อนเรียก module ต้นทาง; Audit trail เป็นบริการของ Core ที่ทุก module เขียนได้

## 6. Cross-cutting

- **Error handling**: `core/errors.ts` แปลง error code จาก RPC (`AUTH`, `FORBIDDEN`, `LOCKED`, `VALIDATION` ...) เป็นข้อความ UI ที่เดียว
- **Logging & Audit**: ตาราง `gl_audit_log` ฝั่ง server เขียนจากใน RPC (ไม่เชื่อ client); log ฝั่ง client ส่งแค่ error ที่จำเป็น
- **Security**: RLS + revoke ทุกตาราง (คงแนวเดิม), ตรวจ `must_change` ใน `_gl_user`, กรองร้านที่ซ่อนใน `gl_reports`, จำกัดอายุ session สูงสุด — ทั้งหมดเป็นการเปลี่ยน auth ต้องอนุมัติแยก
- **Config**: env สำหรับ infra เท่านั้น; ค่าธุรกิจอยู่ในตาราง settings
- **Docker**: `docker-compose.yml` สำหรับ PostgreSQL local เพื่อรัน migration/test SQL — ไม่ใช่ runtime production ในทางเลือก A
