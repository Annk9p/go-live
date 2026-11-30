import type { Metadata, Viewport } from "next";
import { AppShell } from "@/components/AppShell";
import "./omnix-ds.css";
import "./app.css";

// ฟอนต์: ใช้ฟอนต์ระบบแบบ iOS (-apple-system / SF Pro + ฟอนต์ไทยของระบบ) — ไม่โหลดเว็บฟอนต์ใด ๆ · ตั้งค่าที่ app/app.css (Typography)

export const metadata: Metadata = {
  title: "GO LIVE",
  description: "GO LIVE — ระบบจัดการตารางไลฟ์ Shopee / TikTok ของทีม",
  applicationName: "GO LIVE",
  // iPhone: เพิ่มลงหน้าจอโฮมแล้วเปิดเต็มจอแบบแอป
  appleWebApp: { capable: true, title: "GO LIVE", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#ffffff" }, { media: "(prefers-color-scheme: dark)", color: "#161b22" }],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="th" suppressHydrationWarning>
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
