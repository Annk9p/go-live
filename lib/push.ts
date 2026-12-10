// แจ้งเตือนเข้ามือถือ (Web Push · อนุมัติ 2026-12-10) — ฝั่งเบราว์เซอร์
// iPhone/iPad: ต้องเพิ่มแอปลงหน้าจอโฮมก่อน (Safari → แชร์ → เพิ่มไปยังหน้าจอโฮม) และ iOS 16.4 ขึ้นไป
import { backend, type Result } from "./backend";

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export type PushState = "unsupported" | "ios-home" | "denied" | "off" | "on";

const isIOS = () => !/Android/.test(navigator.userAgent) && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
const standalone = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const supported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function registration() {
  return (await navigator.serviceWorker.getRegistration(`${BASE}/`)) ?? navigator.serviceWorker.register(`${BASE}/sw.js`, { scope: `${BASE}/` });
}

export async function pushState(): Promise<PushState> {
  if (typeof window === "undefined") return "unsupported";
  if (isIOS() && !standalone()) return "ios-home";
  if (!supported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration(`${BASE}/`);
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}

const b64ToBytes = (b64: string) => {
  const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

/** เปิดรับแจ้งเตือนบนเครื่องนี้ (ต้องเรียกจากการกดปุ่มของผู้ใช้) */
export async function enablePush(): Promise<Result | { ok: false; error: "DENIED" }> {
  const key = await backend.pushKey();
  if (!key.ok) return key;
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return { ok: false, error: "DENIED" };
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const server = b64ToBytes(key.key);
  let sub = await reg.pushManager.getSubscription();
  // กุญแจเปลี่ยน → สมัครใหม่
  const old = sub?.options.applicationServerKey;
  if (sub && old && !new Uint8Array(old).every((b, i) => b === server[i])) { await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: server });
  const j = sub.toJSON() as { endpoint: string; keys?: { p256dh?: string; auth?: string } };
  const r = await backend.pushSubscribe({ endpoint: j.endpoint, p256dh: j.keys?.p256dh ?? "", auth: j.keys?.auth ?? "" });
  if (!r.ok) await sub.unsubscribe().catch(() => undefined);
  return r;
}

/** ปิดรับแจ้งเตือนบนเครื่องนี้ (และตอนออกจากระบบ) */
export async function disablePush(): Promise<void> {
  if (!supported()) return;
  const reg = await navigator.serviceWorker.getRegistration(`${BASE}/`);
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await backend.pushUnsubscribe(sub.endpoint).catch(() => undefined);
  await sub.unsubscribe().catch(() => undefined);
}

/** แจ้งเตือนทดสอบบนเครื่องนี้ (ไม่ผ่านเซิร์ฟเวอร์) — ดูว่าเครื่องแสดงแจ้งเตือนได้ */
export async function testNotification(): Promise<boolean> {
  if (!supported()) return false;
  if (Notification.permission !== "granted" && (await Notification.requestPermission()) !== "granted") return false;
  const reg = await registration();
  await navigator.serviceWorker.ready;
  await reg.showNotification("GO LIVE · ทดสอบแจ้งเตือน", { body: "ถ้าเห็นข้อความนี้ เครื่องนี้รับแจ้งเตือนได้", icon: `${BASE}/icons/icon-192.png`, tag: "test", data: { url: "/profile" } });
  return true;
}
