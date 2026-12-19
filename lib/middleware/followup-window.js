/**
 * middleware/followup-window — 免 @ 追问窗口
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 问题
 *
 * 群里 @ 她一次之后，接下来 2-3 句是连着说的，但每句都得重新 @ ——
 * 很反人类。有了这个窗口，@ 一次就够说完一段对话。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 怎么实现
 *
 * 官方的 `mentionGate` 有个 `isImplicitMention(ctx)` 钩子：
 * 返回 true 就绕过 `requireMentionInGroup` 的检查。
 *
 * 所以只要在「被叫了」的时候开窗，之后窗口内的消息让这个钩子返回 true，
 * 不用自己拦链路，也不会和官方门控打架。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 三条安全边界（防"她在群里自说自话"）
 *
 *   ① 按「群 × 用户」隔离 —— A 开的窗不能被 B 用
 *   ② 轮次上限（默认 2）—— 用完即关，不会无限续期
 *   ③ 时间上限（默认 5 分钟）
 *
 * @module dsh-bnnqqbot/middleware/followup-window
 */
import { diag } from '../transport/diag.js';

/** 默认配置 */
const DEFAULTS = {
  enabled: true,
  windowMin: 5,
  maxTurns: 2,
  /** 窗口内她说了这类收尾话 → 主动关窗（避免一直免 @） */
  closingHints: ['先去忙', '先这样', '回头聊', '不聊了', '拜拜', '晚安'],
};

/** 内存里的窗口：key = `${groupId}|${userId}` */
const windows = new Map();
/**
 * 窗口上限 + 过期清理。
 *
 * 窗口只在「同一个人再次说话」时才会被删；开窗后一直不说话的用户会永久残留。
 * 大群里长跑会慢慢攒成几百上千条 —— 这里在开窗时机会性清理：超过 512 条时，
 * 把已经过期的窗口全部删掉（过期的本来也不会再生效）。
 */
const MAX_WINDOWS = 512;
function sweepExpired(now) {
  // 调用点在 set 之前，所以这里要留一个空位：删到 MAX_WINDOWS - 1，set 后正好 MAX_WINDOWS。
  if (windows.size < MAX_WINDOWS) return;
  for (const [k, win] of windows) {
    if (!win || now - win.openedAt > win.windowMs) windows.delete(k);
  }
  // 同一时刻批量开窗时可能没有「已过期」的窗口 —— 再按插入顺序硬删最旧的，
  // 保证任何时候都不会超过上限（大群里一次性涌入也不会无界）。
  for (const k of windows.keys()) {
    if (windows.size < MAX_WINDOWS) break;
    windows.delete(k);
  }
}

/** 拼 key */
function keyOf(gid, uid) {
  return String(gid || '') + '|' + String(uid || '');
}

/** 取群/人 */
function idsOf(ctx) {
  const msg = ctx?.message ?? {};
  const gid = String(msg.groupOpenid ?? msg.groupId ?? ctx?.replyTarget?.targetId ?? '');
  // 官方消息形状是 `author.id`，没有 `senderId` —— 别自己发明字段
  const uid = String(msg.author?.id ?? '');
  return { gid, uid };
}

/**
 * 判断这条消息是不是在叫她。
 *
 * 只认 @（官方 `ctx.state.mention.wasMentioned`）+ 本群配置的称呼。
 * 昵称匹配靠调用方传 `addressedBy(ctx)`，这里给个默认实现。
 */
function defaultAddressed(ctx) {
  if (ctx?.state?.mention?.wasMentioned === true) return true;
  const content = String(ctx?.message?.content ?? '');
  // 兜底：正文里出现 @bot 的标签
  if (/<@!?[^>]+>|qqbot-at-user/.test(content)) return true;
  return false;
}

/**
 * 创建免@窗口。
 *
 * @param {{logger?:object, config?:object, addressedBy?:Function}} opts
 * @returns {{middleware: Function, isImplicitMention: Function, close: Function}}
 */
export function createFollowupWindow(opts = {}) {
  const logger = opts.logger ?? console;
  const cfg = { ...DEFAULTS, ...(opts.config ?? {}) };
  const addressed = typeof opts.addressedBy === 'function' ? opts.addressedBy : defaultAddressed;

  /** 窗口是否还有效 */
  function alive(win, now) {
    if (!win) return false;
    if (now - win.openedAt > win.windowMs) return false;
    if (win.turns >= win.maxTurns) return false;
    return true;
  }

  /**
   * 中间件：被叫就开（或续）窗口。
   *
   * 必须在 `mentionGate` **之前** 装配，否则门控已经把消息拦了。
   */
  const middleware = async (ctx, next) => {
    try {
      if (cfg.enabled === false) return next();
      const { gid, uid } = idsOf(ctx);
      if (!gid || !uid) return next();
      if (!addressed(ctx)) return next();

      // 被叫了 → 开新窗（或续期）
      sweepExpired(Date.now());
      windows.set(keyOf(gid, uid), {
        openedAt: Date.now(),
        windowMs: Math.max(1, Number(cfg.windowMin) || 5) * 60 * 1000,
        maxTurns: Math.max(0, Number(cfg.maxTurns) || 0),
        turns: 0,
      });
      diag('followup.open', { gid: gid.slice(0, 8), uid: uid.slice(0, 8) });
    }
    catch { /* 开窗失败不影响主链 */ }
    return next();
  };

  /**
   * 给 `mentionGate` 用的钩子：窗口内返回 true（绕过 @ 要求）。
   */
  const isImplicitMention = (ctx) => {
    try {
      if (cfg.enabled === false) return false;
      const { gid, uid } = idsOf(ctx);
      if (!gid || !uid) return false;
      const k = keyOf(gid, uid);
      const win = windows.get(k);
      if (!alive(win, Date.now())) {
        if (win) windows.delete(k);
        return false;
      }
      // 一旦被当作隐含提及，消耗一轮
      win.turns += 1;
      diag('followup.consume', { gid: gid.slice(0, 8), turn: win.turns });
      if (win.turns >= win.maxTurns) windows.delete(k);
      return true;
    }
    catch { return false; }
  };

  /**
   * 只查看窗口是否还开着，**不消耗轮次**（诊断/门控解释用）。
   * 与 isImplicitMention 的区别：那个会消耗一轮，不能拿来做旁路检查。
   */
  const isOpen = (ctx) => {
    try {
      if (cfg.enabled === false) return false;
      const { gid, uid } = idsOf(ctx);
      if (!gid || !uid) return false;
      const win = windows.get(keyOf(gid, uid));
      return alive(win, Date.now());
    } catch { return false; }
  };
  /** 主动关窗（她说了收尾话时用） */
  const close = (gid, uid) => {
    windows.delete(keyOf(gid, uid));
  };

  /** 判断一段文本是不是收尾话 */
  const isClosing = (text) => {
    const t = String(text ?? '');
    return cfg.closingHints.some((h) => t.includes(h));
  };

  return { middleware, isImplicitMention, isOpen, close, isClosing, _windows: windows };
}

/** 当前内存里的免@窗口数（压测/诊断用）。 */
export function followupWindowSize() {
  return windows.size;
}
export default { createFollowupWindow, followupWindowSize };
