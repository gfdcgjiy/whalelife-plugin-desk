import { inflateRawSync, inflateSync } from "node:zlib";
export type ZipEntry = { name: string; data: Buffer };
const MAX_ENTRIES = 2000, MAX_TOTAL = 40 * 1024 * 1024, MAX_ENTRY = 16 * 1024 * 1024;
export class ZipError extends Error {}
export function readZip(buf: Buffer): Map<string, Buffer> {
  if (buf.length < 22) throw new ZipError("不是有效的 ZIP 文件。"); let eocd = -1; const start = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= start; i--) { if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) throw new ZipError("找不到 ZIP 目录，文件可能损坏。");
  const count = buf.readUInt16LE(eocd + 10); const cdSize = buf.readUInt32LE(eocd + 12); const cdOff = buf.readUInt32LE(eocd + 16);
  if (count > MAX_ENTRIES) throw new ZipError("ZIP 内文件过多。"); if (cdOff + cdSize > buf.length) throw new ZipError("ZIP 目录超出文件范围。");
  const out = new Map<string, Buffer>(); let p = cdOff, total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > cdOff + cdSize || buf.readUInt32LE(p) !== 0x02014b50) throw new ZipError("ZIP 目录项损坏。");
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24), nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32), localOff = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8"); p += 46 + nameLen + extraLen + commentLen;
    if (!name || name.endsWith("/") || name.includes("\0")) continue; if (usize > MAX_ENTRY) throw new ZipError(`ZIP 内单文件过大：${name.slice(0, 60)}`);
    if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== 0x04034b50) throw new ZipError("ZIP 本地文件头损坏。");
    const ln = buf.readUInt16LE(localOff + 26), le = buf.readUInt16LE(localOff + 28), dStart = localOff + 30 + ln + le, dEnd = dStart + csize; if (dEnd > buf.length) throw new ZipError("ZIP 数据超出文件范围。");
    const raw = buf.subarray(dStart, dEnd); let data: Buffer;
    if (method === 0) data = Buffer.from(raw); else if (method === 8) { try { data = inflateRawSync(raw, { maxOutputLength: MAX_ENTRY }); } catch { throw new ZipError("ZIP 解压失败。"); } } else throw new ZipError("ZIP 使用了不支持的压缩方式。");
    if (data.length > MAX_ENTRY) throw new ZipError(`ZIP 内单文件解压后过大：${name.slice(0, 60)}`); total += data.length; if (total > MAX_TOTAL) throw new ZipError("ZIP 解压后内容过大。"); out.set(name.replace(/\\/g, "/"), data);
  }
  return out;
}
export function decodeXmlEntities(s: string) { return s.replace(/&#x([0-9a-fA-F]+);/g, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return " "; } }).replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(Number(d)); } catch { return " "; } }).replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'"); }
const HTML_BLOCK = new Set(["p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article", "blockquote", "pre"]);
/** Linear-time tag stripper (hostile unclosed tags cannot trigger quadratic regex scans). */
export function stripHtml(s: string) {
  let out = "";
  let cursor = 0;
  let skipping: string | null = null;
  while (cursor < s.length) {
    const lt = s.indexOf("<", cursor);
    if (lt < 0) { if (!skipping) out += s.slice(cursor); break; }
    if (!skipping) out += s.slice(cursor, lt);
    const gt = s.indexOf(">", lt + 1);
    if (gt < 0) { if (!skipping) out += s.slice(lt); break; }
    const inner = s.slice(lt + 1, gt).trim();
    const match = /^(\/?)([a-zA-Z][a-zA-Z0-9:-]*)/.exec(inner);
    if (skipping) {
      if (match && match[1] === "/" && match[2].toLowerCase() === skipping) skipping = null;
    } else if (match) {
      const name = match[2].toLowerCase();
      if (match[1] !== "/" && (name === "script" || name === "style") && !/\/\s*$/.test(inner)) skipping = name;
      else out += HTML_BLOCK.has(name) ? "\n" : " ";
    }
    cursor = gt + 1;
  }
  return decodeXmlEntities(out).replace(/[ \t\u00a0]+/g, " ").replace(/\n\s*/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
export function extractDocx(buf: Buffer) { const zip = readZip(buf); const xml = zip.get("word/document.xml"); if (!xml) throw new ZipError("DOCX 缺少 word/document.xml。"); const text = stripHtml(xml.toString("utf8").replace(/<\/w:p>/gi, "</p>").replace(/<w:tab\/>/gi, " ").replace(/<w:br\/>/gi, "\n")); if (!text) throw new ZipError("DOCX 里没有可提取的文字。"); return [{ locator: "", text }]; }
export function extractEpub(buf: Buffer) { const zip = readZip(buf); const pages: Array<{ locator: string; text: string }> = []; for (const [name, data] of zip) { if (!/\.(x?html?|htm)$/i.test(name) || name.startsWith("META-INF/")) continue; const text = stripHtml(data.toString("utf8")); if (text.replace(/\s+/g, "").length >= 2) { pages.push({ locator: name, text }); if (pages.length >= 200) break; } } if (!pages.length) throw new ZipError("EPUB 里没有可提取的章节文字。"); return pages; }
function pdfStrings(content: string): string {
  let out = ""; let i = 0; const n = content.length;
  while (i < n) {
    const ch = content[i];
    if (ch === "(") {
      let depth = 1; let j = i + 1; let buf = "";
      while (j < n && depth > 0 && buf.length < 200000) {
        const c = content[j];
        if (c === "\\") {
          const next = content[j + 1] ?? "";
          if (next === "n") { buf += "\n"; j += 2; continue; }
          if (next === "r") { buf += "\r"; j += 2; continue; }
          if (next === "t") { buf += "\t"; j += 2; continue; }
          if (next === "b" || next === "f") { j += 2; continue; }
          if (next >= "0" && next <= "7") { let oct = next; let k = j + 2; while (k < n && oct.length < 3 && content[k] >= "0" && content[k] <= "7") { oct += content[k]; k++; } buf += String.fromCharCode(parseInt(oct, 8)); j = k; continue; }
          buf += next; j += 2; continue;
        }
        if (c === "(") { depth++; buf += c; j++; continue; }
        if (c === ")") { depth--; if (depth === 0) { j++; break; } buf += c; j++; continue; }
        buf += c; j++;
      }
      out += buf; i = j; continue;
    }
    if (ch === "<") {
      const close = content.indexOf(">", i + 1);
      if (close < 0) { i++; continue; }
      if (close - i <= 20000) {
        const hex = content.slice(i + 1, close).replace(/\s+/g, "");
        if (hex.length % 2 === 0 && hex.length >= 4 && /^[0-9a-fA-F]+$/.test(hex)) {
          let s = ""; for (let k = 0; k < hex.length; k += 2) { const code = parseInt(hex.slice(k, k + 2), 16); if (code >= 32 && code < 127) s += String.fromCharCode(code); } out += s;
        }
      }
      i = close + 1; continue;
    }
    i++;
  }
  return out;
}
function hasPdfTextBlock(content: string): boolean { const bt = content.indexOf("BT"); return bt >= 0 && content.indexOf("ET", bt + 2) >= 0; }
export function extractPdf(buf: Buffer) { const raw = buf.toString("latin1"); const pages: Array<{ locator: string; text: string }> = []; const re = /stream\r?\n/g; let m: RegExpExecArray | null; let scanned = 0; let decodedTotal = 0; let textTotal = 0;
  while ((m = re.exec(raw)) && scanned < 4000) { scanned++; const start = m.index + m[0].length; const end = raw.indexOf("endstream", start); if (end < 0) break; let chunk = raw.slice(start, end).replace(/\r?\n$/, ""); let decoded = ""; try { const b = Buffer.from(chunk, "latin1"); if (/FlateDecode/.test(raw.slice(Math.max(0, m.index - 300), m.index))) decoded = inflateSync(b, { maxOutputLength: 8 * 1024 * 1024 }).toString("latin1"); else decoded = chunk; } catch { decoded = ""; }
    if (decoded) { decodedTotal += decoded.length; if (decodedTotal > 64 * 1024 * 1024) break; }
    if (hasPdfTextBlock(decoded) && /\b(Tj|TJ)\b/.test(decoded)) { const txt = pdfStrings(decoded).replace(/[ \t]+/g, " ").trim(); if (txt.replace(/\s+/g, "").length >= 2) { pages.push({ locator: `第 ${pages.length + 1} 页`, text: txt }); textTotal += txt.length; } } if (pages.length >= 400 || textTotal >= 2 * 1024 * 1024) break; re.lastIndex = Math.max(end + 9, m.index + m[0].length); }
  if (!pages.length) throw new ZipError("没有从 PDF 提取到文字（可能是扫描件或特殊字体，OCR 暂未支持）。"); return pages; }