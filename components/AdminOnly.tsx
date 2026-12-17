"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useStore } from "@/lib/store";
import { ADMIN_MODULES, type AdminModule } from "@/lib/permissions";
import { Button, EmptyState } from "./ui";

/** หน้าจัดการระบบ — MC (บทบาท EMPLOYEE) เข้าไม่ได้ (Phase 2+ ต้องตรวจซ้ำฝั่ง API) · MC ที่มีสิทธิ์แอดมินแต่อยู่โหมด MC: ให้สลับโหมดก่อน */
// module (supabase/034): หมวดสิทธิ์ของหน้า · ไม่มีสิทธิ์ดู = แจ้งไม่มีสิทธิ์ · ดูได้อย่างเดียว = แถบแจ้งบนหน้า (ปุ่มแก้ไขปิดในหน้านั้นเอง)
export function AdminOnly({ children, module, anyOf }: { children: ReactNode; module?: AdminModule; anyOf?: AdminModule[] }) {
  const { isAdmin, canAdmin, setAppMode, can } = useStore();
  const router = useRouter();
  if (!isAdmin && canAdmin)
    return (
      <EmptyState title="หน้านี้ใช้ในโหมดแอดมิน" action={<Button variant="primary" onClick={() => { setAppMode("admin"); router.refresh(); }}>สลับเป็นโหมดแอดมิน</Button>}>
        ตอนนี้คุณใช้งานในโหมด MC
      </EmptyState>
    );
  if (!isAdmin)
    return (
      <EmptyState title="ไม่มีสิทธิ์เข้าถึงหน้านี้" action={<Link className="ox-btn ox-btn--secondary" href="/schedule/me">ไปที่ตารางไลฟ์ของฉัน</Link>}>
        หน้านี้สำหรับผู้ดูแลระบบเท่านั้น
      </EmptyState>
    );
  const mods = anyOf ?? (module ? [module] : []);
  if (mods.length && !mods.some((m) => can(m, "view"))) {
    const names = mods.map((m) => ADMIN_MODULES.find((x) => x.id === m)?.label ?? m).join(" / ");
    return (
      <EmptyState title="ไม่มีสิทธิ์เข้าถึงหน้านี้" action={<Link className="ox-btn ox-btn--secondary" href="/admin/dashboard">ไปที่ภาพรวมระบบ</Link>}>
        บัญชีของคุณยังไม่ได้รับสิทธิ์หมวด “{names}” · ติดต่อแอดมินหลักเพื่อขอสิทธิ์
      </EmptyState>
    );
  }
  return <>{module && !can(module, "manage") && <ViewOnlyNote module={module} />}{children}</>;
}

/** แถบแจ้ง "ดูได้อย่างเดียว" ของหมวด */
export function ViewOnlyNote({ module }: { module: AdminModule }) {
  const name = ADMIN_MODULES.find((x) => x.id === module)?.label ?? module;
  return <div className="ox-alert ox-alert--info ls-viewonly" role="status">สิทธิ์หมวด “{name}” ของคุณคือ <b>ดูได้อย่างเดียว</b> — แก้ไขไม่ได้ · ติดต่อแอดมินหลักเพื่อขอสิทธิ์จัดการ</div>;
}
