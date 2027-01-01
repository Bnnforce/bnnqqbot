/**
 * base/media — 模块可用的「发送与上下文注入」门面
 *
 * 模块装在 Bot/modules 下，不能直接 import 插件的 transport / dsh-llm。
 * 这里把官方能力包成纯函数能力交给模块：
 *   · sendCardMessage / sendOutgoing —— 卡片与正文的官方发送出口
 *   · buildContextMessage / injectContext —— 用 exec.deferContext 把
 *     图片/文本注入模型上下文（需要宿主 createUserMessage）
 *
 * 依赖方向：base → transport / dsh-llm；模块 → base。基础层不 import 任何模块。
 *
 * @module dsh-bnnqqbot/base/media
 */
import { join } from 'node:path';
import { existsSync, readdirSync, mkdirSync, writeFileSync, statSync, unlinkSync } from 'node:fs';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { composeVisionSignal, describeImageWithServices } from '../media/vision-tool.js';
import { isClaudeModel, CLAUDE_BLOCK_MESSAGE } from '../model/claude-guard.js';
import { synthesizeSpeech } from '../media/tts.js';
import { downloadMediaAttachments } from '../transport/attachment.js';
import { sendCardMessage } from '../transport/card-out.js';
import { sendOutgoing } from '../transport/send-out.js';

export { sendCardMessage, sendOutgoing };

/**
 * 从图库目录随机挑一张图（拿不到返回 null）。
 *
 * 图库是用户自己放图的地方（{Bot}/图库，paths.imageRoot）。
 * 抽卡中「一张图」与 /来张图 共用这份通用能力，不归属某个玩法模块。
 *
 * @param {{paths?:object}} deps 基础层 deps
 * @param {Function} [random]
 * @returns {string|null}
 */
export function pickImage(deps, random = Math.random) {
  const dir = deps?.paths?.imageRoot || '';
  if (!dir) return null;
  const exts = /\.(jpe?g|png|webp|gif)$/i;
  if (!existsSync(dir)) return null;
  let files = [];
  try { files = readdirSync(dir).filter((f) => exts.test(f)).sort(); } catch { return null; }
  if (!files.length) return null;
  const i = Math.floor(Math.max(0, Math.min(0.999999, Number(random()) || 0)) * files.length);
  return join(dir, files[i]);
}

/**
 * 构造一条可注入上下文的 user 消息（文本 + 附件图片）。
 *
 * @param {{text?:string, images?:Array<object>, summary?:string, form?:string, sourceKind?:string}} p
 * @returns {object|null}
 */
export function buildContextMessage({ text = '', images = [], summary = 'context', form = 'notice', sourceKind = 'schedule' } = {}) {
  const content = [];
  if (text) content.push({ type: 'text', text: String(text) });
  for (const img of Array.isArray(images) ? images : []) {
    if (img) content.push({ type: 'image', attachment: img });
  }
  if (content.length === 0) return null;
  return createUserMessage({
    content,
    source: { kind: sourceKind, form, summary },
  });
}

/**
 * 把一段文本/图片注入本轮模型上下文（走 exec.deferContext）。
 *
 * @param {object} exec 工具执行上下文
 * @param {{text?:string, images?:Array<object>, summary?:string, form?:string, sourceKind?:string}} p
 * @returns {boolean} 是否注入成功
 */
export function injectContext(exec, p) {
  try {
    if (!exec || typeof exec.deferContext !== 'function') return false;
    const msg = buildContextMessage(p);
    if (!msg) return false;
    exec.deferContext(msg);
    return true;
  } catch { return false; }
}

/**
 * OCR / 识屏：把图片交给已配置的视觉模型，让它只转写文字。
 * @returns {Promise<{ok:boolean, text?:string, error?:string, model?:string, mimeType?:string, bytes?:number}>}
 */
