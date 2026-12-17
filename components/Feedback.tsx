"use client";
// แจ้งปัญหา / เสนอแนะ / ติดต่อผู้พัฒนา — ฟอร์มส่งข้อความ (แนบรูปหน้าจอได้) + ตัวเปิดฟอร์มจากทุกหน้า
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { backend, errorText, type FeedbackItem, type FeedbackKind, type FeedbackStatus } from "@/lib/backend";
import { useStore } from "@/lib/store";
import { Button, Field, Modal, Segment, useToast } from "./ui";

export const FEEDBACK_KIND: Record<FeedbackKind, string> = { BUG: "แจ้งปัญหา", IDEA: "เสนอแนะ", CONTACT: "ติดต่อผู้พัฒนา" };
export const FEEDBACK_STATUS: Record<FeedbackStatus, string> = { NEW: "ใหม่", SEEN: "กำลังดำเนินการ", DONE: "เสร็จแล้ว" };
const PLACEHOLDER: Record<FeedbackKind, string> = {
  BUG: "เกิดอะไรขึ้น ทำอะไรอยู่ตอนนั้น และคาดว่าควรเป็นแบบไหน เช่น “กดบันทึกยอดขายแล้วขึ้นว่าบันทึกไม่สำเร็จ”",
  IDEA: "อยากให้แอปทำอะไรได้เพิ่ม หรือปรับตรงไหนให้ใช้ง่ายขึ้น",
  CONTACT: "พิมพ์ข้อความถึงผู้พัฒนา",
};

/** อุปกรณ์/เบราว์เซอร์แบบอ่านง่าย (ช่วยหาสาเหตุของปัญหา) */
function deviceInfo() {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? `iOS ${ua.match(/OS (\d+[_\d]*)/)?.[1]?.replace(/_/g, ".") ?? ""}` : /Android/.test(ua) ? `Android ${ua.match(/Android ([\d.]+)/)?.[1] ?? ""}` : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : "อื่น ๆ";
  const br = /Line\//.test(ua) ? "LINE" : /EdgA?\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "เบราว์เซอร์อื่น";
  const pwa = matchMedia("(display-mode: standalone)").matches ? " · แอปบนหน้าจอหลัก" : "";
  return `${os.trim()} · ${br} · ${innerWidth}×${innerHeight}${pwa}`;
}

/** ย่อรูปหน้าจอให้ด้านยาวไม่เกิน 1280px (JPEG) */
async function shrinkImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("เปิดไฟล์รูปนี้ไม่ได้")); i.src = url; });
    const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    let q = 0.82, out = c.toDataURL("image/jpeg", q);
    while (out.length > 580_000 && q > 0.4) { q -= 0.12; out = c.toDataURL("image/jpeg", q); }
    return out;
  } finally { URL.revokeObjectURL(url); }
}

