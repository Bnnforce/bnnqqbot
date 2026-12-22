/**
 * media/parts — 平台适配器的富媒体消息段构造（纯函数，可单测）
 *
 * 统一部件形状：{ type: 'text'|'image'|'voice'|'video'|'file', text?, path?, name? }
 *   · OneBot11：text/image/record/video/file 段（file:// 绝对路径）
 *   · Telegram：由适配器按 type 调 sendPhoto/sendVoice/sendVideo/sendDocument（multipart）
 */
import { existsSync } from 'node:fs';
import { basename } from 'node:path';

/** 统一部件 → OneBot11 消息段数组（纯函数） */
export function onebotPartsToSegments(parts) {
  const list = Array.isArray(parts) ? parts : [{ type: 'text', text: String(parts ?? '') }];
  const out = [];
  for (const p of list) {
    if (!p) continue;
    if (p.type === 'text') { if (p.text !== undefined && p.text !== '') out.push({ type: 'text', data: { text: String(p.text) } }); continue; }
    const path = String(p.path || '');
    if (!path) continue;
    const file = 'file://' + path;
    if (p.type === 'image') out.push({ type: 'image', data: { file } });
    else if (p.type === 'voice') out.push({ type: 'record', data: { file } });
    else if (p.type === 'video') out.push({ type: 'video', data: { file } });
    else out.push({ type: 'file', data: { file, name: String(p.name || basename(path)) } });
  }
  if (out.length === 0) out.push({ type: 'text', data: { text: '' } });
  return out;
}

/** 统一部件 → 拆分为文本与媒体项（Telegram 按项分别调 API；纯函数） */
export function splitMediaParts(parts) {
  const list = Array.isArray(parts) ? parts : [{ type: 'text', text: String(parts ?? '') }];
  const text = list.filter((p) => p && p.type === 'text').map((p) => String(p.text ?? '')).join('');
  const media = [];
  for (const p of list) {
    if (!p || p.type === 'text') continue;
    const path = String(p.path || '');
    if (!path) continue;
    if (!existsSync(path)) throw new Error('媒体文件不存在：' + path);
    media.push({ type: p.type, path, name: String(p.name || basename(path)) });
  }
  return { text, media };
}

export default { onebotPartsToSegments, splitMediaParts };