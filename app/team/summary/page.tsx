"use client";
// ผลงาน — MC: "ผลงานของฉัน" รายเดือน (components/MyPerformance · ยอดขาย ค่าคอม สถิติการทำงาน ดาวน์โหลด)
// ยอดขายเป็นข้อมูลส่วนตัว: MC เห็นของตัวเอง · แอดมินเห็น "สรุปผลงานทีม" (ข้อมูลการไลฟ์ ไม่มียอดขาย)
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useStore } from "@/lib/store";
import { TeamSummary } from "@/components/TeamSummary";
import { MyPerformance } from "@/components/MyPerformance";
import { showPersonalSummary } from "@/lib/mobile-nav";

/** แอดมิน = สรุปผลงานทีม (ไม่มียอดขาย) · คนอื่น = ผลงานของตัวเอง */
export default function SummaryPage() {
  return <Suspense fallback={<div className="ox-skeleton" style={{ height: 300 }} />}><SummaryContent /></Suspense>;
}

function SummaryContent() {
  const { isAdmin, user } = useStore();
  const personal = showPersonalSummary(isAdmin, !!user.host_id, useSearchParams().get("view"));
  return personal ? <MyPerformance /> : <TeamSummary />;
}
