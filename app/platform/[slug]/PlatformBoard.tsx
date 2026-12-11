"use client";
import { useCallback, useMemo } from "react";
import { notFound } from "next/navigation";
import { platformBySlug, type Schedule } from "@/lib/types";
import { useVisibility } from "@/lib/visibility";
import { useStore } from "@/lib/store";
import { todayBangkok } from "@/lib/time";
import { ScheduleBoard } from "@/components/ScheduleBoard";
import { PageHead } from "@/components/ui";

export function PlatformBoard({ slug }: { slug: string }) {
  const p = platformBySlug(slug);
  const { shopsOf, schedules } = useVisibility();
  const { myPlatforms } = useStore();
  const code = p?.code;
  const base = useCallback((s: Schedule) => s.platform === code, [code]);
  // จำนวน MC ที่มีไลฟ์เดือนนี้ในร้านที่มองเห็นของ Platform นี้
  const month = todayBangkok().slice(0, 7);
  const shopIds = p ? shopsOf(p.code).map((s) => s.id).join(",") : "";
  const mcCount = useMemo(() => {
    const ids = new Set(shopIds.split(","));
    return new Set(schedules.filter((s) => s.platform === code && s.status !== "CANCELLED" && s.date.startsWith(month) && ids.has(s.shopId)).map((s) => s.hostId)).size;
  }, [schedules, code, month, shopIds]);
  if (!p) notFound();
  // MC ปิดแพลตฟอร์มนี้ไว้ → ไม่แสดงหน้าของแพลตฟอร์มนั้น
  if (!myPlatforms.includes(p.code)) return <div className="ox-empty"><p className="ox-empty__title">ไม่ได้เปิดแพลตฟอร์ม {p.name}</p><p className="ox-muted">เปิดได้ที่หน้าโปรไฟล์ → แพลตฟอร์มที่ไลฟ์</p></div>;
  const shops = shopsOf(p.code);
  return (
    <>
      <PageHead platform={p.code} title={`ตารางไลฟ์ ${p.name}`} desc={`รวมตารางไลฟ์ ${shops.length} ร้านค้า · ${mcCount} MC`} />
      <ScheduleBoard key={p.code} pageKey={`pf-${p.slug}`} base={base} defaultView="overview" initialView={{ view: "overview" }} shopOptions={shops} show={{ shop: true, host: true }} />
    </>
  );
}
