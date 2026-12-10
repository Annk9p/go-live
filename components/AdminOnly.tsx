"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useStore } from "@/lib/store";
import { Button, EmptyState } from "./ui";

/** หน้าจัดการระบบ — MC (บทบาท EMPLOYEE) เข้าไม่ได้ (Phase 2+ ต้องตรวจซ้ำฝั่ง API) · MC ที่มีสิทธิ์แอดมินแต่อยู่โหมด MC: ให้สลับโหมดก่อน */
export function AdminOnly({ children }: { children: ReactNode }) {
  const { isAdmin, canAdmin, setAppMode } = useStore();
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
  return <>{children}</>;
}
