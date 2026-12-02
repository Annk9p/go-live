"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useStore } from "@/lib/store";
import { HomeDashboard } from "@/components/HomeDashboard";

// หน้าแรกหลังล็อกอิน: แอดมิน = ภาพรวมการไลฟ์ · คนอื่น → ตารางไลฟ์ของฉัน
// (ทำฝั่งเบราว์เซอร์ เพื่อให้ใช้กับเว็บแบบไฟล์ล้วนบน GitHub Pages ได้)
export default function Home() {
  const { isAdmin } = useStore();
  const router = useRouter();
  useEffect(() => { if (!isAdmin) router.replace("/schedule/me"); }, [isAdmin, router]);
  if (isAdmin) return <HomeDashboard />;
  return <div className="ox-skeleton" style={{ height: 320 }} aria-label="กำลังเปิดตารางไลฟ์ของฉัน" />;
}
