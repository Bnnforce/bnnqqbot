/**
 * base/play/card — 兼容转导出（唯一实现已迁到 lib/card/）
 *
 * 旧调用方（模块 ctx.base.play.sendCard / check 断言）保持可用；
 * 新代码请直接用 lib/card/send.js 的 sendCard（同一实现，带统一 IR + 能力协商）。
 */
export { LABEL_MAX, label, cmdButton, navButton, playKeyboard, playMarkdown } from '../../card/render/qq.js';
export { sendCard as sendPlayCard } from '../../card/send.js';

import { sendCard as _sendCard } from '../../card/send.js';
export default { sendPlayCard: _sendCard };
