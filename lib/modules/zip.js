/**
 * modules/zip — 纯 JS 的 zip 解包（带 zip-slip 防护）
 *
 * 为什么不用系统 unzip：
 *   · 不是所有环境都有 unzip（宿主/设备差异），装模块会直接失败；
 *   · 外部 unzip 对 ../ 条目的处理因实现而异，恶意 zip 可能写出目标目录（zip-slip）。
 *
 * 这里只实现模块安装需要的子集：store(0) / deflate(8)、非加密、无分卷。
 * 安全规则：
 *   · 条目路径必须是相对路径，不含 ..、绝对路径、盘符、反斜杠、控制字符；
 *   · 不写符号链接条目（模块不该有）；
 *   · 条目数 / 单文件 / 总解压体积都有上限，防 zip bomb。
 *
 * @module dsh-bnnqqbot/modules/zip
 */
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { inflateRawSync } from 'node:zlib';

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

/** 解压上限：500 个条目 / 单文件 8MB / 总量 32MB（模块不可能这么大） */
const MAX_ENTRIES = 500;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
/** 单条目压缩后仍须小于 4MB（防压缩炸弹在 inflate 时吃内存） */
const MAX_COMPRESSED_BYTES = 4 * 1024 * 1024;

/** CRC32 表 */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 找 EOCD（末尾最多 65557 字节） */
function findEocd(buf) {
  const start = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= start; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
}

/** 校验条目路径（zip-slip 防护） */
export function safeEntryPath(name) {
  const raw = String(name ?? '').replace(/\\/g, '/');
  if (!raw) throw new Error('zip 条目路径为空');
  if (raw.startsWith('/')) throw new Error('zip 条目不许用绝对路径：' + raw);
  if (/^[A-Za-z]:/.test(raw)) throw new Error('zip 条目不许用盘符路径：' + raw);
  if (/[\u0000-\u001f]/.test(raw)) throw new Error('zip 条目含控制字符');
  const parts = raw.split('/').filter((p) => p !== '');
  if (parts.some((p) => p === '.' || p === '..')) throw new Error('zip 条目含 .. 或 . 段：' + raw);
  return parts.join('/');
}

/**
 * 解包 zip 到 destDir（destDir 必须不存在或为空）。
 *
 * @param {Buffer} buf
 * @param {string} destDir
 * @returns {{ok:true, files:string[], bytes:number} | {ok:false, error:string}}
 */
export function unzipTo(buf, destDir) {
  try {
    if (!Buffer.isBuffer(buf) || buf.length < 22) return { ok: false, error: '不是合法的 zip（文件太小）' };
    const eocd = findEocd(buf);
    if (eocd < 0) return { ok: false, error: '不是合法的 zip（找不到目录尾）' };
    const count = buf.readUInt16LE(eocd + 10);
    const cenSize = buf.readUInt32LE(eocd + 12);
    const cenOff = buf.readUInt32LE(eocd + 16);
    if (count === 0) return { ok: false, error: 'zip 是空的' };
    if (count > MAX_ENTRIES) return { ok: false, error: 'zip 条目过多（' + count + '，上限 ' + MAX_ENTRIES + '）' };
    if (cenOff + cenSize > buf.length) return { ok: false, error: 'zip 目录区越界（文件损坏）' };

    mkdirSync(destDir, { recursive: true });
    const root = resolve(destDir);
    const files = [];
    let total = 0;
    let p = cenOff;
    for (let i = 0; i < count; i += 1) {
      if (buf.readUInt32LE(p) !== CEN_SIG) return { ok: false, error: 'zip 目录项损坏（第 ' + (i + 1) + ' 个）' };
      const flags = buf.readUInt16LE(p + 8);
      const method = buf.readUInt16LE(p + 10);
      const crc = buf.readUInt32LE(p + 16);
      const compSize = buf.readUInt32LE(p + 20);
      const uncompSize = buf.readUInt32LE(p + 24);
      const nameLen = buf.readUInt16LE(p + 28);
      const extraLen = buf.readUInt16LE(p + 30);
      const commentLen = buf.readUInt16LE(p + 32);
      const localOff = buf.readUInt32LE(p + 42);
      const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
      p += 46 + nameLen + extraLen + commentLen;

      if (flags & 0x1) return { ok: false, error: '不支持加密 zip' };
      if (name.endsWith('/')) continue; // 目录条目
      let rel;
      try { rel = safeEntryPath(name); } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
      if (method !== 0 && method !== 8) return { ok: false, error: '不支持的压缩方式：' + method + '（' + rel + '）' };
      if (compSize > MAX_COMPRESSED_BYTES) return { ok: false, error: '条目压缩体积过大：' + rel };
      if (uncompSize > MAX_FILE_BYTES) return { ok: false, error: '条目解压后过大：' + rel };
      total += uncompSize;
      if (total > MAX_TOTAL_BYTES) return { ok: false, error: 'zip 解压总量过大（>' + Math.round(MAX_TOTAL_BYTES / 1024 / 1024) + 'MB）' };

      const dest = resolve(join(root, rel));
      if (!dest.startsWith(root + sep)) return { ok: false, error: '条目越界：' + rel };

      if (buf.readUInt32LE(localOff) !== LOC_SIG) return { ok: false, error: 'zip 条目头损坏：' + rel };
      const lNameLen = buf.readUInt16LE(localOff + 26);
      const lExtraLen = buf.readUInt16LE(localOff + 28);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const comp = buf.subarray(dataStart, dataStart + compSize);
      if (comp.length !== compSize) return { ok: false, error: 'zip 条目数据越界：' + rel };
      let data;
      try {
        data = method === 0 ? Buffer.from(comp) : inflateRawSync(comp);
      } catch (e) {
        return { ok: false, error: '解压失败：' + rel + '（' + (e instanceof Error ? e.message : String(e)) + '）' };
      }
      if (data.length !== uncompSize) return { ok: false, error: '解压大小不符：' + rel };
      if (crc32(data) !== crc) return { ok: false, error: 'CRC 校验失败：' + rel };

      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, data);
      files.push(rel);
    }
    return { ok: true, files, bytes: total };
  } catch (error) {
    return { ok: false, error: 'zip 解析异常：' + (error instanceof Error ? error.message : String(error)) };
  }
}

export default { unzipTo, safeEntryPath };
