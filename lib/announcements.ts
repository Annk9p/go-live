// ประกาศ + การรับทราบรายบุคคล (ตาราง/ฟังก์ชันจริงอยู่ที่ supabase/012-announcements.sql)
// ไฟล์นี้มีชนิดข้อมูล + กติกาฝั่งหน้า และ "แบบจำลองในเครื่อง" สำหรับโหมดทดสอบ (local-dev) ที่ทำงานเหมือน SQL ทุกข้อ
// กติกา: เปิดอ่าน ≠ รับทราบ · รับทราบเก็บรายบุคคล · กดซ้ำไม่เปลี่ยนเวลาเดิม · แอดมินเท่านั้นที่สร้างประกาศ

export type AnnouncementPriority = "URGENT" | "IMPORTANT" | "NORMAL";
export type Announcement = {
  id: number; title: string; body: string; priority: AnnouncementPriority; requires_ack: boolean;
  publish_at: string; author: string; read_at: string | null; acked_at: string | null;
  /** เฉพาะแอดมิน: จำนวนคนที่รับทราบแล้ว */
  ack_count?: number | null;
};
export type AnnouncementInput = { title: string; body: string; priority: AnnouncementPriority; requires_ack: boolean };

export const PRIORITIES: AnnouncementPriority[] = ["URGENT", "IMPORTANT", "NORMAL"];

/** ต้องกดรับทราบและยังไม่ได้กด */
export const needsAck = (a: Announcement) => a.requires_ack && !a.acked_at;

/** ประกาศที่ยังไม่รับทราบ: ด่วนก่อน แล้วใหม่สุดก่อน */
export function pendingAcks(items: Announcement[]): Announcement[] {
  const rank: Record<AnnouncementPriority, number> = { URGENT: 0, IMPORTANT: 1, NORMAL: 2 };
  return items.filter(needsAck).sort((a, b) => rank[a.priority] - rank[b.priority] || b.publish_at.localeCompare(a.publish_at) || b.id - a.id);
}

/** ตัดเนื้อหาเป็นบรรทัดสรุปสั้น ๆ สำหรับการ์ด */
export function summaryText(body: string, max = 120): string {
  const flat = body.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/* ---------- แบบจำลองในเครื่อง (local-dev เท่านั้น) ---------- */
export type DevAnnouncementRow = { id: number; title: string; body: string; priority: AnnouncementPriority; requires_ack: boolean; publish_at: string; archived: boolean; created_by: string };
export type DevAnnouncementStore = { rows: DevAnnouncementRow[]; reads: Record<string, string>; acks: Record<string, string> };
type DevUser = { username: string; display_name: string; role: "ADMIN" | "EMPLOYEE" };

export const emptyDevStore = (): DevAnnouncementStore => ({ rows: [], reads: {}, acks: {} });
const key = (id: number, username: string) => `${id}:${username}`;
const visible = (r: DevAnnouncementRow, now: string) => !r.archived && r.publish_at <= now;

export function devList(store: DevAnnouncementStore, me: DevUser, names: Record<string, string>, now: string) {
  const items: Announcement[] = store.rows.filter((r) => visible(r, now)).sort((a, b) => b.publish_at.localeCompare(a.publish_at) || b.id - a.id).map((r) => ({
    id: r.id, title: r.title, body: r.body, priority: r.priority, requires_ack: r.requires_ack, publish_at: r.publish_at,
    author: names[r.created_by] ?? r.created_by,
    read_at: store.reads[key(r.id, me.username)] ?? null,
    acked_at: store.acks[key(r.id, me.username)] ?? null,
    ack_count: me.role === "ADMIN" ? Object.keys(store.acks).filter((k) => k.startsWith(`${r.id}:`)).length : null,
  }));
  return { items, unacked: items.filter(needsAck).length };
}

export function devRead(store: DevAnnouncementStore, me: DevUser, id: number, now: string): DevAnnouncementStore {
  const row = store.rows.find((r) => r.id === id);
  if (!row || !visible(row, now)) return store;
  return { ...store, reads: { [key(id, me.username)]: now, ...store.reads } };
}

export function devAck(store: DevAnnouncementStore, me: DevUser, id: number, now: string): { store: DevAnnouncementStore; acked_at: string } | null {
  const row = store.rows.find((r) => r.id === id);
  if (!row || !visible(row, now)) return null;
  const k = key(id, me.username);
  const next = { ...store, reads: { [k]: now, ...store.reads }, acks: { [k]: now, ...store.acks } };
  return { store: next, acked_at: next.acks[k] };
}

export function devSave(store: DevAnnouncementStore, me: DevUser, input: AnnouncementInput, now: string): { store: DevAnnouncementStore; id: number } | "FORBIDDEN" | "NO_NOTE" {
  if (me.role !== "ADMIN") return "FORBIDDEN";
  const title = input.title.trim();
  if (!title) return "NO_NOTE";
  const id = Math.max(0, ...store.rows.map((r) => r.id)) + 1;
  const row: DevAnnouncementRow = { id, title, body: input.body, priority: input.priority, requires_ack: input.requires_ack, publish_at: now, archived: false, created_by: me.username };
  return { store: { ...store, rows: [row, ...store.rows] }, id };
}

export function devArchive(store: DevAnnouncementStore, me: DevUser, id: number): DevAnnouncementStore | "FORBIDDEN" {
  if (me.role !== "ADMIN") return "FORBIDDEN";
  return { ...store, rows: store.rows.map((r) => (r.id === id ? { ...r, archived: true } : r)) };
}

/** แยกข้อความประกาศเป็นช่วงข้อความ/ลิงก์ (http, https, www.) เพื่อให้กดลิงก์ได้ · ตัดเครื่องหมายวรรคตอนท้ายลิงก์ออก */
export function linkParts(text: string): { text: string; href?: string }[] {
  const out: { text: string; href?: string }[] = [];
  const re = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi;
  let last = 0;
  for (const m of text.matchAll(re)) {
    let url = m[0];
    const trail = url.match(/[).,;:!?\]}'"”’…]+$/);
    if (trail && !(trail[0].startsWith(")") && url.includes("("))) url = url.slice(0, url.length - trail[0].length);
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at) });
    out.push({ text: url, href: url.toLowerCase().startsWith("www.") ? `https://${url}` : url });
    last = at + url.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** สรุปประกาศ (ตัดความยาว) แบบกดลิงก์ได้ · ลิงก์ที่ถูกตัดกลางคันยังพาไป URL เต็มจากเนื้อหาจริง */
export function summaryParts(body: string, max = 120): { text: string; href?: string }[] {
  const full = linkParts(body.replace(/\s+/g, " ").trim()).filter((x) => x.href);
  return linkParts(summaryText(body, max)).map((x) => (x.href ? { ...x, href: full.find((f) => f.text.startsWith(x.text))?.href ?? x.href } : x));
}
