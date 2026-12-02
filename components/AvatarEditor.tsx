"use client";
// เปลี่ยนรูปโปรไฟล์ของตัวเอง: เลือกรูป → ครอปเป็นสี่เหลี่ยมจัตุรัส (เลื่อน/ซูมได้) → ย่อเป็น JPEG เล็ก ๆ ก่อนส่ง
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { useStore } from "@/lib/store";
import { Avatar, Button, Modal, useToast } from "./ui";

const OUT = 256; // ขนาดรูปที่บันทึก (px) — คมพอสำหรับจอ Retina ที่แสดงไม่เกิน ~88px
const VIEW = 220; // ขนาดกรอบครอปบนจอ

type Img = { el: HTMLImageElement; w: number; h: number };

function loadImage(file: File): Promise<Img> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const el = new Image();
    el.onload = () => { resolve({ el, w: el.naturalWidth, h: el.naturalHeight }); };
    el.onerror = () => { URL.revokeObjectURL(url); reject(new Error("เปิดไฟล์รูปนี้ไม่ได้ ลองเลือกรูป JPG หรือ PNG")); };
    el.src = url;
  });
}

export function AvatarEditor({ onClose }: { onClose: () => void }) {
  const { me, avatarOf, setMyAvatar } = useStore();
  const toast = useToast();
  const current = avatarOf(me.id);
  const fileRef = useRef<HTMLInputElement>(null);
  const [img, setImg] = useState<Img | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 }); // เลื่อนจากกึ่งกลาง (px บนจอ)
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  useEffect(() => () => { if (img) URL.revokeObjectURL(img.el.src); }, [img]);

  // สเกลให้ด้านสั้นเต็มกรอบพอดี แล้วคูณซูม
  const base = img ? VIEW / Math.min(img.w, img.h) : 1;
  const scale = base * zoom;
  const dispW = img ? img.w * scale : 0, dispH = img ? img.h * scale : 0;
  const clamp = (p: { x: number; y: number }) => ({
    x: Math.max(-(dispW - VIEW) / 2, Math.min((dispW - VIEW) / 2, p.x)),
    y: Math.max(-(dispH - VIEW) / 2, Math.min((dispH - VIEW) / 2, p.y)),
  });
  const view = clamp(pos);

  async function pick(file: File | undefined) {
    if (!file) return;
    setErr(null);
    if (!file.type.startsWith("image/")) { setErr("กรุณาเลือกไฟล์รูปภาพ"); return; }
    try { setImg(await loadImage(file)); setZoom(1); setPos({ x: 0, y: 0 }); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }

  function onDown(e: RPointerEvent<HTMLDivElement>) {
    if (!img) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, px: view.x, py: view.y };
  }
  function onMove(e: RPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (d) setPos(clamp({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y }));
  }

  function render(): string {
    const c = document.createElement("canvas");
    c.width = OUT; c.height = OUT;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, OUT, OUT); // PNG โปร่งใส → พื้นขาว
    ctx.imageSmoothingQuality = "high";
    // มุมซ้ายบนของกรอบ ในพิกัดรูปต้นฉบับ
    const sx = (dispW / 2 - VIEW / 2 - view.x) / scale, sy = (dispH / 2 - VIEW / 2 - view.y) / scale, side = VIEW / scale;
    ctx.drawImage(img!.el, sx, sy, side, side, 0, 0, OUT, OUT);
    return c.toDataURL("image/jpeg", 0.85);
  }

  async function save(dataUrl: string) {
    setBusy(true); setErr(null);
    const e = await setMyAvatar(dataUrl);
    setBusy(false);
    if (e) { setErr(e); return; }
    toast("success", dataUrl ? "เปลี่ยนรูปโปรไฟล์แล้ว" : "ลบรูปโปรไฟล์แล้ว");
    onClose();
  }

  return (
    <Modal title="รูปโปรไฟล์" onClose={onClose}
      foot={<>
        <Button variant="secondary" onClick={onClose}>ยกเลิก</Button>
        <Button variant="primary" disabled={!img || busy} onClick={() => void save(render())}>{busy ? "กำลังบันทึก…" : "บันทึกรูป"}</Button>
      </>}>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      {img ? (
        <div className="ls-crop">
          <div className="ls-crop__frame" style={{ width: VIEW, height: VIEW }} onPointerDown={onDown} onPointerMove={onMove}
            onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
            <img src={img.el.src} alt="" draggable={false}
              style={{ width: dispW, height: dispH, transform: `translate(calc(-50% + ${view.x}px), calc(-50% + ${view.y}px))` }} />
          </div>
          <label className="ls-crop__zoom">
            <span className="ox-xs ox-muted">ซูม</span>
            <input type="range" min={1} max={3} step={0.01} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label="ซูมรูป" />
          </label>
          <p className="ox-xs ox-muted">ลากรูปเพื่อจัดตำแหน่งให้อยู่ในวงกลม</p>
          <Button variant="ghost" onClick={() => fileRef.current?.click()}>เลือกรูปอื่น</Button>
        </div>
      ) : (
        <div className="ls-crop">
          <span className="ls-crop__current"><Avatar member={me} large /></span>
          <p className="ox-muted" style={{ textAlign: "center" }}>{current ? "รูปที่ใช้อยู่ตอนนี้ · ทุกคนในทีมเห็นรูปนี้" : "ยังไม่มีรูป · ตอนนี้แสดงเป็นตัวอักษรแรกของชื่อ"}</p>
          <div className="ox-row" style={{ justifyContent: "center", gap: 8, flexWrap: "wrap" }}>
            <Button variant="primary" onClick={() => fileRef.current?.click()}>{current ? "เปลี่ยนรูป" : "เลือกรูป"}</Button>
            {current && <Button variant="secondary" disabled={busy} onClick={() => void save("")}>ลบรูป</Button>}
          </div>
        </div>
      )}
      {err && <div className="ox-error" role="alert">{err}</div>}
    </Modal>
  );
}
