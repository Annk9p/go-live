"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useStore } from "@/lib/store";
import { storage } from "@/lib/storage";
import { effectiveNavMode, NAV_MODE_KEY, type NavMode } from "@/lib/mobile-nav";

const Context = createContext<{ mode: NavMode; setMode(mode: NavMode): void } | null>(null);

export function MobileNavModeProvider({ children }: { children: ReactNode }) {
  const { isAdmin, me } = useStore();
  const [saved, setSaved] = useState<NavMode | null>(null);
  useEffect(() => {
    const value = storage.get<NavMode>(NAV_MODE_KEY);
    setSaved(value === "mc" || value === "admin" ? value : null);
  }, []);
  const mode = effectiveNavMode(isAdmin, me.isHost, saved);
  const setMode = (value: NavMode) => {
    if (!isAdmin || !me.isHost) return;
    storage.set(NAV_MODE_KEY, value);
    setSaved(value);
  };
  return <Context.Provider value={{ mode, setMode }}>{children}</Context.Provider>;
}

export function useMobileNavMode() {
  const value = useContext(Context);
  if (!value) throw new Error("MobileNavModeProvider missing");
  return value;
}