export function FeedbackForm({ onDone, onCancel, initialKind = "BUG" }: { onDone: () => void; onCancel: () => void; initialKind?: FeedbackKind }) {
  const toast = useToast();
  const [kind, setKind] = useState<FeedbackKind>(initialKind);
  const [message, setMessage] = useState("");
  const [image, setImage] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function attach(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) { setErr("แนบได้เฉพาะไฟล์รูปภาพ"); return; }
    try { setErr(null); setImage(await shrinkImage(file)); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }

  async function send() {
    if (!message.trim()) { setErr("กรุณาพิมพ์ข้อความ"); return; }
    setBusy(true); setErr(null);
    const r = await backend.sendFeedback({
      kind, message: message.trim(), image,
      page: location.pathname.replace(process.env.NEXT_PUBLIC_BASE_PATH ?? "", "") + location.search,
      device: deviceInfo(), app_version: (process.env.NEXT_PUBLIC_BUILD_SHA ?? "").slice(0, 7),
    });
    setBusy(false);
    if (!r.ok) { setErr(errorText(r)); return; }
    toast("success", "ส่งข้อความแล้ว ขอบคุณค่ะ · ดูคำตอบได้ที่เมนู “แจ้งปัญหา / ติดต่อ”");
    onDone();
  }

  return (
    <>
      <div className="ox-modal__body ls-fb-form">
        <Segment<FeedbackKind> label="ประเภท" value={kind} onChange={setKind}
          options={(Object.keys(FEEDBACK_KIND) as FeedbackKind[]).map((k) => ({ value: k, label: FEEDBACK_KIND[k] }))} />
        <Field label="ข้อความ" required htmlFor="fb-msg" help={`${message.trim().length}/2000`}>
          <textarea id="fb-msg" className="ox-control" rows={5} maxLength={2000} value={message} placeholder={PLACEHOLDER[kind]} onChange={(e) => setMessage(e.target.value)} autoFocus />
        </Field>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { void attach(e.target.files?.[0]); e.target.value = ""; }} />
        {image ? (
          <div className="ls-fb-shot">
            <img src={image} alt="รูปที่แนบ" />
            <Button variant="ghost" size="sm" onClick={() => setImage("")}>เอารูปออก</Button>
          </div>
        ) : (
          <Button variant="secondary" onClick={() => fileRef.current?.click()}>แนบรูปหน้าจอ (ถ้ามี)</Button>
        )}
        <p className="ox-xs ox-muted">ระบบแนบชื่อบัญชี หน้าที่เปิดอยู่ และรุ่นอุปกรณ์ไปด้วย เพื่อช่วยหาสาเหตุ · แอดมินตอบกลับได้ที่หน้า “แจ้งปัญหา / ติดต่อ”</p>
        {err && <div className="ox-error" role="alert">{err}</div>}
      </div>
      <div className="ox-modal__foot">
        <Button variant="secondary" onClick={onCancel}>ยกเลิก</Button>
        <Button variant="primary" disabled={busy || !message.trim()} onClick={() => void send()}>{busy ? "กำลังส่ง…" : "ส่งข้อความ"}</Button>
      </div>
    </>
  );
}

/* ---------- เปิดฟอร์มได้จากทุกที่ + จำนวนข้อความใหม่ (แอดมิน) ---------- */
type Ctx = { open: (kind?: FeedbackKind) => void; newCount: number; reloadCount: () => void; sentAt: number };
const FeedbackCtx = createContext<Ctx>({ open: () => {}, newCount: 0, reloadCount: () => {}, sentAt: 0 });
export const useFeedback = () => useContext(FeedbackCtx);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const { isAdmin: isAdminMode, can } = useStore();
  const isAdmin = isAdminMode && can("feedback");
  const [kind, setKind] = useState<FeedbackKind | null>(null);
  const [newCount, setNewCount] = useState(0);
  const [sentAt, setSentAt] = useState(0);
  const reloadCount = useCallback(() => {
    if (!isAdmin) return;
    void backend.listFeedback().then((r) => { if (r.ok) setNewCount(r.items.filter((x: FeedbackItem) => x.status === "NEW").length); });
  }, [isAdmin]);
  useEffect(() => {
    reloadCount();
    if (!isAdmin) return;
    const id = setInterval(reloadCount, 5 * 60_000);
    return () => clearInterval(id);
  }, [isAdmin, reloadCount]);
  const close = () => setKind(null);
  return (
    <FeedbackCtx.Provider value={{ open: (k) => setKind(k ?? "BUG"), newCount, reloadCount, sentAt }}>
      {children}
      {kind && (
        <Modal title="แจ้งปัญหา / ติดต่อผู้พัฒนา" onClose={close} bare>
          <FeedbackForm initialKind={kind} onCancel={close} onDone={() => { close(); setSentAt(Date.now()); reloadCount(); }} />
        </Modal>
      )}
    </FeedbackCtx.Provider>
  );
}
