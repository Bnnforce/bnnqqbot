/**
 * base/parse — 多格式文档解析（纯 JS，零新依赖）
 *
 * 支持：
 *   · .txt / .md / .csv / .json / .html（HTML 走 knowledge.htmlToText）
 *   · .docx（zip → word/document.xml → 去标签）
 *   · .xlsx（zip → xl/sharedStrings.xml + xl/worksheets/sheet*.xml → 表格行）
 *   · .pdf（未加密、文本层：解析 FlateDecode/未压缩内容流里的 Tj/TJ 文本操作符）
 *
 * 解析失败会返回 { ok:false, error }，不抛；调用方可按「不支持/无文本层」提示。
 * 体积上限 20MB（防 zip/PDF 炸弹；zip 解压本身有体积上限）。
 *
 * @module dsh-bnnqqbot/base/parse
 */
import { inflateRawSync, inflateSync } from 'node:zlib';
import { unzipTo } from '../modules/zip.js';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { htmlToText } from './kinds/knowledge.js';

export const MAX_PARSE_BYTES = 20 * 1024 * 1024;

function extOf(filename) {
  const m = /\.([a-z0-9]+)$/i.exec(String(filename || ''));
  return m ? m[1].toLowerCase() : '';
}

function xmlText(xml) {
  return String(xml || '')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br\/>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 解包 docx/xlsx 到临时目录并取需要的文件。 */
function unzipEntries(buf, wanted) {
  const dir = mkdtempSync(join(tmpdir(), 'bnn-parse-'));
  try {
    const r = unzipTo(buf, dir);
    if (!r || r.ok !== true) return { ok: false, error: r && r.error ? r.error : 'zip 解压失败' };
    const out = {};
    for (const name of wanted) {
      try { out[name] = readFileSync(join(dir, name), 'utf8'); } catch { /* 文件可能不存在（如无 sharedStrings） */ }
    }
    return { ok: true, files: out };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/** DOCX → 纯文本 */
export function extractDocx(buf) {
  const r = unzipEntries(buf, ['word/document.xml']);
  if (!r.ok) return r;
  const xml = r.files['word/document.xml'];
  if (!xml) return { ok: false, error: 'docx 缺少 word/document.xml（不是有效的 Word 文档）' };
  const text = xmlText(xml);
  return text ? { ok: true, text, format: 'docx' } : { ok: false, error: 'docx 没有可提取的文字' };
}

/** XLSX → 制表符分隔文本（按 sheet 输出） */
export function extractXlsx(buf) {
  const r = unzipEntries(buf, []);
  if (!r.ok) return r;
  // 重新解包（上面只要空文件，这里需要 sharedStrings + sheets）
  const dir = mkdtempSync(join(tmpdir(), 'bnn-xlsx-'));
  try {
    const un = unzipTo(buf, dir);
    if (!un || un.ok !== true) return { ok: false, error: (un && un.error) || 'zip 解压失败' };
    const names = (un.files || []).filter((n) => /^(xl\/sharedStrings\.xml|xl\/worksheets\/sheet\d+\.xml)$/.test(n)).sort();
    if (names.length === 0) return { ok: false, error: 'xlsx 里没有工作表' };
    const sharedXml = names.includes('xl/sharedStrings.xml') ? readFileSync(join(dir, 'xl/sharedStrings.xml'), 'utf8') : '';
    const shared = [];
    for (const m of sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(xmlText(m[1]).replace(/\n/g, ' '));
    const out = [];
    for (const name of names.filter((n) => n.startsWith('xl/worksheets/'))) {
      const xml = readFileSync(join(dir, name), 'utf8');
      out.push('## ' + name.replace(/^.*sheet(\d+)\.xml$/, 'Sheet $1'));
      for (const row of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
        const cells = [];
        for (const c of row[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>|<c([^>]*)\/>/g)) {
          const attrs = c[1] || c[3] || '';
          const inner = c[2] || '';
          const t = /t="([^"]+)"/.exec(attrs);
          const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
          if (t && t[1] === 'inlineStr') { const is = /<t[^>]*>([\s\S]*?)<\/t>/.exec(inner); cells.push(xmlText(is ? is[1] : '')); continue; }
          if (!v) { cells.push(''); continue; }
          if (t && t[1] === 's') cells.push(shared[Number(v[1])] ?? '');
          else cells.push(xmlText(v[1]));
        }
        if (cells.some((x) => x !== '')) out.push(cells.join('\t'));
      }
    }
    const text = out.join('\n').trim();
    return text ? { ok: true, text, format: 'xlsx' } : { ok: false, error: 'xlsx 没有可提取的内容' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/** PDF 内容流里的字符串解码（\n \r \t \( \) \\ 与八进制） */
function pdfUnescape(raw) {
  return String(raw || '').replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, g) => {
    if (/^[0-7]+$/.test(g)) return String.fromCharCode(parseInt(g, 8));
    return ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' })[g] || g;
  });
}

/** 从一段内容流里提取文本（Tj / TJ / ' / "） */
export function extractPdfContentText(streamText) {
  const out = [];
  // 简单词法：找出字符串字面量或数组后跟 Tj/TJ/'/" 的片段
  const re = /\(((?:\\.|[^\\)])*)\)\s*(Tj|'|")|\[((?:[^\[\]\\]|\\.|\\((?:\\.|[^\\)])*\\))*)\]\s*TJ|<([0-9A-Fa-f\s]+)>\s*Tj/g;
  for (const m of String(streamText || '').matchAll(re)) {
    if (m[1] !== undefined) { out.push(pdfUnescape(m[1])); continue; }
    if (m[3] !== undefined) {
      const arr = m[3];
      // TJ 数组：字符串按顺序拼接；大负数间距（< -200）插入空格
      for (const part of arr.matchAll(/\(((?:\\.|[^\\)])*)\)|(-?\d+(?:\.\d+)?)/g)) {
        if (part[1] !== undefined) out.push(pdfUnescape(part[1]));
        else if (Number(part[2]) < -200) out.push(' ');
      }
      out.push(' ');
      continue;
    }
    if (m[4] !== undefined) {
      try {
        const hex = m[4].replace(/\s+/g, '');
        let s = '';
        if (hex.length % 4 === 0 && /^[0-9A-Fa-f]+$/.test(hex)) {
          for (let i = 0; i < hex.length; i += 4) { const code = parseInt(hex.slice(i, i + 4), 16); if (code) s += String.fromCharCode(code); }
        } else if (/^[0-9A-Fa-f]+$/.test(hex)) {
          for (let i = 0; i < hex.length; i += 2) { const code = parseInt(hex.slice(i, i + 2), 16); if (code) s += String.fromCharCode(code); }
        }
        out.push(s);
      } catch { /* ignore */ }
    }
  }
  return out.join('').replace(/\s*\n\s*/g, '\n').trim();
}

/** PDF → 纯文本（文本层；扫描件/加密/纯图 PDF 会提示无文本层） */
export function extractPdf(buf) {
  const s = buf.toString('latin1');
  if (/\/Encrypt\b/.test(s)) return { ok: false, error: 'PDF 已加密，无法直接提取文本' };
  const texts = [];
  for (const m of s.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    const header = s.slice(Math.max(0, m.index - 300), m.index);
    if (!/\/Filter\s*\/FlateDecode|\/Filter\s*\[\s*\/FlateDecode/.test(header) && /\/Filter/.test(header)) continue;
    let chunk = Buffer.from(m[1], 'latin1');
    if (/\/FlateDecode/.test(header)) {
      try { chunk = inflateSync(chunk); } catch { try { chunk = inflateRawSync(chunk); } catch { continue; } }
    }
    const t = extractPdfContentText(chunk.toString('latin1'));
    if (t) texts.push(t);
  }
  const text = texts.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return { ok: false, error: 'PDF 没有可提取的文本层（可能是扫描件/纯图片）' };
  return { ok: true, text, format: 'pdf' };
}

/**
 * 按文件名扩展名解析文档正文（唯一入口）。
 *
 * @param {Buffer} buf
 * @param {string} filename
 * @returns {{ok:boolean, text?:string, format?:string, note?:string, error?:string}}
 */
export function extractDocumentText(buf, filename) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return { ok: false, error: '文件为空' };
  if (buf.length > MAX_PARSE_BYTES) return { ok: false, error: '文件过大（上限 ' + Math.round(MAX_PARSE_BYTES / 1024 / 1024) + 'MB）' };
  const ext = extOf(filename);
  try {
    if (ext === 'docx') return extractDocx(buf);
    if (ext === 'xlsx') return extractXlsx(buf);
    if (ext === 'pdf') return extractPdf(buf);
    if (ext === 'html' || ext === 'htm') return { ok: true, text: htmlToText(buf.toString('utf8')), format: 'html' };
    if (ext === 'txt' || ext === 'md' || ext === 'markdown' || ext === 'csv' || ext === 'json' || ext === 'log' || ext === '') {
      return { ok: true, text: buf.toString('utf8'), format: ext || 'txt' };
    }
    return { ok: false, error: '不支持的文档格式：.' + ext + '（支持 txt/md/csv/json/html/docx/xlsx/pdf）' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export default { MAX_PARSE_BYTES, extractDocumentText, extractDocx, extractXlsx, extractPdf, extractPdfContentText };
