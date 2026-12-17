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
import { existsSync, readdirSync } from 'node:fs';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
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

export default { sendCardMessage, sendOutgoing, buildContextMessage, injectContext, pickImage };
