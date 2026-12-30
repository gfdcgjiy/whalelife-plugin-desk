import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { DeskStore, chunkText, extractText } from "../lib/model.ts";
function mem() { let data: any = {}; return { storage: { load: async () => structuredClone(data), save: async (n: any) => { data = structuredClone(n); } } }; }
function makeZip(files: Record<string, Buffer>): Buffer {
  const locals: Buffer[] = [], centrals: Buffer[] = []; let off = 0;
  for (const [name, data] of Object.entries(files)) { const nb = Buffer.from(name, "utf8"), comp = deflateRawSync(data), crc = 0; const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26); locals.push(lh, nb, comp); const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42); centrals.push(ch, nb); off += 30 + nb.length + comp.length; }
  const cd = Buffer.concat(centrals); const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(Object.keys(files).length, 8); eocd.writeUInt16LE(Object.keys(files).length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16); return Buffer.concat([...locals, cd, eocd]);
}
test("分块保留段落；DOCX/EPUB/PDF 文本提取", () => {
  const chunks = chunkText([{ locator: "", text: "第一段\n\n第二段" }]); assert.equal(chunks.length, 1); assert.equal(chunks[0].text.includes("第二段"), true); assert.equal(chunks[0].locator, "段 1");
  const long = chunkText([{ locator: "第 1 页", text: "a".repeat(1500) }]); assert.ok(long.length >= 2); assert.ok(long[0].locator.includes("第 1 页"));
  const docx = makeZip({ "word/document.xml": Buffer.from(`<w:document><w:body><w:p><w:r><w:t>动画分镜第一课</w:t></w:r></w:p><w:p><w:r><w:t>镜头时长三秒</w:t></w:r></w:p></w:body></w:document>`) });
  const d = extractText("分镜.docx", docx); assert.ok(d.pages[0].text.includes("动画分镜第一课")); assert.ok(d.pages[0].text.includes("镜头时长三秒"));
  const epub = makeZip({ "OEBPS/ch1.xhtml": Buffer.from("<html><body><h1>第一章</h1><p>雾都的早晨</p></body></html>") }); const e = extractText("book.epub", epub); assert.equal(e.pages.length, 1); assert.equal(e.pages[0].locator, "OEBPS/ch1.xhtml"); assert.ok(e.pages[0].text.includes("雾都的早晨"));
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n2 0 obj\n<< /Length 40 >>\nstream\nBT /F1 12 Tf (Hello storyboard page) Tj ET\nendstream\nendobj\n%%EOF", "latin1"); const p = extractText("note.pdf", pdf); assert.equal(p.pages[0].locator, "第 1 页"); assert.ok(p.pages[0].text.includes("Hello storyboard page"));
  assert.throws(() => extractText("a.exe", Buffer.from("x")), /暂只支持/); assert.throws(() => extractText("a.pdf", Buffer.from("%PDF empty")), /没有从 PDF 提取到文字/); assert.throws(() => extractText("bad.docx", Buffer.from("nope")), /ZIP/);
});
test("索引、搜索排序、读取与删除", async () => {
  const m = mem(); const s = new DeskStore(m.storage);
  const a = await s.addText("分镜笔记.md", "# 分镜\n\n第一个镜头：远景推近，时长三秒。\n\n第二个镜头：近景切特写。"); const b = await s.addText("课表.txt", "周一 动画分镜课 教学楼302");
  assert.equal((await s.list()).docs.length, 2); assert.equal(a.ext, "md");
  const r = await s.search("分镜 镜头"); assert.ok(r.hits.length >= 2); assert.equal(r.hits[0].docName, "分镜笔记.md"); assert.ok(r.hits[0].snippet.includes("镜头")); assert.ok(r.hits[0].locator.includes("段"));
  assert.equal((await s.search("教学楼302")).hits[0].docName, "课表.txt");
  assert.equal((await s.search("完全不存在的内容")).total, 0); await assert.rejects(() => s.search("  "), /关键词/);
  const rd = await s.read(b.id, 0, 2); assert.equal(rd.doc.name, "课表.txt"); assert.equal(rd.chunks.length, 1);
  const docx = makeZip({ "word/document.xml": Buffer.from(`<w:document><w:body><w:p><w:r><w:t>雾都孤儿 第二章 秘密</w:t></w:r></w:p></w:body></w:document>`) }); const d = await s.addFile("雾都.docx", docx); assert.equal(d.chunkCount, 1); assert.equal((await s.search("雾都 秘密")).hits[0].docName, "雾都.docx");
  await assert.rejects(() => s.remove(a.id, false), /确认/); await s.remove(a.id, true); assert.equal((await s.list()).docs.length, 2);
  await assert.rejects(() => s.addFile("empty.txt", Buffer.alloc(0)), /空的/); await assert.rejects(() => s.addFile("big.txt", Buffer.alloc(9 * 1024 * 1024, 65)), /8MB/);
});