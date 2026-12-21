/**
 * base/play/card — 玩法卡片（官方 markdown + 按钮）
 *
 * 官方能力（不自己造）：
 *   · 卡片  = `bot.sendMarkdown(target, md, { keyboard })` 的 keyboard 参数
 *   · 按钮  = `{ content: { rows: [{ buttons: [...] }] } }`
 *   · 按钮动作三种：
 *       type 0 —— 跳转链接（data = URL）
 *       type 1 —— 回调（data 透传给机器人，走 bot.on('interaction')）
 *       type 2 —— **指令**（点击直接发送 data 作为消息，等价用户手打）
 *
 * 玩法用 **type 2**：按钮 data 直接写成 `/猜拳 石头` 这种命令，
 * 点击 = 发命令，走正常 slash 流程 —— 不需要额外的通道层，也不会和
 * 官方的问答/审批按钮（type 1）抢 `interaction` 事件。
 *
 * @module dsh-bnnqqbot/base/play/card
 */
import { sendOutgoing } from '../../transport/send-out.js';

/** 按钮 label 长度上限（官方限制） */
export const LABEL_MAX = 10;

/**
 * 截断按钮文字。
 *
 * @param {string} text
 * @returns {string}
 */
export function label(text) {
  const s = String(text ?? '').trim();
  return s.length > LABEL_MAX ? s.slice(0, LABEL_MAX - 1) + '…' : s;
}

/**
 * 造一个指令按钮（type 2）。
 *
 * @param {{text:string, cmd:string, style?:number}} p
 *   text  按钮显示文字
 *   cmd   点击后发送的指令（如 '/猜拳 石头'）
 *   style 1=主按钮（蓝） 0=次按钮（灰）
 * @returns {object}
 */
export function cmdButton({ text, action, cmd, style = 0 } = {}) {
  // action 优先；兼容旧写法（传 cmd 就当动作 id）
  const act = String(action ?? cmd ?? '').trim();
  const id = 'play-' + act.replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '-').slice(0, 24);
  // 两种回调：
  //   'cmd:/签到' → 点击直接把这条斜杠命令执行掉（群里也能点，不用手动发送）
  //   其它        → 当作已注册的玩 play action id
  const isCmd = act.startsWith('cmd:');
  const payload = isCmd ? { t: 'cmd', c: act.slice(4).trim() } : { t: 'play', a: act };
  return {
    id,
    render_data: { label: label(text), visited_label: label(text), style: style === 1 ? 1 : 0 },
    action: {
      // type 1 = 回调按钮：点击只发 interaction 给机器人，
      // 客户端不会自动发消息。
      //
      // 为什么不用 type 2（指令按钮）：它的 enter:true 只在**单聊**生效，
      // 群聊里点了只是把命令插进输入框，用户还得自己点发送 ——
      // 表现就是「按了没反应」。
      type: 1,
      permission: { type: 2 },
      data: JSON.stringify(payload),
      // 官方标注为**必填**：客户端不支持该 action 时弹出的 toast 文案
      unsupport_tips: '当前版本不支持这个操作，请升级 QQ',
      // click_limit 官方已弃用（trans/msg-btn.md），不再发送
    },
  };
}

/**
 * 造一个导航按钮（type 2 指令）。
 *
 * 纯跳转用它更合适：点「看积分」本来就等于发 `/积分`，
 * 用指令按钮不需要额外动作注册。
 *
 * @param {{text:string, cmd:string, style?:number}} p
 */
export function navButton({ text, cmd, style = 0 } = {}) {
  const id = 'nav-' + String(cmd || '').replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '-').slice(0, 24);
  return {
    id,
    render_data: { label: label(text), visited_label: label(text), style: style === 1 ? 1 : 0 },
    action: {
      type: 2,                 // 指令按钮
      permission: { type: 2 },
      data: String(cmd || ''),
      // 官方默认 false = 只把命令插入输入框，用户还得自己点发送。
      // 设 true 才是「点一下就发出去」。这是用户明确要求的体验。
      enter: true,
      // 引用本消息（让回复挂在这个卡片下面，上下文不乱）
      reply: true,
      unsupport_tips: '当前版本不支持这个操作，请升级 QQ',
      // click_limit 官方已弃用，不发
    },
    // group_id 只在 action.type=1（回调）时有效，指令按钮不传
  };
}

/**
 * 把人读的按钮列表排成多列。
 *
 * @param {Array<{text:string, cmd:string, style?:number}>} buttons
 * @param {number} [perRow] 每行几个
 * @returns {object} keyboard
 */
export function playKeyboard(buttons = [], perRow = 2) {
  const rows = [];
  const cols = Math.max(1, Math.min(5, Number(perRow) || 2));
  for (let i = 0; i < buttons.length; i += cols) {
    rows.push({
      buttons: buttons.slice(i, i + cols).map((b) => (b.action ? cmdButton(b) : navButton(b))),
    });
  }
  return { content: { rows } };
}

/**
 * 造玩法卡片正文（markdown）。
 *
 * @param {{title?:string, body?:string, footer?:string}} p
 * @returns {string}
 */
export function playMarkdown({ title, body, footer } = {}) {
  // 玩法卡片统一版式（所有玩法模块共用）：
  //   ### <emoji> <标题>
  //   （空行）
  //   <正文：首行加粗主结果，细节行用「 · 」分隔>
  //   （空行）
  //   > <底部提示：一句话玩法规则/下一步>
  // 正文与 footer 都 trim，避免调用方多写空行导致卡片里出现大段空白。
  const lines = [];
  const t = String(title ?? '').trim();
  const b = String(body ?? '').trim();
  const f = String(footer ?? '').trim();
  if (t) lines.push('### ' + t);
  if (b) lines.push('', b);
  if (f) lines.push('', '> ' + f);
  return lines.join('\n');
}

/**
 * 发一张玩法卡片。
 *
 * 命令 handler 里用：`await sendPlayCard(cmdCtx, {...})`。
 * 返回后 handler 应 `return { kind: 'noop' }`，避免官方再用纯文本发一遍。
 *
 * @param {{bot:object, replyTarget:object}} cmdCtx 归一化后的命令 ctx
 * @param {{title?:string, body?:string, footer?:string, buttons?:Array}} card
 * @returns {Promise<{ok:boolean, error?:string}>}
 */
export async function sendPlayCard(cmdCtx, card = {}) {
  const bot = cmdCtx?.bot;
  const target = cmdCtx?.replyTarget;
  if (!bot || !target) return { ok: false, error: '没有可用的发送上下文' };
  const md = playMarkdown(card);
  const buttons = Array.isArray(card.buttons) ? card.buttons : [];
  const keyboard = buttons.length > 0 ? playKeyboard(buttons, card.perRow) : undefined;
  try {
    // 走统一出口（transport/send-out）：
    //   · 有 keyboard 时它内部用 sendMarkdown（唯一能透传按钮的官方方法）
    //   · noSplit=true —— 卡片整条发，分条会让每条都带一遍按钮
    const r = await sendOutgoing({
      bot,
      target,
      text: md,
      config: card.config || {},
      tag: 'play-card',
      keyboard,
      noSplit: true,
    });
    if (r && r.error) return { ok: false, error: r.error };
    return { ok: true };
  }
  catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
