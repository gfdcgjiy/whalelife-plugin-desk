import { createHash, randomBytes } from "node:crypto";
import { extractDocx, extractEpub, extractPdf, ZipError } from "./extract.ts";
export type Chunk = { id: string; ord: number; locator: string; text: string };
export type Doc = { id: string; name: string; ext: string; size: number; chars: number; chunkCount: number; createdAt: string; chunks: Chunk[] };
type Data = { schemaVersion: 1; revision: number; docs: Doc[] };
export class DeskError extends Error { code: "invalid" | "not_found" | "limit"; constructor(code: DeskError["code"], msg: string) { super(msg); this.code = code; this.name = "DeskError"; } }
const MAX_DOCS = 200, MAX_CHARS_PER_DOC = 2_000_000, MAX_TOTAL_CHARS = 8_000_000, CHUNK = 700, OVERLAP = 60;
function clean(v: unknown, max: number) { return typeof v === "string" ? Array.from(v.replace(/\0/g, "")).slice(0, max).join("") : ""; }
function newId(p: string) { return p + "_" + randomBytes(6).toString("hex"); }
export function chunkText(pages: Array<{ locator: string; text: string }>): Chunk[] {
  const out: Chunk[] = []; let ord = 0;
  for (const page of pages) {
    const paras = page.text.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((p) => p.replace(/[ \t]+/g, " ").trim()).filter(Boolean);
    let buf = "", seg = 0;
    const flush = () => { const t = buf.trim(); if (!t) return; seg++; out.push({ id: newId("ch"), ord: ord++, locator: page.locator ? `${page.locator} · 段 ${seg}` : `段 ${seg}`, text: t }); buf = ""; };
    for (const para of paras) {
      if (para.length > CHUNK) { flush(); for (let i = 0; i < para.length; i += CHUNK - OVERLAP) { seg++; out.push({ id: newId("ch"), ord: ord++, locator: page.locator ? `${page.locator} · 段 ${seg}` : `段 ${seg}`, text: para.slice(i, i + CHUNK) }); if (i + CHUNK >= para.length) break; } continue; }
      if (buf && buf.length + para.length + 2 > CHUNK) flush(); buf += (buf ? "\n\n" : "") + para;
    }
    flush();
  }
  return out;
}
export function extractText(filename: string, buf: Buffer): { pages: Array<{ locator: string; text: string }>; ext: string } {
  const ext = (/\.([a-z0-9]+)$/i.exec(filename)?.[1] || "").toLowerCase();
  try {
    if (ext === "txt" || ext === "md" || ext === "markdown") { const text = buf.toString("utf8").replace(/^\uFEFF/, ""); if (!text.trim()) throw new DeskError("invalid", "文件里没有文字。"); return { pages: [{ locator: "", text }], ext }; }
    if (ext === "docx") return { pages: extractDocx(buf), ext };
    if (ext === "epub") return { pages: extractEpub(buf), ext };
    if (ext === "pdf") return { pages: extractPdf(buf), ext };
    throw new DeskError("invalid", "暂只支持 TXT、Markdown、DOCX、EPUB 和可提取文字的 PDF。");
  } catch (e) { if (e instanceof DeskError) throw e; if (e instanceof ZipError) throw new DeskError("invalid", e.message); throw new DeskError("invalid", "文件解析失败，可能格式损坏。"); }
}
export function normalizeDesk(raw: any): Data {
  const docs: Doc[] = [], now = new Date().toISOString(), seen = new Set<string>();
  for (const d of Array.isArray(raw?.docs) ? raw.docs : []) {
    if (!d || typeof d !== "object") continue; const id = typeof d.id === "string" && /^doc_[a-f0-9]{8,24}$/.test(d.id) ? d.id : newId("doc"); if (seen.has(id)) continue; seen.add(id);
    const chunks: Chunk[] = []; for (const c of Array.isArray(d.chunks) ? d.chunks : []) { if (!c || typeof c.text !== "string" || !c.text.trim()) continue; chunks.push({ id: typeof c.id === "string" && /^ch_[a-f0-9]{8,24}$/.test(c.id) ? c.id : newId("ch"), ord: chunks.length, locator: clean(c.locator, 160), text: clean(c.text, CHUNK * 2) }); if (chunks.length >= 4000) break; }
    docs.push({ id, name: clean(d.name, 200) || "未命名文档", ext: clean(d.ext, 10), size: Number.isFinite(d.size) ? Math.max(0, Math.round(d.size)) : 0, chars: Number.isFinite(d.chars) ? Math.max(0, Math.round(d.chars)) : chunks.reduce((s, c) => s + c.text.length, 0), chunkCount: chunks.length, createdAt: typeof d.createdAt === "string" ? d.createdAt : now, chunks }); if (docs.length >= MAX_DOCS) break;
  }
  return { schemaVersion: 1, revision: Number.isSafeInteger(raw?.revision) && raw.revision >= 0 ? raw.revision : 0, docs };
}
function tokenize(q: string): string[] { const lower = q.toLowerCase(); const raw = lower.match(/[a-z0-9_]{2,}|[\u4e00-\u9fff]+/g) || []; const tokens = new Set<string>(); for (const t of raw) { if (/^[a-z0-9_]+$/.test(t)) tokens.add(t); else { if (t.length <= 2) tokens.add(t); else for (let i = 0; i < t.length - 1; i++) tokens.add(t.slice(i, i + 2)); if (t.length <= 4) tokens.add(t); } } return [...tokens].filter((t) => t.length > 0).slice(0, 20); }
function snippet(text: string, terms: string[]) { const flat = text.replace(/\s+/g, " "); const low = flat.toLowerCase(); let pos = -1; for (const t of terms) { const i = low.indexOf(t); if (i >= 0 && (pos < 0 || i < pos)) pos = i; } if (pos < 0) return flat.slice(0, 180) + (flat.length > 180 ? "…" : ""); const start = Math.max(0, pos - 60), end = Math.min(flat.length, pos + 150); return (start > 0 ? "…" : "") + flat.slice(start, end) + (end < flat.length ? "…" : ""); }
export class DeskStore {
  private storage: { load: () => Promise<unknown>; save: (d: Data) => Promise<void> }; private data: Data | null = null; private writes: Promise<unknown> = Promise.resolve();
  constructor(storage: { load: () => Promise<unknown>; save: (d: Data) => Promise<void> }) { this.storage = storage; }
  private async loadData() { if (!this.data) this.data = normalizeDesk(await this.storage.load()); return this.data; }
  private serial<T>(fn: () => Promise<T>): Promise<T> { const run = this.writes.then(fn, fn); this.writes = run.catch(() => {}); return run; }
  private async mutate(fn: (d: Data) => void) { return this.serial(async () => { const cur = await this.loadData(); const d = structuredClone(cur); d.revision = cur.revision + 1; fn(d); await this.storage.save(d); this.data = d; return d; }); }
  private async addExtracted(name: string, ext: string, size: number, pages: Array<{ locator: string; text: string }>) {
    const textChars = pages.reduce((s, p) => s + p.text.length, 0); if (textChars === 0) throw new DeskError("invalid", "文件里没有可索引的文字。"); if (textChars > MAX_CHARS_PER_DOC) throw new DeskError("limit", "单个文档文字超过 200 万字符上限。");
    const chunks = chunkText(pages); if (!chunks.length) throw new DeskError("invalid", "文件里没有可索引的文字。"); const doc: Doc = { id: newId("doc"), name: clean(name, 200) || "未命名文档", ext, size, chars: textChars, chunkCount: chunks.length, createdAt: new Date().toISOString(), chunks };
    const data = await this.loadData(); const total = data.docs.reduce((s, d) => s + d.chars, 0); if (data.docs.length >= MAX_DOCS) throw new DeskError("limit", "书桌最多保存 200 个文档。"); if (total + textChars > MAX_TOTAL_CHARS) throw new DeskError("limit", "书桌索引总字数已达上限（800 万字符），请先删除不用的文档。");
    await this.mutate((d) => { d.docs.unshift(doc); });
    const { chunks: _c, ...meta } = doc; return meta;
  }
  async addFile(filename: string, buf: Buffer) { const name = clean(filename, 200); if (!name) throw new DeskError("invalid", "缺少文件名。"); if (buf.length > 8 * 1024 * 1024) throw new DeskError("limit", "单个文件最大 8MB。"); if (buf.length === 0) throw new DeskError("invalid", "文件是空的。"); const { pages, ext } = extractText(name, buf); return this.addExtracted(name, ext, buf.length, pages); }
  async addText(filename: string, text: string) { const name = clean(filename, 200); if (!name) throw new DeskError("invalid", "缺少文件名。"); const buf = Buffer.from(String(text ?? ""), "utf8"); if (buf.length > 8 * 1024 * 1024) throw new DeskError("limit", "内容最大 8MB。"); if (!String(text ?? "").trim()) throw new DeskError("invalid", "内容不能为空。"); return this.addExtracted(name, (/\.(\w+)$/.exec(name)?.[1] || "txt").toLowerCase(), buf.length, [{ locator: "", text: String(text) }]); }
  async list() { const d = await this.loadData(); return { docs: d.docs.map(({ chunks, ...m }) => m), totalChars: d.docs.reduce((s, x) => s + x.chars, 0) }; }
  async search(query: string, limit = 8) { const q = clean(query, 200); const terms = tokenize(q); if (!terms.length) throw new DeskError("invalid", "请提供要搜索的关键词。"); const rawLim = Number(limit); const lim = Number.isFinite(rawLim) ? Math.min(30, Math.max(1, Math.floor(rawLim))) : 8; const d = await this.loadData(); const hits: any[] = [];
    for (const doc of d.docs) for (const c of doc.chunks) { const low = c.text.toLowerCase(); const nameLow = doc.name.toLowerCase(); let matched = 0, score = 0; for (const t of terms) { const count = low.split(t).length - 1; if (count > 0) { matched++; score += Math.min(5, count) + 1; } if (nameLow.includes(t)) score += 3; } if (matched === 0) continue; if (terms.length >= 2 && matched < Math.min(2, terms.length)) { score *= 0.35; } const ratio = matched / terms.length; hits.push({ docId: doc.id, docName: doc.name, ext: doc.ext, chunkId: c.id, chunkOrd: c.ord, locator: c.locator, snippet: snippet(c.text, terms), score: Math.round(score * (0.5 + ratio) * 100) / 100 }); }
    hits.sort((a, b) => b.score - a.score); return { query: q, terms, total: hits.length, hits: hits.slice(0, lim) }; }
  async read(docId: string, from = 0, count = 3) { const doc = (await this.loadData()).docs.find((d) => d.id === docId); if (!doc) throw new DeskError("not_found", "没有找到这个文档。"); const rf = Number(from), rc = Number(count); const start = Number.isFinite(rf) ? Math.max(0, Math.floor(rf)) : 0, n = Number.isFinite(rc) ? Math.min(10, Math.max(1, Math.floor(rc))) : 3; return { doc: { id: doc.id, name: doc.name, ext: doc.ext, chars: doc.chars, chunkCount: doc.chunkCount }, from: start, chunks: doc.chunks.slice(start, start + n) }; }
  async remove(docId: string, confirm: boolean) { if (confirm !== true) throw new DeskError("invalid", "删除文档前需要明确确认（confirm: true）。"); await this.mutate((d) => { const i = d.docs.findIndex((x) => x.id === docId); if (i < 0) throw new DeskError("not_found", "没有找到这个文档。"); d.docs.splice(i, 1); }); return { removed: docId }; }
}