"use client";
// สิทธิ์การมองเห็นข้อมูล: Admin เห็นทั้งหมด · MC (บทบาท EMPLOYEE) เห็นทั้งทีม หรือเฉพาะร้านที่ตัวเองไลฟ์ (ตั้งค่าได้)
import { useMemo } from "react";
import { useStore } from "./store";
import type { PlatformCode } from "./types";
import { showsSlot } from "./mc-platforms";

export function useVisibility() {
  const { db, me, isAdmin, hiddenShops, myPlatforms } = useStore();
  return useMemo(() => {
    const restricted = !isAdmin && db.settings.employeeTeamView === "OWN_SHOPS";
    const ownShops = new Set(db.schedules.filter((s) => s.hostId === me.id).map((s) => s.shopId));
    // MC ที่ปิดบางแพลตฟอร์ม (supabase/023): ไม่เห็นรอบ/ร้านของแพลตฟอร์มนั้นเลย (lib/store กรองไว้แล้ว · กรองซ้ำที่นี่กันพลาด)
    const schedules = db.schedules.filter((s) => (!restricted || ownShops.has(s.shopId)) && (isAdmin || showsSlot(myPlatforms, me.id, s)));
    const shops = db.shops
      .filter((s) => (isAdmin ? true : s.active && !hiddenShops.has(s.id) && (myPlatforms.includes(s.platform) || ownShops.has(s.id))) && (!restricted || ownShops.has(s.id)))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    const shopsOf = (p: PlatformCode) => shops.filter((s) => s.platform === p);
    return { restricted, schedules, shops, shopsOf, platforms: myPlatforms };
  }, [db.schedules, db.shops, db.settings.employeeTeamView, me.id, isAdmin, hiddenShops, myPlatforms]);
}
