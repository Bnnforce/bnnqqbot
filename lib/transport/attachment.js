/**
 * 富媒体下载 — 将 QQ 图片/视频/file 附件安全下载到本地
 *
 * 下载后仅通过本地绝对路径提示模型，由模型通过 qqbot_describe_image / ffmpeg / tool-fs 等工具自行分析，
 *
 * 下载目录固定为 ~/.dsh-qqbot/media，
 * 文件名用时间戳+随机数防重名，不依赖 agent cwd，便于 qqbot_describe_image / tool-fs 等工具稳定访问。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, extname, join, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import * as dns from 'node:dns';
import { lookup } from 'node:dns/promises';
import { diag } from './diag.js';
import { MEDIA_ROOT } from "../media/media-cleaner.js";
/** 默认富媒体下载大小上限（MB），可被 media.maxMB 覆盖 */
const DEFAULT_MAX_MB = 200;
/** 下载超时（毫秒） */
const DOWNLOAD_TIMEOUT_MS = 120_000;
/** 是否为图片（兼容裸值 'image' 与 MIME 'image/png'） */
export function isImageContentType(contentType) {
    return contentType === 'image' || contentType?.startsWith('image/') === true;
}
/** 是否为视频（兼容裸值 'video' 与 MIME 'video/mp4'） */
export function isVideoContentType(contentType) {
    return contentType === 'video' || contentType?.startsWith('video/') === true;
}
/** 是否为语音（兼容裸值 'voice' 与 MIME 'audio/silk'） */
export function isVoiceContentType(contentType) {
    return contentType === 'voice' || contentType?.startsWith('audio/') === true;
}
/** 归类附件 content_type 为统一类型 */
export function classifyContentType(contentType) {
    if (isImageContentType(contentType))
        return 'image';
    if (isVideoContentType(contentType))
        return 'video';
    if (isVoiceContentType(contentType))
        return 'voice';
    return 'file';
}
/** 处理 `//` 开头的协议相对 URL（补 https:） */
function normalizeUrl(url) {
    return url.startsWith('//') ? `https:${url}` : url;
}
/** 文件名净化：去路径、移除非法字符（保留中文等 Unicode 字符），防止路径穿越 */
function sanitizeFilename(name) {
    const base = basename(name.replace(/\\/g, '/'));
    // 仅替换文件系统非法字符（Windows 保留字符 + 控制字符），保留中文/空格等
    // normalize NFC：统一 Unicode 规范化，避免 macOS(NFD) 与 Linux/Windows(NFC) 存储差异导致路径对不上
    const safe = base
        .replace(/[<>:"|?*\x00-\x1f]/g, '_')
        .trim()
        .normalize('NFC');
    return safe || 'attachment';
}
/** 统一路径分隔符为 `/`（POSIX），Node fs 在 Windows 也接受正斜杠，保证注入路径跨平台一致 */
function toPosixPath(p) {
    return p.split(sep).join('/');
}
/** 防重名：文件名 + 时间戳 + 随机数 */
function uniqueFilename(name) {
    const base = sanitizeFilename(name);
    const ext = extname(base);
    const stem = basename(base, ext);
    const rand = randomBytes(4).toString('hex');
    return `${stem}_${Date.now()}_${rand}${ext}`;
}
/**
 * 按魔数（magic bytes）识别图片真实扩展名，无法识别返回 undefined。
 *
 * 纯函数、零 I/O：QQ 网关的 content_type 统一标 image/png 不可信，只有文件头
 * 可靠。每个分支都带长度守卫，短于所需字节的 buffer 直接落到末尾 undefined。
 */
export function imageExtension(buf) {
    if (buf.length >= 6) {
        const head = buf.subarray(0, 6).toString('latin1');
        if (head === 'GIF87a' || head === 'GIF89a')
            return '.gif';
    }
    if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
        return '.png';
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
        return '.jpg';
    if (buf.length >= 12
        && buf.subarray(0, 4).toString('latin1') === 'RIFF'
        && buf.subarray(8, 12).toString('latin1') === 'WEBP')
        return '.webp';
    if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d)
        return '.bmp';
    return undefined;
}
/**
 * 按图片真实格式修正路径扩展名，保留文件名主体（纯函数）。
 * 未识别 / 已一致 / jpg≈jpeg 时原样返回，避免无意义改名。
 */
export function correctImageExt(path, buf) {
    const realExt = imageExtension(buf);
    const ext = extname(path);
    const declaredExt = ext.toLowerCase();
    if (!realExt || declaredExt === realExt || (realExt === '.jpg' && declaredExt === '.jpeg'))
        return path;
    return `${path.slice(0, path.length - ext.length)}${realExt}`;
}
/** 字节数格式化 */
function formatSize(bytes) {
    if (bytes >= 1024 * 1024)
        return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
    if (bytes >= 1024)
        return `${(bytes / 1024).toFixed(1)}KB`;
    return `${bytes}B`;
}
// ── SSRF 防护：阻断解析到私有/保留地址的下载 ──
const PRIVATE_RANGES = [
    [0x0a000000n, 8], // 10.0.0.0/8
    [0xac100000n, 12], // 172.16.0.0/12
    [0xc0a80000n, 16], // 192.168.0.0/16
    [0x7f000000n, 8], // 127.0.0.0/8
    [0xa9fe0000n, 16], // 169.254.0.0/16
    [0xe0000000n, 4], // 224.0.0.0/4 (multicast)
];
function ipToBigInt(ip) {
    return ip.split('.').reduce((acc, octet) => (acc << 8n) | BigInt(Number(octet)), 0n);
}
function isPrivateIP(ip) {
    const val = ipToBigInt(ip);
    return PRIVATE_RANGES.some(([mask, prefix]) => (val >> (32n - BigInt(prefix))) === (mask >> (32n - BigInt(prefix))));
}
/**
 * 判断解析出的地址是否私有/保留段（IPv4 + IPv6 都拦，SSRF 防护）。
 * 导出供自检直接验证边界。
 */
export function isPrivateAddress(addr) {
    const s = String(addr || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
    if (!s) return true;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return isPrivateIP(s);
    if (s.includes(':')) {
        if (s === '::' || s === '::1') return true;
        const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
        if (mapped) return isPrivateIP(mapped[1]);
        const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s);
        if (hexMapped) {
            const hi = parseInt(hexMapped[1], 16); const lo = parseInt(hexMapped[2], 16);
            return isPrivateIP([hi >> 8, hi & 255, lo >> 8, lo & 255].join('.'));
        }
        const first = parseInt(s.split(':')[0] || '0', 16);
        if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 唯一本地
        if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 链路本地
        if ((first & 0xff00) === 0xff00) return true; // ff00::/8 组播
        return false;
    }
    return true;
}
/**
 * 解析 hostname 并阻断指向私有/内网地址的 URL（SSRF 防护）。
 * 优先 dns.promises.lookup（走系统 getaddrinfo）：Android/Termux 上 c-ares 的 resolve4 会
 * ECONNREFUSED（queryA），曾导致所有 QQ 图片/文件下载静默失败、入站图片拿不到本地文件、
 * 模型只能看到 URL 文本 → 退化成调 ocr_image。lookup 失败再退回 resolve4 兜底。
 */
async function assertSafeHostname(hostname) {
    let addrs = [];
    try { addrs = await lookup(hostname, { all: true, family: 0 }); } catch { addrs = []; }
    if (!Array.isArray(addrs) || addrs.length === 0) {
        try { addrs = (await dns.promises.resolve4(hostname)).map((address) => ({ address })); } catch { addrs = []; }
    }
    const list = addrs.map((a) => (typeof a === 'string' ? a : a.address)).filter(Boolean);
    if (list.length === 0)
        throw new Error(`DNS resolution failed: ${hostname}`);
    for (const addr of list) {
        if (isPrivateAddress(addr))
            throw new Error(`SSRF blocked: ${hostname} resolves to private IP ${addr}`);
    }
}
/** 安全下载：仅 HTTPS + SSRF 防护 + 大小上限 + 超时，返回字节 Buffer（不落盘） */
async function download(url, maxBytes, timeoutMs = DOWNLOAD_TIMEOUT_MS) {
    const parsed = new URL(normalizeUrl(url));
    if (parsed.protocol !== 'https:') {
        throw new Error(`Only HTTPS allowed: ${parsed.protocol}`);
    }
    await assertSafeHostname(parsed.hostname);
    const resp = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!resp.ok)
        throw new Error(`HTTP ${resp.status}`);
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > maxBytes) {
        throw new Error(`Download exceeds ${Math.floor(maxBytes / 1024 / 1024)}MB`);
    }
    return buf;
}
/**
 * 下载消息中的富媒体附件（image/video/file）到本地
 *
 * 下载目录固定为 ~/.dsh-qqbot/media，文件名用时间戳+随机数防重名。
 * 下载失败不阻断（由调用方回退描述）。
 */
