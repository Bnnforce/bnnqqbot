/**
 * middleware/bilibili-link — 识别群里的 B 站链接
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 为什么需要
 *
 * 群友发个 B 站链接，她得**知道有人发了视频**，才可能去查（或接话）。
 * 否则链接在正文里只是个 URL，模型不会主动处理。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 为什么只打标记不抓取
 *
 * 入站是**热路径**（每条消息都过）。官方契约明确：入站不发消息、不打接口、
 * 不做长任务。所以这里只做一件事：识别到链接 → 在 state 上打个标记 → 立即放行。
 *
 * 真正的抓取（如果要做）在工具层，由她自己调。
 *
 * @module dsh-bnnqqbot/middleware/bilibili-link
 */

/** BV 号 / av 号 / 短链 */
const BV_RE = /(BV[0-9A-Za-z]{10})/;
const AV_RE = /\bav(\d+)\b/i;
const SHORT_RE = /(?:b23\.tv|bili2233\.cn)\/([0-9A-Za-z]{6,10})/i;

/**
 * 从文本里解析 B 站链接。
 *
 * 只认带域名的写法 —— 群友聊个裸 BV 号不该触发。
 *
 * @param {string} text
 * @returns {{type:'bv'|'av'|'short', id:string, raw:string}|null}
 */
export function findLink(text) {
  const t = String(text ?? '');
  if (!/bilibili\.com|b23\.tv|bili2233\.cn/i.test(t)) return null;

  const bv = BV_RE.exec(t);
  if (bv) return { type: 'bv', id: bv[1], raw: bv[0] };

  const av = AV_RE.exec(t);
  if (av) return { type: 'av', id: av[1], raw: av[0] };

  const short = SHORT_RE.exec(t);
  if (short) return { type: 'short', id: short[1], raw: short[0] };

  return null;
}

/**
 * 中间件：识别链接 → 写 `ctx.state.bilibili` → 放行。
 *
 * 下游（工具层 / prompt 组装）可以读 `ctx.state.bilibili` 决定要不要处理。
 */
export function bilibiliLink() {
  return async (ctx, next) => {
    try {
      const text = String(ctx?.message?.content ?? '');
      const link = findLink(text);
      if (link) {
        if (!ctx.state || typeof ctx.state !== 'object') ctx.state = {};
        ctx.state.bilibili = link;
      }
    }
    catch { /* 识别失败不影响主链 */ }
    return next();
  };
}

export default { bilibiliLink, findLink };
