// โหมดสี: ค่าเริ่มต้น = สว่าง (ไม่ตามโหมดมืดของเครื่อง) · เปลี่ยนเป็นมืดได้ที่เมนูโปรไฟล์ แล้วจำไว้ในเครื่องนี้
import { storage } from "./storage";

export const THEME_KEY = "live-schedule:theme";
const BAR = { light: "#ffffff", dark: "#161b22" };

/** โหมดที่เลือกไว้ในเครื่องนี้ · ยังไม่เคยเลือก = สว่าง */
export const savedDark = () => storage.get<"light" | "dark">(THEME_KEY) === "dark";

export function applyTheme(isDark: boolean) {
  const root = document.documentElement;
  root.setAttribute("data-theme", isDark ? "dark" : "light");
  root.classList.toggle("dark", isDark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", isDark ? BAR.dark : BAR.light);
}

export function setTheme(isDark: boolean) {
  storage.set(THEME_KEY, isDark ? "dark" : "light");
  applyTheme(isDark);
}

/** สคริปต์ที่รันก่อนแสดงหน้า (app/layout.tsx): ใช้โหมดมืดเฉพาะเมื่อเคยเลือกไว้ — ไม่มีจังหวะกระพริบ */
export const THEME_BOOT = `try{if(localStorage.getItem(${JSON.stringify(THEME_KEY)})==='"dark"'){var r=document.documentElement;r.setAttribute("data-theme","dark");r.classList.add("dark");var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content","${BAR.dark}")}}catch(e){}`;
