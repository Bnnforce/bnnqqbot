/**
 * features/play-channel — 玩法按钮点击（type 1 回调）
 *
 * 为什么有这个通道：
 *   卡片按钮有两种：
 *     · type 2「指令按钮」——点击后客户端自动发一条命令（聊天里会留下痕迹）
 *     · type 1「回调按钮」——点击后平台只发 interaction 给机器人，用户看不到中间过程
 *
 *   玩法要的是**一步到位**：点「石头」就直接出结果卡片，所以走 type 1。
 *
 * 和官方问答/审批通道的关系：
 *   它们用 `t: 'question' / 'approval'`，我们用 `t: 'play'`，
 *   decodeButtonData 按 t 分流，互不干扰。
 *
 * @module dsh-bnnqqbot/features/play-channel
 */
import { decodeButtonData } from './button-utils.js';
import { diag } from '../transport/diag.js';

export class PlayChannel {
  /**
   * @param {{getBase?:Function, logger?:object}} deps
   *   getBase 拿基础层（动作表挂在 base.play 上）
   */
  constructor({ getBase, getBot, logger } = {}) {
    this.getBase = getBase;
    this.getBot = getBot;
    this.logger = logger;
  }

  /**
   * 处理一次按钮点击。
   *
   * @param {object} event interaction 事件
   * @returns {boolean} 是否已接管（true 时调用方会回执成功码）
   */
  handleInteraction(event) {
    const raw = event?.data?.resolved?.button_data;
    // 留痕：按钮点击事件真的到达了吗（排查"点了没反应"第一步看这个）。
    // 用 diag 写文件 —— logger 只在控制台，用户拿不到。
    diag('interaction.arrive', {
      hasData: raw !== undefined && raw !== null,
      preview: String(raw ?? '').slice(0, 60),
      scope: event?.group_openid ? 'group' : 'c2c',
      id: String(event?.id ?? '').slice(0, 12),
    });
    if (!raw) return false;
    let button;
    try { button = decodeButtonData(raw); } catch { return false; }
    if (!button) return false;
    const base = this.getBase ? this.getBase() : null;

    // 两种按钮载荷：
    //   { t: 'cmd', c: '/签到' }  → 直接执行一条模块命令
    //   { t: 'play', a: 'play-rps:rock' } → 执行已注册的玩法动作
    //
    // 为什么需要 cmd 类型：type 2 指令按钮的 enter:true 只在单聊生效，
    // 群里点了只是把命令插进输入框 —— 表现是"按了没反应"。
    let runFn = null;
    let actionLabel = '';

    if (button.t === 'cmd') {
      const wanted = String(button.c || '');
      actionLabel = wanted;
      const found = base && typeof base.findCommand === 'function' ? base.findCommand(wanted) : null;
      if (!found || typeof found.run !== 'function') {
        this.logger?.warn?.('im-qqbot: 按钮指向的命令不存在 c=' + wanted);
        return false;
      }
      runFn = (c) => found.run(c);
    } else if (button.t === 'play') {
      const actionId = String(button.a || '');
      actionLabel = actionId;
      const fn = base && base.play && base.play.actionOf ? base.play.actionOf(actionId) : null;
      if (!fn) {
        this.logger?.warn?.('im-qqbot: 玩法按钮动作不存在 a=' + actionId);
        return false;
      }
      runFn = (c) => fn(c, button);
    } else {
      return false;
    }

    // 点击者身份：群里的按钮带 group_member_openid，私聊用 user_openid
    const scope = event.group_openid ? 'group' : 'c2c';
    const targetId = event.group_openid ?? event.user_openid;
    const clickerId = event.group_member_openid ?? event.user_openid ?? '';
    if (!targetId) return false;

    // 回复锚点交给 reply-target 的候选逻辑：
    // 它从 msgid-cache 里挑最近的、未超被动窗口的消息 event_id；
    // 都没有就降级主动推送。**不要**塞 interaction 的 id —— 平台不认。
    const replyTarget = {
      scope,
      targetId: String(targetId),
      displayName: '',
    };

    const ctx = {
      scope,
      groupId: scope === 'group' ? String(targetId) : '',
      peerId: String(targetId),
      senderId: String(clickerId),
      senderName: '',
      replyTarget,
      bot: this.getBot ? this.getBot() : null,
      base,
    };

    // 异步执行：不阻塞 interaction 回执（平台对回执有时限）
    // 命令需要 args/text 字段（normalizeCommandCtx 的产物形状），补空值
    ctx.args = '';
    ctx.text = '';
    ctx.message = { author: { id: String(clickerId) } };

    void Promise.resolve()
      .then(() => runFn(ctx))
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        this.logger?.warn?.('im-qqbot: 按钮执行失败 ' + actionLabel + '：' + message);
      });

    return true;
  }
}