export async function ocrImage(deps, { image = '', prompt = '', signal = undefined } = {}) {
  const src = String(image ?? '').trim();
  if (!src) return { ok: false, error: '缺少图片路径或 URL' };
  const vision = deps?.config?.vision || {};
  if (vision.enabled !== true) {
    return { ok: false, error: '识屏/OCR 未启用：先在配置里打开 vision.enabled 并填 provider/model（模型原生看图优先，不受此项影响）' };
  }
  if (!vision.provider || !vision.model) {
    return { ok: false, error: '识屏/OCR 未配置视觉模型：需填写 vision.provider 与 vision.model；如果当前模型支持图片输入，消息图片已直接附带，无需本工具' };
  }
  if (isClaudeModel(vision.model, vision.provider)) {
    return { ok: false, error: CLAUDE_BLOCK_MESSAGE };
  }
  const ctx = deps?.ctx;
  const llm = ctx?.get?.('llm') ?? null;
  const attachments = ctx?.get?.('attachments') ?? null;
  if (!llm || typeof llm.stream !== 'function' || !attachments || typeof attachments.saveImage !== 'function') {
    return { ok: false, error: '宿主视觉服务未就绪（llm/attachments）' };
  }
  const sig = composeVisionSignal(signal, vision.timeoutMs);
  const ocrPrompt = String(prompt || '').trim() || '只逐行转写图片中的所有文字，保持原有换行与顺序；不要描述画面，不要补充解释。若没有文字，只输出「（无文字）」。';
  try {
    const r = await describeImageWithServices({ llm, attachments, vision, image: src, prompt: ocrPrompt, signal: sig });
    return { ok: true, ...r };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg };
  }
}

/**
 * TTS：把文本合成语音并落盘成 WAV（dataRoot/caches/tts），返回路径供发送层发语音。
 * 有界：只保留最近 20 个文件，超出删最旧。
 */
export async function synthesizeToFile(deps, { text = '', voice = '', signal = undefined } = {}) {
  const dataRoot = String(deps?.dataRoot || deps?.paths?.userData || '');
  if (!dataRoot) return { ok: false, error: '数据根未就绪' };
  const ctx = deps?.ctx;
  const svc = ctx?.get?.('textToSpeech') ?? null;
  if (!svc) return { ok: false, error: '宿主未加载语音合成服务（textToSpeech）' };
  const r = await synthesizeSpeech({ svc, text, voice, signal });
  if (!r.ok) return r;
  const dir = join(dataRoot, 'caches', 'tts');
  try { mkdirSync(dir, { recursive: true }); } catch (e) { return { ok: false, error: '创建语音缓存目录失败：' + (e instanceof Error ? e.message : String(e)) }; }
  const file = join(dir, 'tts-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6) + '.wav');
  try { writeFileSync(file, r.buffer); } catch (e) { return { ok: false, error: '写入语音文件失败：' + (e instanceof Error ? e.message : String(e)) }; }
  try {
    const kept = readdirSync(dir).filter((n) => n.startsWith('tts-') && n.endsWith('.wav')).map((n) => { const f = join(dir, n); let m = 0; try { m = statSync(f).mtimeMs; } catch { m = 0; } return { f, m }; }).sort((a, b) => b.m - a.m);
    for (const old of kept.slice(20)) { try { unlinkSync(old.f); } catch { /* ignore */ } }
  } catch { /* 清理失败不影响已生成文件 */ }
  return { ok: true, path: file, bytes: r.buffer.length, sampleRate: r.sampleRate, providerId: r.providerId, voice: r.voice };
}

/** 下载消息里的图片/视频/文件到本地媒体目录（命令处理里用；返回 [{filename, contentType, localPath}]） */
export async function downloadAttachments(deps, attachments) {
  const media = deps?.config?.media || { enabled: true, maxMB: 20 };
  try { return await downloadMediaAttachments(Array.isArray(attachments) ? attachments : [], { enabled: true, maxMB: 20, ...media }, deps?.logger); }
  catch (e) { if (deps?.logger) deps.logger.warn('[media] 附件下载失败：' + (e instanceof Error ? e.message : String(e))); return []; }
}
export default { sendCardMessage, sendOutgoing, buildContextMessage, injectContext, pickImage, ocrImage, synthesizeToFile, downloadAttachments };
