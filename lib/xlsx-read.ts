// อ่านไฟล์ Excel (.xlsx) เป็นข้อความรายแท็บ โดยไม่ต้องใช้ไลบรารีภายนอก
// .xlsx = ZIP ของ XML · แตกไฟล์ด้วย DecompressionStream("deflate-raw") ที่มีในเบราว์เซอร์และ Node 18+
// อ่านเฉพาะค่าที่แสดงในช่อง (ข้อความ / ตัวเลข) — ไม่อ่านสูตร สี หรือรูปแบบ

export interface ReadSheet { name: string; rows: string[][]; merges?: [number, number, number, number][] } // merges = ช่องที่ผสาน [แถวแรก, คอลัมน์แรก, แถวสุดท้าย, คอลัมน์สุดท้าย]

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** แตกไฟล์ ZIP → ชื่อไฟล์ข้างใน → เนื้อไฟล์ (รองรับแบบไม่บีบอัดและ deflate) */
export async function unzip(buf: Uint8Array): Promise<Map<string, Uint8Array>> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (u32(buf, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("NOT_ZIP");
  const count = u16(buf, eocd + 10);
  let p = u32(buf, eocd + 16);
  const out = new Map<string, Uint8Array>();
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (u32(buf, p) !== 0x02014b50) throw new Error("BAD_ZIP");
    const method = u16(buf, p + 10), size = u32(buf, p + 20);
    const nameLen = u16(buf, p + 28), extraLen = u16(buf, p + 30), commentLen = u16(buf, p + 32);
    const local = u32(buf, p + 42);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (u32(buf, local) !== 0x04034b50) throw new Error("BAD_ZIP");
    const start = local + 30 + u16(buf, local + 26) + u16(buf, local + 28);
    const raw = buf.subarray(start, start + size);
    if (method === 0) out.set(name, raw);
    else if (method === 8) out.set(name, await inflateRaw(raw));
  }
  return out;
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
  e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()]);
/** ข้อความทั้งหมดใน <t> (รวมข้อความหลายช่วงของ rich text) */
const textOf = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1])).join("");
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];

function colIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/i)?.[0].toUpperCase() ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function sheetMerges(xml: string): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  for (const m of xml.matchAll(/<mergeCell\b[^>]*\bref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)) out.push([Number(m[2]) - 1, colIndex(m[1]), Number(m[4]) - 1, colIndex(m[3])]);
  return out;
}

function sheetRows(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];
  let auto = 0;
  for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(rm[1], "r")) || auto + 1;
    auto = r;
    const row: string[] = [];
    let col = 0;
    for (const cm of (rm[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(cm[1], "r");
      const c = ref ? colIndex(ref) : col;
      col = c + 1;
      const body = cm[2] ?? "", t = attr(cm[1], "t");
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      const val = t === "s" ? shared[Number(v)] ?? "" : t === "inlineStr" ? textOf(body) : v != null ? unescapeXml(v) : "";
      if (val !== "") { while (row.length < c) row.push(""); row[c] = val; }
    }
    rows[r - 1] = row;
  }
  for (let i = 0; i < rows.length; i++) rows[i] ??= [];
  return rows;
}

/** อ่าน .xlsx → แท็บตามลำดับในไฟล์ */
export async function readXlsx(buf: Uint8Array): Promise<ReadSheet[]> {
  const files = await unzip(buf);
  const dec = new TextDecoder();
  // บางโปรแกรมใส่ชื่อย่อหน้าแท็ก (<x:row>) → ตัดออกให้เหมือน Excel ปกติ
  const read = (n: string) => { const f = files.get(n); return f ? dec.decode(f).replace(/<(\/?)x:/g, "<$1") : null; };
  const wb = read("xl/workbook.xml");
  if (!wb) throw new Error("NOT_XLSX");
  const shared = [...(read("xl/sharedStrings.xml") ?? "").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const rels = new Map<string, string>();
  for (const m of (read("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], "Id"), target = attr(m[0], "Target");
    if (id && target) rels.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`);
  }
  const out: ReadSheet[] = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = unescapeXml(attr(m[0], "name") ?? "");
    const path = rels.get(attr(m[0], "r:id") ?? "");
    const xml = path ? read(path) : null;
    if (!xml) continue;
    const merges = sheetMerges(xml);
    out.push({ name, rows: sheetRows(xml, shared), ...(merges.length ? { merges } : {}) });
  }
  return out;
}
