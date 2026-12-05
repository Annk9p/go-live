export type NavMode = "mc" | "admin";
export type McTab = "home" | "schedule" | "performance" | "announcements" | "profile";
export const NAV_MODE_KEY = "live-schedule:nav-mode";

export function effectiveNavMode(isAdmin: boolean, isHost: boolean, saved: NavMode | null): NavMode {
  return !isHost || (isAdmin && saved !== "mc") ? "admin" : "mc";
}

export function activeMcTab(pathname: string, view?: string | null): McTab | null {
  if (pathname === "/schedule/me") return view === "all" ? "schedule" : "home";
  if (pathname === "/schedule/team" || pathname.startsWith("/platform/") || pathname === "/shop" || pathname === "/team/members") return "schedule";
  if (pathname === "/team/summary") return "performance";
  if (pathname === "/announcements") return "announcements";
  if (pathname === "/profile") return "profile";
  return null;
}

export function showPersonalSummary(isAdmin: boolean, isHost: boolean, view: string | null): boolean {
  return !isAdmin || (isHost && view === "me");
}

export function showScheduleShortcuts(pathname: string, view?: string | null): boolean {
  return (pathname === "/schedule/me" && view === "all") || pathname === "/schedule/team" || pathname.startsWith("/platform/") || pathname === "/shop";
}
