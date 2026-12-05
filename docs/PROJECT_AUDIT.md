# PROJECT AUDIT — GO LIVE

> ตรวจจากไฟล์จริงใน repo (`main` @ `cd3c654`) วันที่ 2026-12-05 แบบอ่านอย่างเดียว ยังไม่ได้รัน `npm test` / `typecheck` เพราะเครื่องตรวจไม่มี Node และยังไม่ได้ตรวจฐานข้อมูล Supabase จริงว่ามี migration ใดบ้าง

## 1. Frontend Framework และโครงสร้างหน้าจอ

- Next.js 15 (App Router) + React 19 + TypeScript strict, ใช้ OMNIX Design System (`app/omnix-ds.css`) + `app/app.css` (1,963 บรรทัด), กราฟใช้ Recharts (`components/charts.tsx`)
- `app/layout.tsx` เป็น server component ห่อทุกหน้าด้วย `<AppShell>`; ทุก `page.tsx` เป็น `"use client"` ยกเว้น `platform/[slug]/page.tsx`
- หน้าเว็บทั้งหมด 13 หน้า:

| Route | หน้าที่ |
|---|---|
| `/` | แอดมินเห็น `HomeDashboard`; คนอื่นถูก redirect ไป `/schedule/me` ฝั่ง client (`app/page.tsx:12-14`) |
| `/schedule/me` | ตารางของฉัน + KPI + `MySalesCard` |
| `/schedule/team` | ตารางรวม (`ScheduleBoard`) อ่าน filter จาก URL |
| `/platform/[slug]` | ตารางตามแพลตฟอร์ม (สร้างตอน build แค่ shopee, tiktok) |
| `/shop?id=` | ตารางรายร้าน |
| `/team/members`, `/team/summary` | สถิติรายคน / สรุปทีม |
| `/feedback` | แจ้งปัญหา/ไอเดียถึงผู้พัฒนา |
| `/admin/{dashboard,reports,settings,shops,members,import}` | หน้าแอดมิน ห่อด้วย `<AdminOnly>` |

## 2. Backend และ API Architecture

- ไม่มี server ของตัวเองใน production: เว็บ static export ขึ้น GitHub Pages (`next.config.mjs:4-9`, `scripts/build-pages.mjs`)
- Backend จริงคือ **Supabase PostgreSQL ผ่าน RPC** — `lib/backend.ts` มี helper `rpc()` POST ไป `/rest/v1/rpc/<fn>` (`:76-86`) ฟังก์ชันหลัก: `gl_login/me/logout/change_password`, `gl_list_users/save_user`, `gl_get_schedule`, `gl_reports/report_save/report_clear`, `gl_admin_publish`, `gl_set_shop_hidden`, `gl_avatars/set_avatar`, `gl_mc_starts`, `gl_feedback_*`
- RPC ทุกตัวเป็น `SECURITY DEFINER` ตรวจ token ผ่าน `_gl_user(token)` และตรวจ role ในฟังก์ชัน
- `app/api/sheet/route.ts` (proxy CSV ของ Google) ถูกย้ายออกตอน build static จึงไม่มีใน production; โหมด static ดึง Google ตรง (`lib/sync.ts:11-20`)
- มี `backendMode` = `supabase | local-dev | off` (`backend.ts:13`); local-dev เก็บทุกอย่างใน localStorage และรหัสผ่านทุกบัญชีคือ `1234`

## 3. Routing และ Navigation

- เมนู Sidebar, Bottom bar มือถือ (5 ปุ่มตายตัว), breadcrumb ฮาร์ดโค้ดใน `components/AppShell.tsx` (`:117-124`, `:225-271`, `:324-332`)
- รายการร้านใน Sidebar มาจากข้อมูลจริง (`useVisibility().shopsOf`) ลิงก์แบบ `/shop?id=`
- แพลตฟอร์มฮาร์ดโค้ด: `generateStaticParams` คืนแค่ shopee/tiktok และ `dynamicParams=false`
- `not-found.tsx` และ PWA manifest ชี้ไป `/schedule/me`

