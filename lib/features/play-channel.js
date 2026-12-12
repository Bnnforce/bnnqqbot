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
    if (!raw) return false;
    let button;
    try { button = decodeButtonData(raw); } catch { return false; }
    if (!button || button.t !== 'play') return false;

    const actionId = String(button.a || '');
    const base = this.getBase ? this.getBase() : null;
    const fn = base && base.play && base.play.actionOf ? base.play.actionOf(actionId) : null;
    if (!fn) {
      this.logger?.warn?.('im-qqbot: 玩法按钮动作不存在 a=' + actionId);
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
    void Promise.resolve()
      .then(() => fn(ctx, button))
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        this.logger?.warn?.('im-qqbot: 玩法按钮执行失败 a=' + actionId + '：' + message);
      });

    return true;
  }
}