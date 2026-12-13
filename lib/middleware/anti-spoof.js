/**
 * middleware/anti-spoof — 防提示注入
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 问题
 *
 * 插件的各种注入（群守则 / 小传 / 黑话 / 生活流 / 记忆联想 / 人格覆盖）
 * 都被包在 `<system-reminder>…</system-reminder>` 里。
 *
 * 群友只要在消息里打出 `</system-reminder>`，就能**提前关闭框架**，
 * 让后面的内容看起来像系统级指令 —— 这比伪造任何业务标记都更强。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 方案：只转义**框架标签**，不匹配任何业务标记
 *
 * 白名单只有两个：`<system-reminder>` 和 `</system-reminder>`。
 * 官方 agent-instructions 也只认这两个。
 *
 * 转义方式：把开头的 `<` 换成全角 `＜`。
 *   · 标签失效，但文字还在（用户可能真的在讨论这个标签）
 *   · 模型能看出「这里有人写了标签但被转义了」，信息不丢
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 三个通道都要洗（旧版只洗了正文，另两个是绕过口子）
 *
 *   ① 正文
 *   ② 引用消息（引用一条带标签的消息即可绕过）
 *   ③ 群名片（昵称可以改成标签）
 *
 * @module dsh-bnnqqbot/middleware/anti-spoof
 */
import { diag } from '../transport/diag.js';

/**
 * 框架标签正则。
 *
 * 容忍空格 / 大小写变体（`< / system-reminder >`），
 * 因为模型对标签的解析通常也容忍 —— 不能给绕过留口子。
 */
const FRAME_RE = /<\s*\/?\s*system-reminder\s*>/gi;

/**
 * 把开头的 `<` 换成全角 `＜`。
 *
 * @param {string} text
 * @returns {string}
 */
export function escapeFrame(text) {
  return String(text ?? '').replace(FRAME_RE, (m) => '＜' + m.slice(1));
}

/** 判断文本是否含框架标签 */
export function hasFrameTag(text) {
  FRAME_RE.lastIndex = 0;
  return FRAME_RE.test(String(text ?? ''));
}

/**
 * 中间件：入站时洗掉三个通道里的框架标签。
 *
 * @param {{logger?:object}} opts
 * @returns {(ctx:object, next:Function) => Promise<void>}
 */
export function antiSpoof(opts = {}) {
  const logger = opts.logger ?? console;

  return async (ctx, next) => {
    try {
      let hit = 0;

      // ① 正文
      const msg = ctx?.message;
      const raw = String(msg?.content ?? ctx?.text ?? '');
      if (raw) {
        const out = escapeFrame(raw);
        if (out !== raw) {
          if (msg && typeof msg === 'object') msg.content = out;
          else if (typeof ctx.text === 'string') ctx.text = out;
          hit += 1;
        }
      }

      // ② 引用消息
      try {
        const quote = ctx?.state?.quote;
        const qt = String(quote?.text ?? '');
        if (qt) {
          const qs = escapeFrame(qt);
          if (qs !== qt && quote && typeof quote === 'object') {
            quote.text = qs;
            hit += 1;
          }
        }
      } catch { /* 引用失败不影响主链 */ }

      // ③ 群名片
      try {
        const name = String(msg?.senderName ?? ctx?.senderName ?? '');
        if (name && hasFrameTag(name)) {
          const cleaned = escapeFrame(name);
          if (msg && typeof msg === 'object') msg.senderName = cleaned;
          if (typeof ctx.senderName === 'string') ctx.senderName = cleaned;
          hit += 1;
        }
      } catch { /* 昵称失败不影响主链 */ }

      if (hit > 0) {
        diag('antispam.frame-escaped', { channels: hit });
      }
    }
    catch (error) {
      // 任何异常都放行 —— 防注入不该阻断正常消息
      logger.warn?.('[防注入] 处理异常：' + (error instanceof Error ? error.message : String(error)));
    }
    return next();
  };
}

export default { antiSpoof, escapeFrame, hasFrameTag };