## 4. Components และ Shared Components

| ไฟล์ | บรรทัด | ข้อสังเกต |
|---|---|---|
| `AppShell.tsx` | 652 | รวม providers, sidebar, header, การแจ้งเตือน, เมนูโปรไฟล์, sync ชีต (`:551-560`), pull-to-refresh, MutationObserver ใส่ `data-label` ตาราง — ปน UI/logic/data |
| `ScheduleBoard.tsx` | 785 | filter, CSV export, ปฏิทินมือถือ/เดสก์ท็อป, month, agenda, modal ในไฟล์เดียว |
| `HomeDashboard`, `MonthOverview`, `LiveReport`, `TeamSummary` | 197–255 | ใช้ logic จาก `lib/*` บางส่วน |
| `ui.tsx` | 222 | primitives ร่วม: Button, Card, KpiCard, Modal, Field, Toggle ฯลฯ |

- โค้ดซ้ำ: `Kpi` (`charts.tsx:82`) กับ `KpiCard` (`ui.tsx:36`); mapping `"SHOPEE" ? "Shopee" : "TikTok"` ซ้ำ ≥10 จุดแทนการใช้ `platformByCode`; การคำนวณเวลาปัจจุบันเป็นนาทีซ้ำหลายหน้า
- โค้ดไม่ได้ใช้: `Settings.slotMinutes`, `CONTROL_CLASS`, ไอคอนบางตัว

## 5. Authentication และ User Management

- ตาราง `gl_users` เก็บรหัสผ่านแบบ bcrypt; `gl_sessions` เก็บ SHA-256 ของ token สุ่ม 32 ไบต์ (`supabase/003-login.sql`)
- session 30 วันแบบเลื่อนต่ออัตโนมัติ ไม่มีอายุสูงสุด; ล็อกบัญชี 15 นาทีเมื่อผิด 5 ครั้ง
- token เก็บใน localStorage (`live-schedule:session`, `backend.ts:58-63`)
- `must_change` (บังคับเปลี่ยนรหัส) บังคับแค่ฝั่ง client (`Auth.tsx:44`) — RPC ไม่ตรวจ
- จัดการบัญชีใน `components/Accounts.tsx`; แอดมินลดสิทธิ์/ปิดบัญชีตัวเองไม่ได้ (ตรวจทั้ง client และ SQL `003:167-169`)

## 6. Role & Permission ของ MC / Admin

- role มีแค่ `ADMIN | EMPLOYEE` (CHECK `003:20`); **MC ไม่ใช่ role** แต่คือบัญชีที่ผูก `host_id` (`store.tsx:87`)
- 1 บัญชี = 1 role + host_id ได้ไม่เกิน 1 → ADMIN ที่มี host_id = MC + Admin โดยปริยาย; ไม่มีโมเดล multi-role จริง
- ฝั่ง server: ทุกตาราง RLS + `revoke all` จาก anon/authenticated; RPC ตรวจ role เอง
- ยอดขาย: `gl_reports` คืน `sales` เฉพาะแอดมินหรือ host ของรอบนั้น (`003:240`)
- ช่องโหว่ที่พบ: หน้าแอดมินกันแค่ฝั่ง UI (`AdminOnly.tsx`); `gl_reports` ไม่กรองร้านที่ซ่อน; `employeeTeamView` ไม่มีผลกับพนักงาน (ดูข้อ 7)

## 7. Database และ Data Structure ปัจจุบัน

มี 3 ชุดโครงสร้างที่ไม่ตรงกัน:

1. **Supabase (ใช้งานจริง)** — `gl_published` (แถวเดียว JSONB เก็บตารางทั้งหมด เขียนทับ ไม่เก็บประวัติ), `live_reports` + `live_report_log`, `gl_users`, `gl_sessions`, `gl_sync_keys`, `gl_hidden_shops`, `gl_avatars` (base64), `gl_feedback`, `gl_users.started_at`
2. **Supabase relational ที่เตรียมไว้** — `009/010/011` (`gl_data_*`, `gl_local_*`) ยังไม่ได้สลับให้แอปอ่าน
3. **Prisma** — `prisma/schema.prisma` + `0001_init` ไม่มีโค้ดใด import `@prisma/client`