export async function downloadMediaAttachments(attachments, media, logger) {
    if (!media.enabled)
        return [];
    const targets = (attachments ?? []).filter(a => classifyContentType(a.content_type) !== 'voice' && a.url);
    if (targets.length === 0)
        return [];
    mkdirSync(MEDIA_ROOT, { recursive: true });
    const maxBytes = (media.maxMB ?? DEFAULT_MAX_MB) * 1024 * 1024;
    // L10：多个附件限并发下载（原来串行 await，多图消息延迟翻倍）；默认 2，可配 1-4。
    // 结果按 targets 原顺序返回（Promise.all 保序），失败/超限项照旧跳过。
    const CONCURRENCY = Math.min(4, Math.max(1, Number(media.downloadConcurrency) || 2));
    const timeoutMs = Number(media.downloadTimeoutMs) || DOWNLOAD_TIMEOUT_MS;
    const slots = new Array(targets.length).fill(null);
    let cursor = 0;
    const worker = async () => {
        while (true) {
            const i = cursor;
            cursor += 1;
            if (i >= targets.length) return;
            const att = targets[i];
            const contentType = classifyContentType(att.content_type);
            const destPath = toPosixPath(join(MEDIA_ROOT, uniqueFilename(att.filename)));
            if (att.size > maxBytes) {
                logger.debug(`im-qqbot: skip download (${att.size}B too large): ${att.filename}`);
                try { diag('media.download-skip', { filename: att.filename, size: att.size, reason: 'too-large' }); } catch { /* ignore */ }
                continue; // 超限不下载，由 buildDynamicCtx 回退为描述
            }
            let buf;
            try {
                buf = await download(att.url, maxBytes, timeoutMs);
            }
            catch (err) {
                const emsg = err instanceof Error ? err.message : String(err);
                logger.warn(`im-qqbot: download failed: ${att.filename} — ${emsg}`);
                try { diag('media.download-fail', { filename: att.filename, kind: contentType, error: emsg.slice(0, 160) }); } catch { /* ignore */ }
                continue; // 下载失败不加入结果，由 buildDynamicCtx 回退为描述
            }
            // 图片按真实格式校正扩展名（QQ 的 content_type 不可信），落盘到最终路径
            const localPath = contentType === 'image' ? toPosixPath(correctImageExt(destPath, buf)) : destPath;
            writeFileSync(localPath, buf);
            logger.debug(`im-qqbot: attachment downloaded: ${att.filename} (${formatSize(buf.length)}) → ${localPath}`);
            try { diag('media.downloaded', { filename: att.filename, kind: contentType, bytes: buf.length }); } catch { /* ignore */ }
            slots[i] = { filename: att.filename, contentType, localPath };
        }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, () => worker()));
    return slots.filter(Boolean);
}
//# sourceMappingURL=attachment.js.map