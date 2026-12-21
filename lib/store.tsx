"use client";
// Store กลางฝั่งหน้าเว็บ (Phase 1) — ทุกหน้าอ่านจากที่เดียว ร้านที่เพิ่มใหม่จึงขึ้นใน Sidebar ทันที
// การแก้ไขทุกชนิดผ่าน action ที่ตรวจสิทธิ์ Admin · MC (บทบาท EMPLOYEE) เป็น Read-only
// Phase 2+: แทน action เหล่านี้ด้วย API (NestJS) ที่ตรวจสิทธิ์ฝั่งเซิร์ฟเวอร์ซ้ำ
import { canDo, isMasterUser, type AdminModule } from "./permissions";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Db, ImportBatch, ImportError, ImportScope, Member, PlatformCode, Schedule, Settings, Shop, SyncSource } from "./types";
import { ALL_PLATFORMS, enabledPlatforms } from "./mc-platforms";
import { buildMockDb, DB_VERSION } from "./mock-data";
import { storage } from "./storage";
import { detectConflicts, type ConflictResult } from "./conflicts";
import { diffScope, inScope, replaceScope, type RowError } from "./import";
import type { PublishedData } from "./published";
import { absInterval, dayIndex, nowBangkokMinutes, todayBangkok } from "./time";
import { applyReports, markBeforeStart, reportWindowStart, startAbs, type LiveReport } from "./live-report";
import { applySlotActions, type SlotAction } from "./slot-actions";
import { backend, backendMode, errorText, type AuthUser, type Result } from "./backend";
import { effectiveNavMode, NAV_MODE_KEY, type NavMode } from "./mobile-nav";

const AVATAR_KEY = "live-schedule:avatars";
type AvatarCache = { since: string; map: Record<string, string> };

const KEY = "live-schedule:db";
const uid = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export class PermissionError extends Error {}

interface ImportInput {
  scope: ImportScope;
  rows: Schedule[];
  hash: string;
  trigger: ImportBatch["trigger"];
  sourceName: string;
  rowCount: number;
}

