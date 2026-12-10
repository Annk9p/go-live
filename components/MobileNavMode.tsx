"use client";
// โหมด MC / แอดมิน — เก็บที่ store (ใช้ร่วมทั้งเมนูมือถือ เมนูข้าง และหน้าจอ) · ไฟล์นี้คงไว้ให้คอมโพเนนต์เดิมเรียกได้เหมือนเดิม
import type { ReactNode } from "react";
import { useStore } from "@/lib/store";
import type { NavMode } from "@/lib/mobile-nav";

export function MobileNavModeProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function useMobileNavMode(): { mode: NavMode; setMode(mode: NavMode): void } {
  const { appMode, canSwitchMode, setAppMode } = useStore();
  return { mode: appMode, setMode: (m) => { if (canSwitchMode) setAppMode(m); } };
}
