import type { Metadata, Viewport } from "next";
import { AppShell } from "@/components/AppShell";
import { THEME_BOOT } from "@/lib/theme";
import "./omnix-ds.css";
import "./app.css";

// ฟอนต์หลักของแอป (ชุดเดียวกับ OMNIX): Inter (อังกฤษ/ตัวเลข) + IBM Plex Sans Thai (ไทย ไม่มีหัว) + Noto Sans Thai (สำรอง)
// โหลดในเบราว์เซอร์จาก Google Fonts (ไม่ดาวน์โหลดตอน build) → ทุกเครื่องเห็นตัวอักษรเหมือนกัน · ขนาด/น้ำหนักตั้งที่ app/app.css (Typography)
const FONTS = "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=IBM+Plex+Sans+Thai:wght@400;500;600;700&family=Noto+Sans+Thai:wght@400;500;600;700&display=swap";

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
  // ค่าเริ่มต้นโหมดสว่าง (ไม่ตามโหมดมืดของเครื่อง) — ถ้าเลือกโหมดมืดไว้ lib/theme เปลี่ยนสีแถบบนให้
  themeColor: "#ffffff",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="th" data-theme="light" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href={FONTS} />
        {/* โหมดสี: เริ่มต้นสว่าง · ใช้โหมดมืดเฉพาะเมื่อผู้ใช้เลือกไว้ (รันก่อนแสดงหน้า) */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