ข้อมูลที่อยู่ใน **localStorage ของเบราว์เซอร์เท่านั้น** (`live-schedule:db`): การแก้ร้าน/สมาชิก, import history/errors/backups, sync sources, **settings**, **audit log**

## 8. Google Sheets Integration และระบบ Sync

- เส้นทางที่ใช้จริง: GitHub Actions cron ทุก 30 นาที + push + manual → `scripts/sync-sheet.ts` อ่านชีต (`lib/sheet-sync.ts` scrape `/htmlview` หา tab แล้วโหลด CSV) → `parseMatrixTab` → `buildPublished` → RPC `gl_publish_schedule(SYNC_KEY, data)`
- แอดมินกดซิงก์จากเว็บได้: อ่านชีตในเบราว์เซอร์แล้ว `gl_admin_publish` (`AppShell.tsx:552-560`)
- tab ที่ผิดรูปแบบจะคงข้อมูลเดิม (`published.ts:94-99`); publish ทุกรอบแม้ไม่เปลี่ยน; server ตรวจแค่รูปทรง JSON
- Sheet ID ฮาร์ดโค้ดใน `lib/sheet-sync.ts:9` และ `pages.yml:22`
- เส้นทางเก่า (`lib/sync.ts`, `AutoSync.tsx`, `/admin/import`) เขียนลง localStorage อย่างเดียว และถูก `applyPublished` เขียนทับทุกครั้งที่โหลดข้อมูลชีต (`store.tsx:376`) → **ใช้งานได้ไม่จริง แต่ UI ยังเปิดอยู่**

## 9. State Management

- `lib/store.tsx` (410 บรรทัด) เป็น React Context เดียวรวม: persistence localStorage, permission, import, merge ข้อมูล server, polling รายงานทุก 120 วินาที
- `lib/i18n.tsx` มี `t(th, en)` แต่ใช้แค่ `AppShell` และ `HomeDashboard`
- `lib/visibility.ts` กรองร้าน/ตารางตาม `isAdmin`, `employeeTeamView`, `hiddenShops`
- `buildMockDb()` ยังเป็นฐานเริ่มต้นใน production เมื่อไม่มีข้อมูลในเครื่อง (`store.tsx:121`); `REAL_SHOPS` ใน `mock-data.ts:17-20` ถูกใช้ใน production (`published.ts`)

## 10. Notification System

- มีแค่กระดิ่งในแอป คำนวณฝั่ง client ทุก 60 วินาที (`lib/notifications.ts`): ไลฟ์ถัดไปของ MC, ตารางชนใน 7 วัน (สูงสุด 6), สถานะ import/sync ของแอดมิน
- สถานะ "อ่านแล้ว" เก็บรายเครื่อง; ไม่มี Web Push, service worker, LINE, email

## 11. Environment Variables และ Configuration

