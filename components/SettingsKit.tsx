"use client";
// ชิ้นส่วนร่วมของหน้า ตั้งค่าระบบ (แท็บ 5 หมวด): กรอบเนื้อหาแต่ละแท็บ + แถบบันทึก (สถานะ ยังไม่ได้บันทึก / บันทึกแล้ว / ผิดพลาด)
import type { ReactNode } from "react";
import { fmtTs } from "@/lib/time";

/** กรอบเนื้อหาของแท็บ: ไอคอนแดง + หัวข้อ + คำอธิบาย · foot = แถบบันทึก */
export function SettingsPanel({ icon, title, desc, children, foot, id }: { icon: ReactNode; title: string; desc: string; children: ReactNode; foot?: ReactNode; id?: string }) {
  return (
    <section className="ls-set-panel" id={id} role="tabpanel" aria-label={title}>
      <header className="ls-set-panel__head">
        <span className="ls-set-panel__icon" aria-hidden>{icon}</span>
        <div><h2>{title}</h2><p>{desc}</p></div>
      </header>
      <div className="ls-set-panel__body">{children}</div>
      {foot}
    </section>
  );
}

/** การ์ดย่อยในแท็บ (หัวข้อเล็ก + เนื้อหา) */
export function SettingsBox({ title, icon, children, className = "" }: { title?: ReactNode; icon?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`ls-set-box ${className}`}>
      {title && <h3 className="ls-set-box__h">{icon}{title}</h3>}
      {children}
    </div>
  );
}

/** แถบบันทึก: ปุ่มแดง "บันทึกการตั้งค่า" + สถานะ · แสดงข้อผิดพลาดค้างไว้จนกว่าจะแก้/บันทึกใหม่ */
export function SaveBar({ dirty, busy, disabled, error, savedAt, onSave, onReset, label = "บันทึกการตั้งค่า" }: {
  dirty: boolean; busy: boolean; disabled?: boolean; error?: string | null; savedAt?: string | null;
  onSave(): void; onReset?(): void; label?: string;
}) {
  return (
    <div className="ls-savebar">
      <div className="ls-savebar__status" role="status" aria-live="polite">
        {busy ? <span className="ls-savebar__chip is-busy">กำลังบันทึก…</span>
          : error ? <span className="ls-savebar__chip is-error">บันทึกไม่สำเร็จ · {error}</span>
          : dirty ? <span className="ls-savebar__chip is-dirty">ยังไม่ได้บันทึก</span>
          : savedAt ? <span className="ls-savebar__chip is-ok">บันทึกแล้ว · {fmtTs(savedAt)}</span>
          : <span className="ls-savebar__chip">ไม่มีการเปลี่ยนแปลง</span>}
      </div>
      <div className="ls-savebar__actions">
        {dirty && onReset && <button type="button" className="ox-btn ox-btn--ghost" disabled={busy} onClick={onReset}>ยกเลิกการแก้</button>}
        <button type="button" className="ox-btn ox-btn--primary ls-savebar__btn" disabled={busy || disabled || !dirty} onClick={onSave}>
          <SaveIcon />{busy ? "กำลังบันทึก…" : label}
        </button>
      </div>
    </div>
  );
}

/* ไอคอนเฉพาะหน้านี้ (Boxicons outline) */
export const SaveIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M5 21h14a2 2 0 0 0 2-2V8a1 1 0 0 0-.29-.71l-4-4A1 1 0 0 0 16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2zm10-2H9v-5h6zM13 7h-2V5h2zM5 5h2v4h8V5h.59L19 8.41V19h-2v-5a2 2 0 0 0-2-2H9a2 2 0 0 0-2 2v5H5z" /></svg>
);
export const WalletIcon = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M16 12h2v4h-2z" /><path d="M20 7V5c0-1.103-.897-2-2-2H5C3.346 3 2 4.346 2 6v12c0 2.201 1.794 3 3 3h15c1.103 0 2-.897 2-2V9c0-1.103-.897-2-2-2zM5 5h13v2H5a1.001 1.001 0 0 1 0-2zm15 14H5.012C4.55 18.988 4 18.805 4 18V8.815c.314.113.647.185 1 .185h15v10z" /></svg>
);
export const GiftIcon = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M20 7h-1.209A4.92 4.92 0 0 0 19 5.5C19 3.57 17.43 2 15.5 2c-1.622 0-2.705 1.482-3.404 3.085C11.407 3.57 10.269 2 8.5 2 6.57 2 5 3.57 5 5.5c0 .596.079 1.089.209 1.5H4c-1.103 0-2 .897-2 2v2c0 1.103.897 2 2 2v7c0 1.103.897 2 2 2h12c1.103 0 2-.897 2-2v-7c1.103 0 2-.897 2-2V9c0-1.103-.897-2-2-2zm-4.5-3c.827 0 1.5.673 1.5 1.5C17 7 16.374 7 16 7h-2.478c.511-1.576 1.253-3 1.978-3zM7 5.5C7 4.673 7.673 4 8.5 4c.888 0 1.714 1.525 2.198 3H8c-.374 0-1 0-1-1.5zM4 9h7v2H4V9zm2 11v-7h5v7H6zm12 0h-5v-7h5v7zm-5-9V9.085L13.017 9H20l.001 2H13z" /></svg>
);
