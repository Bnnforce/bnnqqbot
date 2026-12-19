/**
 * 共享的媒体文件发送 — 按扩展名分发到 SDK 的四类发送器
 *
 * 单一事实源：qqbot_send_file 工具与交付物投递（present 声明的文件）共用
 * 同一套扩展名分类与路径白名单，行为不会漂移。
 */
import { stat } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { MEDIA_ROOT } from "./media-cleaner.js";
import { resolveAgentCwd, resolveAllowedRoot } from "../shared/dirs.js";
import { withRateLimitRetry } from "../transport/retry.js";
export { resolveAgentCwd };
// 官方 rich-media.md 的格式表：
//   图片 jpg/png/gif/webp/bmp ｜ 视频 **只有 mp4** ｜ 语音 silk/mp3/wav/ogg ｜ 文件任意
// 之前把 mov/avi/mkv/webm 当视频、aac/amr 当语音，平台会直接拒（850019），
// 这些一律退化成普通文件（file_type=4）发送。
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']);
const VIDEO_EXTS = new Set(['.mp4']);
const VOICE_EXTS = new Set(['.silk', '.mp3', '.wav', '.ogg']);
/**
 * 解析路径的真实形态：存在的部分全部 realpath（防目录级符号链接逃逸），
 * 不存在的尾部段保持词法拼接（macOS 的 /var → /private/var 等系统级
 * symlink 前缀因此被正确展开，不会与 root 的真实前缀错位）。
 */
function realishPath(p) {
    try {
        return realpathSync(p);
    }
    catch {
        const abs = resolve(p);
        const segments = abs.split('/').filter(Boolean);
        for (let i = segments.length; i > 0; i -= 1) {
            const prefix = `/${segments.slice(0, i).join('/')}`;
            try {
                return join(realpathSync(prefix), ...segments.slice(i));
            }
            catch {
                continue;
            }
        }
        return abs;
    }
}
/**
 * 判断 filePath 是否位于 root 目录内（含 root 本身）。
 *
 * root 侧 realpath 解析符号链接；file 不存在时按最近存在祖先解析
 * （存在性由调用方 existsSync/stat 兜底，不应把「文件不存在」误报成
 * 「路径不允许」）；root 不存在则该 root 无效。
 */
export function isWithinRoot(filePath, root) {
    let realRoot;
    try {
        realRoot = realpathSync(root);
    }
    catch {
        return false; // root 不可解析（不存在/坏链接）→ 该 root 无效
    }
    const rel = relative(realRoot, realishPath(filePath));
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}
/** 路径白名单校验：restrictPaths 关闭时放行任意路径，否则限定 media + cwd + extraRoots */
export function isPathAllowed(filePath, config, cwd) {
    if (!config.restrictPaths)
        return true;
    const roots = [MEDIA_ROOT, cwd, ...config.extraRoots.map(resolveAllowedRoot)];
    return roots.some((root) => isWithinRoot(filePath, root));
}
/**
 * 按扩展名分类发送一个本地文件
 *
 * 文件不存在、不是普通文件时返回 missing（不抛错，调用方决定降级文案）；
 * 平台发送失败返回 failed。文件名透传给通用文件通道。
 */
export async function sendMediaFile(bot, target, filePath, opts = {}) {
    let size;
    try {
        const info = await stat(filePath);
        if (!info.isFile())
            return { outcome: 'missing' };
        size = info.size;
    }
    catch {
        return { outcome: 'missing' };
    }
    const fileName = opts.fileName ?? basename(filePath);
    const ext = extname(filePath).toLowerCase();
    const source = { localPath: filePath };
    try {
        // 媒体上传同样会撞频控（40034100）；频控是「确定没发出」，退避重试安全。
        const result = await withRateLimitRetry(async () => (ext === '.gif' || IMAGE_EXTS.has(ext)
            ? bot.sendImage(target, source)
            : VIDEO_EXTS.has(ext)
                ? bot.sendVideo(target, source)
                : VOICE_EXTS.has(ext)
                    ? bot.sendVoice(target, source)
                    : bot.sendFile(target, source, { fileName })), { tag: 'media:' + ext });
        return {
            outcome: 'sent',
            size,
            ...(result.upload.file_uuid !== undefined ? { fileUuid: result.upload.file_uuid } : {}),
            ...(result.message?.id !== undefined ? { messageId: result.message.id } : {}),
        };
    }
    catch (err) {
        return { outcome: 'failed', error: err instanceof Error ? err.message : String(err) };
    }
}
//# sourceMappingURL=send-media.js.map