- Client: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_STATIC_EXPORT`, `NEXT_PUBLIC_BASE_PATH`, `NEXT_PUBLIC_BUILD_SHA`
- Build: `STATIC_EXPORT`, `NEXT_BASE_PATH`, `NEXT_DIST_DIR`
- Sync: `SHEET_ID`, `SYNC_KEY` (GitHub secret), `SUPABASE_URL`, `SUPABASE_KEY`; Migration: `DATABASE_URL`
- มีค่า fallback ฮาร์ดโค้ด: Supabase URL + publishable key (`backend.ts:9-10`, `sync-sheet.ts:12-13`) — CI ไม่ส่ง `SUPABASE_URL/KEY` จึงใช้ค่าฮาร์ดโค้ดเสมอ
- ค่าที่แอดมินน่าจะอยากปรับแต่ฝังในโค้ด: รายการแพลตฟอร์ม, `REAL_SHOPS`, สี MC, ชั่วโมงทำงาน 08–18, ช่วงเวลา preset, รอบ sync, เกณฑ์ "sync ช้า" 120 นาที, ระยะแจ้งเตือน 7 วัน

## 12. ระบบ Build, Deploy และ Dependencies

- Workflow `.github/workflows/pages.yml`: `sync` (cron 30 นาที) และ `build` → `npm test` → `build:pages` → ลบ `out/data` → deploy Pages
- gate มีแค่ `npm test`; **ไม่มี typecheck, lint, format, ตรวจ SQL**
- SQL ใน `supabase/` รันมือใน SQL Editor ไม่มีระบบติดตาม migration; รัน `schema.sql` หรือ `002` ซ้ำหลัง `003` จะสร้างฟังก์ชัน PIN เดิมพร้อมสิทธิ์ anon และ PIN แอดมิน `0000` กลับมา
- Tests (`node --test`): conflict, import validation, sheet parsing, live report, stats, home — ไม่มี test ของ SQL/RPC
- Dependencies: `@prisma/client` ไม่ได้ใช้; `boxicons` ใช้แค่ตอน gen icons; ไม่มี Docker, ESLint, Prettier

## สรุปปัญหาหลัก (เรียงตามความรุนแรง)

| # | ปัญหา | ผลกระทบ |
|---|---|---|
| P1 | Settings / ร้าน / สมาชิก / audit log เก็บใน localStorage ของแอดมินเครื่องเดียว | การตั้งค่าไม่ไปถึงพนักงาน, ข้อมูลหายเมื่อล้างเบราว์เซอร์, ไม่มี audit จริง |
| P2 | SQL รันมือ ไม่มี migration tracking + ไฟล์เก่ารันซ้ำแล้วเปิดช่องโหว่ | ความเสี่ยงความปลอดภัยและ schema drift |
| P3 | Import / AutoSync เดิมถูกเขียนทับ แต่ UI ยังเปิด | แอดมินเข้าใจผิดว่านำเข้าแล้ว |
| P4 | Schema 3 ชุดไม่ตรงกัน (Prisma, JSONB, relational) | สับสนเวลาพัฒนาฟีเจอร์ใหม่ |
| P5 | ไม่มี server audit สำหรับ publish, จัดการผู้ใช้, login, ซ่อนร้าน | ตรวจย้อนหลังไม่ได้ |
| P6 | Auth gaps: `must_change` ไม่ตรวจที่ server, token ใน localStorage, session เลื่อนไม่สิ้นสุด, `gl_reports` ไม่กรองร้านที่ซ่อน | ความปลอดภัย |
| P7 | Server เชื่อข้อมูลจาก client (publish JSON ทั้งก้อน, report payload ไม่เทียบกับตาราง) | ข้อมูลผิดได้จากเบราว์เซอร์ใดก็ได้ที่เป็นแอดมิน/MC |
| P8 | ไฟล์ใหญ่ปนหลายหน้าที่ (`AppShell`, `ScheduleBoard`, `store`) | แก้ยาก เสี่ยงกระทบกัน |
| P9 | CSS desktop-first, 82 `!important`, 123 สี hex ฮาร์ดโค้ด | ขัดกับมาตรฐาน mobile-first |
| P10 | CI ไม่มี typecheck/lint | bug type หลุดขึ้น production ได้ |
| P11 | ไม่มีโครงสร้างรองรับ Open Slots, Confirmation, No-Show, Cancellation, Commission, Announcements, Notification จริง | ต้องออกแบบใหม่ทั้งหมด (ดู BUSINESS_RULES.md) |

## ยังไม่ได้ตรวจ

- ผล `npm test` / `tsc` (ไม่มี Node ในเครื่อง)
- migration ที่ apply แล้วบน Supabase production
- CORS ของ Google Sheets ในโหมด static, contrast สี และการใช้คีย์บอร์ดในปฏิทิน