export interface Store {
  db: Db;
  me: Member;
  /** ใช้หน้าจอแบบแอดมินอยู่ไหม — MC ที่ได้สิทธิ์แอดมินสลับโหมดได้ (โหมด MC = เห็นเหมือน MC ทั่วไป) · สิทธิ์จริงฝั่งเซิร์ฟเวอร์ไม่เปลี่ยน */
  isAdmin: boolean;
  /** บัญชีนี้มีสิทธิ์แอดมิน (ไม่ขึ้นกับโหมด) */
  canAdmin: boolean;
  /** supabase/034: สิทธิ์รายหมวดในโหมดแอดมิน (โหมด MC = false เสมอ) · ใช้ซ่อน/ปิดปุ่ม — ฐานข้อมูลตรวจซ้ำทุกครั้ง */
  can(module: AdminModule, need?: "view" | "manage"): boolean;
  /** แอดมินหลัก (ตั้งสิทธิ์แอดมินรอง · แก้บัญชีแอดมินคนอื่น) */
  isMaster: boolean;
  /** โหมดการใช้งาน · MC ที่มีสิทธิ์แอดมินสลับได้ · คนอื่นคงที่ */
  appMode: NavMode;
  canSwitchMode: boolean;
  setAppMode(mode: NavMode): void;
  /** แพลตฟอร์มที่ MC คนนี้ไลฟ์ (supabase/023) · โหมดแอดมิน = ทั้ง 2 เสมอ · ใช้กรองการแสดงผลเท่านั้น */
  myPlatforms: PlatformCode[];
  /** MC เปิด/ปิดแพลตฟอร์มของตัวเอง (หน้าโปรไฟล์) */
  setMyPlatforms(p: PlatformCode[]): Promise<Result>;
  shopsById: Map<string, Shop>;
  membersById: Map<string, Member>;
  hosts: Member[];
  conflicts: ConflictResult;
  schedulesById: Map<string, Schedule>;
  hasDemo: boolean;
  /** บันทึกผลรอบไลฟ์จาก Supabase (รวมเข้า db.schedules แล้วในฟิลด์ report) */
  reportsState: "loading" | "ready" | "error" | "off";
  refreshReports(): Promise<void>;
  /** ดึงตารางไลฟ์ล่าสุด + บันทึกผล จากเซิร์ฟเวอร์ (ปุ่มรีเฟรช / ดึงลงเพื่อรีเฟรช) · คืน false ถ้าโหลดไม่สำเร็จ */
  refreshAll(): Promise<boolean>;
  /** ร้านที่แอดมินซ่อนจากพนักงาน — พนักงาน: ไม่แสดงในหน้าตารางรวม/หน้าร้าน/เมนู · แอดมิน: แสดงพร้อมป้าย */
  hiddenShops: Set<string>;
  setShopHidden(shopId: string, hidden: boolean): Promise<boolean>;
  /** รูปโปรไฟล์ (data URL) ของสมาชิก · undefined = ใช้ตัวอักษรย่อ */
  avatarOf(memberId: string): string | undefined;
  /** ตั้ง/ลบรูปโปรไฟล์ของตัวเอง (ว่าง = ลบ) */
  setMyAvatar(dataUrl: string): Promise<string | null>;
  /** สีประจำ MC ที่แอดมินกำหนดเอง (supabase/030) · ใช้แทนสีอัตโนมัติใน db.members แล้ว · state = "off" ถ้ายังไม่ได้รัน 030 */
  customColors: Record<string, string>;
  customColorsState: "loading" | "ready" | "off";
  setMcColor(hostId: string, color: string | null): Promise<string | null>;
  /** เวลาที่ MC เริ่มใช้แอป (ISO) · null = ยังไม่เคยเข้าใช้ · undefined = ยังโหลดไม่เสร็จ */
  mcStartOf(hostId: string): string | null | undefined;
  putReport(r: LiveReport): void;
  dropReport(scheduleId: string): void;
  /** ยืนยัน / ยกเลิก / คนแทน (supabase/017) · not_ready = ยังไม่ได้ติดตั้ง SQL */
  slotActionsState: "loading" | "ready" | "error" | "off" | "not_ready";
  putSlotAction(a: SlotAction): void;
  /** Slot ว่างที่ฉันกด "ไม่สนใจ" · null = ยังไม่ได้รัน supabase/018 */
  dismissedSlots: ReadonlySet<string> | null;
  dismissSlot(id: string): void;
  /** บัญชีที่ล็อกอินอยู่ */
  user: AuthUser;
  /** ดูยอดขายของ MC คนนี้ได้ไหม (ของตัวเอง / แอดมินเห็นทั้งหมด) — ฝั่งเซิร์ฟเวอร์กรองซ้ำอยู่แล้ว */
  canSeeSales(hostId: string): boolean;
  /* actions */
  saveShop(shop: Pick<Shop, "platform" | "name"> & Partial<Shop>): Shop;
  deleteShop(id: string): void;
  saveMember(m: Omit<Member, "id"> & { id?: string }): Member;
  /** ลบพนักงานที่เพิ่มเองในแอป (ไม่ได้มาจากชีต) และไม่มีตารางไลฟ์ · การมีบัญชีเข้าสู่ระบบตรวจที่หน้าจอ (บัญชีอยู่ที่เซิร์ฟเวอร์) */
  deleteMember(id: string): void;
  applyImport(input: ImportInput, actor?: string): ImportBatch;
  rejectImport(input: Omit<ImportInput, "rows"> & { errors: RowError[] }, actor?: string): ImportBatch;
  skipImport(input: Omit<ImportInput, "rows">, actor?: string): ImportBatch;
  rollback(batchId: string): void;
  saveSource(s: Omit<SyncSource, "id" | "lastHash" | "lastSyncedAt" | "lastStatus"> & Partial<SyncSource>): SyncSource;
  deleteSource(id: string): void;
  markSource(id: string, patch: Partial<SyncSource>): void;
  saveSettings(patch: Partial<Settings>): void;
  clearDemo(): void;
  resetDemo(): void;
}

const Ctx = createContext<Store | null>(null);

/** ผู้ใช้ที่ล็อกอิน → Member ในแอป (MC ตามชีต หรือแอดมินที่ไม่ใช่ MC) · สิทธิ์มาจากบัญชีเสมอ */
function bindUser(d: Db, user: AuthUser): Db {
  const id = user.host_id ?? "mem_admin";
  const exists = d.members.some((m) => m.id === id);
  const members = exists
    ? d.members.map((m) => (m.id === id ? { ...m, role: user.role } : m))
    : [...d.members, { id, name: user.display_name, nickname: user.display_name, email: "", role: user.role, isHost: !!user.host_id, color: "#e1122d", active: true, isDemo: false }];
  return { ...d, members, currentUserId: id };
}

