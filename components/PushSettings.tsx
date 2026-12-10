"use client";
// การ์ด "แจ้งเตือนเข้ามือถือ" ในหน้าโปรไฟล์ (supabase/025 + Edge Function gl-notify · อนุมัติ 2026-12-10)
import { useEffect, useState } from "react";
import { useLang } from "@/lib/i18n";
import { backend, errorText } from "@/lib/backend";
import { disablePush, enablePush, pushState, testNotification, type PushState } from "@/lib/push";
import { useStore } from "@/lib/store";
import { useToast } from "./ui";

/** bare = ไม่มีกรอบการ์ดและหัวข้อ (ใช้ในหน้าต่างจากเมนูโปรไฟล์บนคอม) */
export function PushSettings({ bare = false }: { bare?: boolean }) {
  const { t } = useLang();
  const { isAdmin, me } = useStore();
  const toast = useToast();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void pushState().then(setState); }, []);
  if (state === null) return null;
  const on = state === "on";
  async function flip() {
    setBusy(true);
    if (on) { await disablePush(); setState("off"); toast("success", t("ปิดแจ้งเตือนบนเครื่องนี้แล้ว", "Notifications off on this device")); }
    else {
      const r = await enablePush();
      if (r.ok) { setState("on"); toast("success", t("เปิดแจ้งเตือนบนเครื่องนี้แล้ว", "Notifications on for this device")); }
      else if (r.error === "DENIED") { setState(await pushState()); toast("danger", t("ไม่ได้รับอนุญาตให้แจ้งเตือน — เปิดในการตั้งค่าของเครื่อง", "Permission denied — allow notifications in device settings")); }
      else toast("danger", r.error === "NOT_READY" ? t("ระบบแจ้งเตือนยังไม่พร้อม (แอดมินยังตั้งค่าตัวส่งไม่เสร็จ)", "Push isn't set up yet (admin setup pending)") : errorText(r));
    }
    setBusy(false);
  }
  // ทดสอบผ่านระบบจริง (supabase/027) · ยังไม่ได้รัน 027 → ทดสอบแค่การแสดงผลบนเครื่องนี้
  async function sendTest() {
    setBusy(true);
    const r = await backend.pushTest();
    if (r.ok) toast("success", t("ส่งแล้ว — แจ้งเตือนจะเด้งภายใน 1 นาที (ปิดแอปไว้ก็ได้)", "Sent — it should arrive within a minute (you can close the app)"));
    else if (r.error === "NOT_READY") {
      const ok = await testNotification();
      toast(ok ? "warning" : "danger", ok ? t("ทดสอบได้แค่บนเครื่องนี้ (ระบบส่งทดสอบยังไม่เปิด)", "Local test only (server test not set up yet)") : t("แสดงแจ้งเตือนไม่ได้", "Couldn't show a notification"));
    } else if (r.error === "NOT_FOUND") toast("danger", t("ยังไม่พบเครื่องที่เปิดรับ — ปิดแล้วเปิดสวิตช์ใหม่", "No device registered — turn the switch off and on again"));
    else if (r.error === "TOO_MANY") toast("warning", t("เพิ่งส่งไป รอสักครู่แล้วลองใหม่", "Just sent — wait a moment and try again"));
    else toast("danger", errorText(r));
    setBusy(false);
  }
  const what = isAdmin
    ? t("MC ยังไม่ยืนยันเมื่อเลยเวลาเริ่ม 10 นาที · MC ยกเลิกรอบ · MC ขอคนแทน", "MC not confirmed 10 min after start · cancellations · cover requests")
    : me.isHost ? t("อีก 30 นาทีถึงเวลาไลฟ์แต่ยังไม่ยืนยัน · มีคนขอให้ไลฟ์แทน · มี Slot ว่างให้จอง", "30 min before an unconfirmed live · cover requests · open slots")
    : t("แจ้งเตือนสำคัญจากทีม", "Important team alerts");
  return <div className={bare ? "ls-push-bare ls-profile-pf" : "ox-card ls-profile-page__settings ls-profile-pf"}>{!bare && <strong>{t("แจ้งเตือนเข้ามือถือ", "Phone notifications")}</strong>}
    <p className="ox-xs ox-muted" style={{ margin: 0 }}>{what}</p>
    {state === "ios-home" ? <p className="ox-xs ls-push-note">{t("iPhone/iPad: เปิดแอปจากหน้าจอโฮมก่อน — ใน Safari กดปุ่มแชร์ → \"เพิ่มไปยังหน้าจอโฮม\" แล้วเปิด GO LIVE จากไอคอนนั้น (iOS 16.4 ขึ้นไป)", "iPhone/iPad: open the app from your Home Screen first — in Safari tap Share → \"Add to Home Screen\" (iOS 16.4+)")}</p>
      : state === "unsupported" ? <p className="ox-xs ls-push-note">{t("เบราว์เซอร์นี้รับแจ้งเตือนไม่ได้ — ลอง Chrome / Safari เวอร์ชันล่าสุด", "This browser can't receive notifications — try the latest Chrome or Safari")}</p>
      : <>
        <label className="ls-profile-pf__row is-push"><span>{t("รับแจ้งเตือนบนเครื่องนี้", "Notify this device")}</span>
          <span className={`ls-switch${on ? " is-on" : ""}`}><input type="checkbox" role="switch" checked={on} disabled={busy || state === "denied"} aria-label={t("รับแจ้งเตือนบนเครื่องนี้", "Notify this device")} onChange={() => void flip()} /><i aria-hidden /></span>
        </label>
        {state === "denied" && <p className="ox-xs ls-push-note">{t("เครื่องนี้บล็อกการแจ้งเตือนของ GO LIVE ไว้ — เปิดอนุญาตในการตั้งค่าของเครื่อง/เบราว์เซอร์ แล้วกลับมาเปิดสวิตช์", "Notifications are blocked — allow them in device/browser settings, then come back")}</p>}
        {on && <button type="button" className={bare ? "ox-btn ox-btn--secondary ls-push-test" : "ls-push-test"} disabled={busy} onClick={() => void sendTest()}>{t("ส่งแจ้งเตือนทดสอบ", "Send a test notification")}</button>}
      </>}
  </div>;
}
