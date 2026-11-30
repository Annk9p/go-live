import type { MetadataRoute } from "next";

// ติดตั้งเป็นแอปบนหน้าจอโทรศัพท์ได้ (Add to Home Screen) — เปิดแบบเต็มจอเหมือนแอป
export const dynamic = "force-static";
const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "GO LIVE — ตารางไลฟ์",
    short_name: "GO LIVE",
    description: "ตารางไลฟ์ Shopee / TikTok ของทีม",
    lang: "th",
    start_url: `${base}/schedule/me`,
    scope: `${base}/`,
    display: "standalone",
    orientation: "portrait",
    background_color: "#f8fafc",
    theme_color: "#ffffff",
    icons: [
      { src: `${base}/icons/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `${base}/icons/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
      { src: `${base}/icons/maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