export function StoreProvider({ children, user }: { children: ReactNode; user: AuthUser }) {
  const [db, setDbState] = useState<Db | null>(null);
  const ref = useRef<Db | null>(null);
  const [hiddenShops, setHiddenShops] = useState<Set<string>>(() => new Set());
  const [customColors, setCustomColors] = useState<Record<string, string>>({});
  const [customColorsState, setCustomColorsState] = useState<"loading" | "ready" | "off">("loading");
  const refreshColors = useCallback(async () => {
    const r = await backend.mcColors();
    if (r.ok) { setCustomColors(r.colors); setCustomColorsState(r.installed ? "ready" : "off"); }
    else setCustomColorsState((s) => (s === "loading" ? "off" : s));
  }, []);
  useEffect(() => { void refreshColors(); }, [refreshColors, user.username]);
  // รูปโปรไฟล์: เก็บในเครื่องไว้ แล้วโหลดเฉพาะรูปที่เปลี่ยนใหม่จากเซิร์ฟเวอร์
  const [avatars, setAvatars] = useState<Map<string, string>>(() => new Map(Object.entries(storage.get<AvatarCache>(AVATAR_KEY)?.map ?? {})));
  const refreshAvatars = useCallback(async () => {
    const cache = storage.get<AvatarCache>(AVATAR_KEY);
    const r = await backend.listAvatars(cache?.since ?? null);
    if (!r.ok) return;
    const map = { ...(cache?.map ?? {}) };
    for (const a of r.avatars) { if (a.data) map[a.key] = a.data; else delete map[a.key]; }
    storage.set(AVATAR_KEY, { since: r.now, map });
    setAvatars(new Map(Object.entries(map)));
  }, []);
  useEffect(() => { void refreshAvatars(); }, [refreshAvatars]);
  // เวลาเริ่มใช้แอปของ MC แต่ละคน — รอบที่จบก่อนหน้านั้นไม่ต้องบันทึกผล (ไม่นับย้อนหลัง)
  const [mcStarts, setMcStarts] = useState<Map<string, string> | null>(null);
  const refreshStarts = useCallback(async () => {
    const r = await backend.mcStarts();
    if (r.ok) setMcStarts(new Map(r.starts.map((x) => [x.host_id, x.started_at])));
  }, []);
  useEffect(() => { void refreshStarts(); }, [refreshStarts]);
  const mcStartOf = useCallback((hostId: string) => (mcStarts ? mcStarts.get(hostId) ?? null : undefined), [mcStarts]);
  const myAvatarKey = user.host_id ?? `user:${user.username}`;

  useEffect(() => {
    let alive = true;
    (async () => {
      const saved = storage.get<Db>(KEY);
      const base = saved && saved.version === DB_VERSION ? saved : buildMockDb();
      // ข้อมูลกลางจาก Google Sheets (สร้างโดย GitHub Actions) — ถ้ามี ใช้แทนข้อมูลตัวอย่างทั้งหมด
      const { data: pub, hiddenShops: hs } = await backend.getSchedule();
      const init = bindUser(pub ? applyPublished(base, pub) : base, user);
      setHiddenShops(new Set(hs));
      if (!alive) return;
      ref.current = init;
      setDbState(init);
      if (pub) storage.set(KEY, init);
    })();
    return () => { alive = false; };
  }, [user]);

  // ---------- บันทึกผลรอบไลฟ์ (ยอดขายมาเฉพาะที่ผู้ใช้มีสิทธิ์เห็น) ----------
  const [reports, setReports] = useState<Map<string, LiveReport>>(() => new Map());
  const [reportsState, setReportsState] = useState<Store["reportsState"]>(backendMode === "off" ? "off" : "loading");
  const refreshReports = useCallback(async () => {
    const d = ref.current;
    if (!d || backendMode === "off") return;
    const from = reportWindowStart(d.schedules, todayBangkok());
    const [list, acts] = await Promise.all([backend.listReports(from), backend.listSlotActions(from)]);
    if (list) { setReports(new Map(list.map((r) => [r.scheduleId, r]))); setReportsState("ready"); }
    else setReportsState("error");
    if (acts.ok) { setSlotActions(new Map(acts.actions.map((a) => [a.scheduleId, a]))); setDismissedSlots(acts.dismissed ? new Set(acts.dismissed) : null); setSlotActionsState("ready"); }
    else setSlotActionsState(acts.error === "NOT_READY" ? "not_ready" : acts.error === "OFF" ? "off" : "error");
  }, []);
  const [slotActions, setSlotActions] = useState<Map<string, SlotAction>>(() => new Map());
  const [slotActionsState, setSlotActionsState] = useState<Store["slotActionsState"]>(backendMode === "off" ? "off" : "loading");
  const putSlotAction = useCallback((a: SlotAction) => setSlotActions((m) => new Map(m).set(a.scheduleId, a)), []);
  const [dismissedSlots, setDismissedSlots] = useState<ReadonlySet<string> | null>(null);
  const dismissSlot = useCallback((id: string) => setDismissedSlots((d) => new Set([...(d ?? []), id])), []);
  const putReport = useCallback((r: LiveReport) => setReports((m) => new Map(m).set(r.scheduleId, r)), []);
  const dropReport = useCallback((id: string) => setReports((m) => { const n = new Map(m); n.delete(id); return n; }), []);
  const loaded = db !== null;
  useEffect(() => {
    if (!loaded || backendMode === "off") return;
    void refreshReports();
    const t = setInterval(() => { if (document.visibilityState === "visible") void refreshReports(); }, 120_000);
    const onFocus = () => void refreshReports();
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(t); window.removeEventListener("focus", onFocus); };
  }, [loaded, refreshReports]);

  const commit = useCallback((next: Db) => {
    ref.current = next;
    setDbState(next);
    storage.set(KEY, next);
  }, []);

  const refreshAll = useCallback(async () => {
    const { data: pub, hiddenShops: hs } = await backend.getSchedule();
    const d = ref.current;
    setHiddenShops(new Set(hs));
    if (pub && d) commit(bindUser(applyPublished(d, pub), user));
    await Promise.all([refreshReports(), refreshAvatars(), refreshStarts(), refreshColors()]);
    return !!pub;
  }, [commit, refreshReports, refreshAvatars, refreshStarts, refreshColors, user]);

  const setMcColor = useCallback(async (hostId: string, color: string | null) => {
    const r = await backend.setMcColor(hostId, color);
    if (!r.ok) return errorText(r);
    setCustomColors(r.colors);
    return null;
  }, []);

  const setMyAvatar = useCallback(async (dataUrl: string) => {
    const r = await backend.setAvatar(dataUrl);
    if (!r.ok) return errorText(r);
    setAvatars((cur) => { const n = new Map(cur); if (dataUrl) n.set(myAvatarKey, dataUrl); else n.delete(myAvatarKey); return n; });
    const cache = storage.get<AvatarCache>(AVATAR_KEY);
    if (cache) { const map = { ...cache.map }; if (dataUrl) map[myAvatarKey] = dataUrl; else delete map[myAvatarKey]; storage.set(AVATAR_KEY, { ...cache, map }); }
    return null;
  }, [myAvatarKey]);
  // แอดมินที่ไม่ได้เป็น MC ใช้รหัสสมาชิก mem_admin ในแอป → รูปผูกกับชื่อผู้ใช้แทน
  const avatarOf = useCallback((memberId: string) => avatars.get(memberId === "mem_admin" ? myAvatarKey : memberId), [avatars, myAvatarKey]);

  const setShopHidden = useCallback(async (shopId: string, hidden: boolean) => {
    const r = await backend.setShopHidden(shopId, hidden);
    if (!r.ok) return false;
    setHiddenShops((cur) => { const n = new Set(cur); if (hidden) n.add(shopId); else n.delete(shopId); return n; });
    return true;
  }, []);

  const cur = () => ref.current!;
  const actorName = (d: Db) => d.members.find((m) => m.id === d.currentUserId)?.name ?? "unknown";
  const requireAdmin = (d: Db, actor?: string) => {
    if (actor === "system") return "system";
    const me = d.members.find((m) => m.id === d.currentUserId);
    if (me?.role !== "ADMIN") throw new PermissionError("สิทธิ์ไม่เพียงพอ: เฉพาะผู้ดูแลระบบเท่านั้น");
    return me.name;
  };
  const audit = (d: Db, actor: string, action: string, detail: string) =>
    [{ id: uid("aud"), at: new Date().toISOString(), actor, action, detail }, ...d.audit].slice(0, 500);

  const actions = useMemo(() => ({
    saveShop(input: Pick<Shop, "platform" | "name"> & Partial<Shop>) {
      const d = cur();
      const actor = requireAdmin(d);
      const name = input.name.trim();
      if (!name) throw new Error("กรุณาระบุชื่อร้าน");
      const dup = d.shops.find((s) => s.platform === input.platform && s.name.toLowerCase() === name.toLowerCase() && s.id !== input.id);
      if (dup) throw new Error(`มีร้าน "${name}" ใน Platform นี้แล้ว`);
      const existing = input.id ? d.shops.find((s) => s.id === input.id) : undefined;
      if (existing && existing.platform !== input.platform && d.schedules.some((s) => s.shopId === existing.id))
        throw new Error("ย้าย Platform ไม่ได้ เพราะร้านนี้มีตารางไลฟ์อยู่แล้ว");
      const shop: Shop = existing
        ? { ...existing, ...input, name }
        : { id: uid("shop"), platform: input.platform, name, active: input.active ?? true, sortOrder: Math.max(-1, ...d.shops.filter((s) => s.platform === input.platform).map((s) => s.sortOrder)) + 1, createdAt: new Date().toISOString() };
      const shops = existing ? d.shops.map((s) => (s.id === shop.id ? shop : s)) : [...d.shops, shop];
      const schedules = existing && existing.name !== name ? d.schedules.map((s) => (s.shopId === shop.id ? { ...s, shopName: name } : s)) : d.schedules;
      commit({ ...d, shops, schedules, audit: audit(d, actor, existing ? "shop.update" : "shop.create", `${shop.platform} · ${name}`) });
      return shop;
    },
    deleteShop(id: string) {
      const d = cur();
      const actor = requireAdmin(d);
      if (d.schedules.some((s) => s.shopId === id)) throw new Error("ลบไม่ได้ เพราะร้านนี้มีตารางไลฟ์ — ใช้ปิดใช้งานแทน");
      const shop = d.shops.find((s) => s.id === id);
      commit({ ...d, shops: d.shops.filter((s) => s.id !== id), audit: audit(d, actor, "shop.delete", shop?.name ?? id) });
    },
    saveMember(input: Omit<Member, "id"> & { id?: string }) {
      const d = cur();
      const actor = requireAdmin(d);
      if (!input.name.trim()) throw new Error("กรุณาระบุชื่อพนักงาน");
      const existing = input.id ? d.members.find((m) => m.id === input.id) : undefined;
      if (existing?.id === d.currentUserId && input.role !== "ADMIN") throw new Error("ไม่สามารถลดสิทธิ์ของบัญชีที่กำลังใช้งานอยู่");
      const m: Member = { ...(existing ?? {}), ...input, id: existing?.id ?? uid("mem"), name: input.name.trim() } as Member;
      const members = existing ? d.members.map((x) => (x.id === m.id ? m : x)) : [...d.members, m];
      const schedules = existing && existing.name !== m.name ? d.schedules.map((s) => (s.hostId === m.id ? { ...s, hostName: m.name } : s)) : d.schedules;
      commit({ ...d, members, schedules, audit: audit(d, actor, existing ? "member.update" : "member.create", m.name) });
      return m;
    },
    deleteMember(id: string) {
      const d = cur();
      const actor = requireAdmin(d);
      const m = d.members.find((x) => x.id === id);
      if (!m) throw new Error("ไม่พบพนักงานคนนี้ อาจถูกลบไปแล้ว");
      if (id === "mem_admin" || id === d.currentUserId) throw new Error("ลบแถวผู้ดูแลระบบ/ของตัวเองไม่ได้");
      if (!id.startsWith("mem_")) throw new Error("พนักงานคนนี้มาจากชีต — ลบในชีตแล้วซิงก์ใหม่แทน");
      if (d.schedules.some((s) => s.hostId === id)) throw new Error("ลบไม่ได้ เพราะพนักงานคนนี้มีตารางไลฟ์ — ใช้ปิดใช้งานแทน");
      commit({ ...d, members: d.members.filter((x) => x.id !== id), audit: audit(d, actor, "member.delete", m.name) });
    },
    applyImport(input: ImportInput, actorIn?: string) {
      const d = cur();
      const actor = requireAdmin(d, actorIn);
      const batchId = uid("imp");
      const rows = input.rows.map((r) => ({ ...r, importRef: batchId })); // ทุกแถวอ้างอิง batch ที่นำเข้า
      const diff = diffScope(d.schedules, rows, input.scope);
      const { next, backup } = replaceScope(d.schedules, rows, input.scope);
      const batch: ImportBatch = {
        id: batchId, createdAt: new Date().toISOString(), trigger: input.trigger, sourceName: input.sourceName,
        scope: input.scope, status: "APPLIED", rowCount: input.rowCount, added: diff.added.length, removed: diff.removed.length,
        unchanged: diff.unchanged.length + diff.changed.length, errorCount: 0, hash: input.hash, actor, backup,
      };
      commit({ ...d, schedules: next, imports: [batch, ...d.imports].slice(0, 100), audit: audit(d, actor, "import.apply", `${batch.id} · ${scopeText(input.scope, d)} · +${batch.added} −${batch.removed}`) });
      return batch;
    },
    rejectImport(input: Omit<ImportInput, "rows"> & { errors: RowError[] }, actorIn?: string) {
      const d = cur();
      const actor = requireAdmin(d, actorIn);
      const batch: ImportBatch = {
        id: uid("imp"), createdAt: new Date().toISOString(), trigger: input.trigger, sourceName: input.sourceName, scope: input.scope,
        status: "REJECTED", rowCount: input.rowCount, added: 0, removed: 0, unchanged: 0, errorCount: input.errors.length, hash: input.hash, actor,
      };
      const errs: ImportError[] = input.errors.map((e) => ({ id: uid("err"), batchId: batch.id, createdAt: batch.createdAt, ...e }));
      commit({ ...d, imports: [batch, ...d.imports].slice(0, 100), importErrors: [...errs, ...d.importErrors].slice(0, 2000), audit: audit(d, actor, "import.reject", `${batch.id} · ${errs.length} errors · ข้อมูลเดิมไม่ถูกแก้ไข`) });
      return batch;
    },
    skipImport(input: Omit<ImportInput, "rows">, actorIn?: string) {
      const d = cur();
      const actor = requireAdmin(d, actorIn);
      const batch: ImportBatch = {
        id: uid("imp"), createdAt: new Date().toISOString(), trigger: input.trigger, sourceName: input.sourceName, scope: input.scope,
        status: "SKIPPED_NO_CHANGE", rowCount: input.rowCount, added: 0, removed: 0, unchanged: 0, errorCount: 0, hash: input.hash, actor,
      };
      commit({ ...d, imports: [batch, ...d.imports].slice(0, 100) });
      return batch;
    },
    rollback(batchId: string) {
      const d = cur();
      const actor = requireAdmin(d);
      const b = d.imports.find((x) => x.id === batchId);
      if (!b || b.status !== "APPLIED" || !b.backup) throw new Error("รายการนี้ Rollback ไม่ได้");
      const later = d.imports.find((x) => x.status === "APPLIED" && x.createdAt > b.createdAt && sameScopeOverlap(x.scope, b.scope));
      if (later) throw new Error(`ต้อง Rollback รายการที่ใหม่กว่า (${later.id}) ใน Scope เดียวกันก่อน`);
      const schedules = [...d.schedules.filter((s) => !inScope(s, b.scope)), ...b.backup];
      const imports = d.imports.map((x) => (x.id === batchId ? { ...x, status: "ROLLED_BACK" as const, rolledBackAt: new Date().toISOString() } : x));
      commit({ ...d, schedules, imports, audit: audit(d, actor, "import.rollback", `${batchId} · ${scopeText(b.scope, d)}`) });
    },
    saveSource(input: Omit<SyncSource, "id" | "lastHash" | "lastSyncedAt" | "lastStatus"> & Partial<SyncSource>) {
      const d = cur();
      const actor = requireAdmin(d);
      if (!/^https:\/\/docs\.google\.com\/spreadsheets\//.test(input.csvUrl)) throw new Error("ลิงก์ต้องเป็น Google Sheets ที่เผยแพร่เป็น CSV (https://docs.google.com/spreadsheets/...)");
      const existing = input.id ? d.sources.find((s) => s.id === input.id) : undefined;
      const s: SyncSource = { lastHash: null, lastSyncedAt: null, lastStatus: null, ...(existing ?? {}), ...input, id: existing?.id ?? uid("src") };
      const sources = existing ? d.sources.map((x) => (x.id === s.id ? s : x)) : [...d.sources, s];
      commit({ ...d, sources, audit: audit(d, actor, existing ? "source.update" : "source.create", s.name) });
      return s;
    },
    deleteSource(id: string) {
      const d = cur();
      const actor = requireAdmin(d);
      commit({ ...d, sources: d.sources.filter((s) => s.id !== id), audit: audit(d, actor, "source.delete", id) });
    },
    markSource(id: string, patch: Partial<SyncSource>) {
      const d = cur();
      commit({ ...d, sources: d.sources.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
    },
    saveSettings(patch: Partial<Settings>) {
      const d = cur();
      const actor = requireAdmin(d);
      commit({ ...d, settings: { ...d.settings, ...patch }, audit: audit(d, actor, "settings.update", JSON.stringify(patch)) });
    },
    clearDemo() {
      const d = cur();
      const actor = requireAdmin(d);
      const me = d.members.find((m) => m.id === d.currentUserId)!;
      // เก็บบัญชีที่กำลังใช้งานไว้ (เป็น Admin) เพื่อไม่ให้ล็อกตัวเองออก
      commit({
        ...d,
        shops: d.shops.filter((s) => !s.isDemo),
        members: d.members.filter((m) => !m.isDemo || m.id === me.id).map((m) => (m.id === me.id ? { ...m, isDemo: false } : m)),
        schedules: d.schedules.filter((s) => !s.isDemo),
        audit: audit(d, actor, "demo.clear", "ล้างข้อมูลตัวอย่างทั้งหมด"),
      });
    },
    resetDemo() {
      const d = cur();
      requireAdmin(d);
      // ไม่ทิ้งร้านจริงที่ Admin เพิ่ม/แก้ไว้ — คงร้านปัจจุบัน แล้วเติมเฉพาะร้านจาก seed ที่ยังไม่มี
      const fresh = buildMockDb();
      const keep = d.shops.filter((s) => !s.isDemo);
      const ids = new Set(keep.map((s) => s.id));
      commit({ ...fresh, shops: [...keep, ...fresh.shops.filter((s) => !ids.has(s.id))] });
    },
  }), [commit]);

  // ตารางที่แสดงผล = ตารางจากชีต + บันทึกผล · ไม่บันทึกส่วนนี้ลงเครื่อง
  const startsAbs = useMemo(() => (mcStarts ? new Map([...mcStarts].map(([h, iso]) => [h, startAbs(iso)])) : null), [mcStarts]);
  const view = useMemo(() => (db ? { ...db, schedules: markBeforeStart(applySlotActions(applyReports(db.schedules, reports), slotActions), startsAbs) } : null), [db, reports, slotActions, startsAbs]);

  // โหมด MC / แอดมิน (ค่าที่เลือกเก็บในเครื่อง = การตั้งค่าหน้าจอ ไม่ใช่ข้อมูลหลัก)
  const [savedMode, setSavedMode] = useState<NavMode | null>(() => {
    const v = storage.get<NavMode>(NAV_MODE_KEY);
    return v === "mc" || v === "admin" ? v : null;
  });
  const setAppMode = useCallback((m: NavMode) => { storage.set(NAV_MODE_KEY, m); setSavedMode(m); }, []);

  // แพลตฟอร์มที่ไลฟ์ (supabase/023): ค่าจากบัญชี · เปลี่ยนเองแล้วใช้ค่าใหม่ทันทีโดยไม่โหลดข้อมูลใหม่ทั้งหมด
  const [ownPlatforms, setOwnPlatforms] = useState<PlatformCode[] | null | undefined>(undefined);
  const setMyPlatforms = useCallback(async (p: PlatformCode[]): Promise<Result> => {
    const r = await backend.setUserPlatforms(null, p);
    if (r.ok) setOwnPlatforms(r.user.platforms ?? null);
    return r;
  }, []);

  // MC ที่ปิดแพลตฟอร์ม (ตั้งที่โปรไฟล์ / แอดมินตั้งให้): ไม่แสดงข้อมูลของแพลตฟอร์มนั้นเลยทุกหน้า — รวมรอบของตัวเอง
  // กรองเฉพาะการแสดงผลฝั่ง MC · แอดมิน (โหมดแอดมิน) เห็นครบเสมอ · ไม่เปลี่ยนข้อมูลบนเซิร์ฟเวอร์ สิทธิ์ หรือค่าคอม
  const hiddenPf = useMemo(() => {
    if (!view) return null;
    const found = view.members.find((m) => m.id === view.currentUserId) ?? view.members[0];
    const canAdmin = user.role === "ADMIN";
    if (canAdmin && effectiveNavMode(canAdmin, !!found?.isHost, savedMode) === "admin") return null;
    const on = enabledPlatforms(ownPlatforms === undefined ? user.platforms : ownPlatforms);
    return on.length < ALL_PLATFORMS.length ? on : null;
  }, [view, user.role, user.platforms, ownPlatforms, savedMode]);
  const shown = useMemo(() => {
    if (!view) return view;
    // สีที่แอดมินกำหนดเอง แทนสีอัตโนมัติจากการซิงก์ชีต
    const members = Object.keys(customColors).length ? view.members.map((m) => (customColors[m.id] ? { ...m, color: customColors[m.id] } : m)) : view.members;
    return hiddenPf
      ? { ...view, members, schedules: view.schedules.filter((s) => hiddenPf.includes(s.platform)), shops: view.shops.filter((s) => hiddenPf.includes(s.platform)) }
      : { ...view, members };
  }, [view, hiddenPf, customColors]);

  const derived = useMemo(() => {
    const db = shown;
    if (!db) return null;
    const shopsById = new Map(db.shops.map((s) => [s.id, s]));
    const membersById = new Map(db.members.map((m) => [m.id, m]));
    const found = membersById.get(db.currentUserId) ?? db.members[0];
    const canAdmin = user.role === "ADMIN";
    const appMode = effectiveNavMode(canAdmin, found.isHost, savedMode);
    // สิทธิ์มาจากบัญชีที่ล็อกอินเสมอ · โหมด MC ของคนที่มีสิทธิ์แอดมิน = หน้าจอแบบพนักงาน (เซิร์ฟเวอร์ยังตรวจสิทธิ์ตามบัญชีเหมือนเดิม)
    const me = { ...found, role: canAdmin && appMode === "mc" ? ("EMPLOYEE" as const) : user.role };
    return {
      shopsById, membersById, me, user,
      isAdmin: canAdmin && appMode === "admin", canAdmin, appMode, canSwitchMode: canAdmin && me.isHost,
      can: (m: AdminModule, need: "view" | "manage" = "view") => canAdmin && appMode === "admin" && canDo(user, m, need),
      isMaster: canAdmin && isMasterUser(user),
      // supabase/032: ยอดที่ MC กรอกเป็นข้อมูลของ MC เอง — แอดมินไม่เห็น (ยกเว้นรอบที่ตัวเองไลฟ์)
      canSeeSales: (hostId: string) => !!user.host_id && hostId === user.host_id,
      hosts: db.members.filter((m) => m.isHost),
      schedulesById: new Map(db.schedules.map((s) => [s.id, s])),
      conflicts: detectConflicts(db.schedules),
      hasDemo: db.schedules.some((s) => s.isDemo) || db.shops.some((s) => s.isDemo),
    };
  }, [shown, user, savedMode]);
  const myPlatforms = useMemo(() => (derived?.isAdmin ? [...ALL_PLATFORMS] : enabledPlatforms(ownPlatforms === undefined ? user.platforms : ownPlatforms)), [derived?.isAdmin, ownPlatforms, user.platforms]);

  if (!shown || !derived) return <BootSkeleton />;
  return <Ctx.Provider value={{ db: shown, ...derived, setAppMode, myPlatforms, setMyPlatforms, ...actions, reportsState, refreshReports, refreshAll, putReport, dropReport, slotActionsState, putSlotAction, dismissedSlots, dismissSlot, hiddenShops, setShopHidden, avatarOf, setMyAvatar, mcStartOf, customColors, customColorsState, setMcColor }}>{children}</Ctx.Provider>;
}

/** รวมข้อมูลกลางเข้ากับข้อมูลในเครื่อง: ตาราง/MC/ร้านมาจากชีต · คงการตั้งค่าที่ Admin แก้ในเครื่อง (สิทธิ์ สี เปิด/ปิด) */
export function applyPublished(d: Db, p: PublishedData): Db {
  const nowAbs = dayIndex(todayBangkok()) * 1440 + nowBangkokMinutes();
  const localMembers = new Map(d.members.filter((m) => !m.isDemo).map((m) => [m.id, m]));
  const admin0 = d.members.find((m) => m.id === "mem_admin");
  const admin: Member = { id: "mem_admin", name: "ผู้ดูแลระบบ", nickname: "Admin", email: "", role: "ADMIN", isHost: false, color: "#5b5bd6", active: true, ...(admin0 && !admin0.isDemo ? admin0 : {}), isDemo: false };
  const hosts = p.members.map((m) => {
    const l = localMembers.get(m.id);
    return l ? { ...m, role: l.role, color: l.color, active: l.active, email: l.email, isDemo: false } : m;
  });
  const extraMembers = d.members.filter((m) => !m.isDemo && m.id !== "mem_admin" && !p.members.some((x) => x.id === m.id));
  const localShops = new Map(d.shops.filter((s) => !s.isDemo).map((s) => [s.id, s]));
  const shops = [
    ...p.shops.map((s) => { const l = localShops.get(s.id); return l ? { ...s, active: l.active, sortOrder: l.sortOrder } : s; }),
    ...d.shops.filter((s) => !s.isDemo && !p.shops.some((x) => x.id === s.id)),
  ];
  // สถานะตามเวลา: ไลฟ์ที่จบแล้ว = เสร็จแล้ว
  const schedules = p.schedules.map((s) => (s.status === "SCHEDULED" && absInterval(s)[1] <= nowAbs ? { ...s, status: "DONE" as const } : s));
  const members = [admin, ...extraMembers, ...hosts];
  return {
    ...d,
    shops,
    members,
    schedules,
    currentUserId: members.some((m) => m.id === d.currentUserId) ? d.currentUserId : "mem_admin",
    published: { generatedAt: p.generatedAt, hash: p.hash, source: p.source, tabs: p.tabs },
  };
}

function sameScopeOverlap(a: ImportScope, b: ImportScope) {
  return a.month === b.month && a.platform === b.platform && (a.shopId === "ALL" || b.shopId === "ALL" || a.shopId === b.shopId);
}

export function scopeText(scope: ImportScope, d: Pick<Db, "shops">) {
  const shop = scope.shopId === "ALL" ? "ทุกร้าน" : d.shops.find((s) => s.id === scope.shopId)?.name ?? scope.shopId;
  return `${scope.month} · ${scope.platform === "SHOPEE" ? "Shopee" : "TikTok"} · ${shop}`;
}

function BootSkeleton() {
  return (
    <div className="ox-app" style={{ padding: 24 }}>
      <div className="ox-skeleton" style={{ height: 52, marginBottom: 16 }} />
      <div className="ox-skeleton" style={{ height: 400 }} />
    </div>
  );
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore ต้องอยู่ใน StoreProvider");
  return s;
}
