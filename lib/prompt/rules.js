import { buildGatePrompt } from '../rules/engine.js';
/** 固定通道声明 + 回复判定规则。 */
export const RULES_SECTION_NAME = 'qqbot:rules';
export const RULES_ORDER = 400;

/** 官方导出保留：纯通道声明（不判定时用这个）。 */
export const RULES_TEXT = '你正在 QQ 聊天中与用户对话。';

/** 模型决定不回复时输出的唯一标记（发送层据此丢弃整条回复）。 */
export const NO_REPLY_MARKER = '[[NOREPLY]]';

/** 沉默出口的说明（只要 smart 模式就追加） */
const SILENCE_HINT = [
  '',
  '## 沉默怎么说',
  '',
  '如果你判断这条不该回，**只输出 `' + NO_REPLY_MARKER + '` 这一串**，',
  '不要有任何别的文字、解释或标点。系统看到这个标记就不会发出去。',
].join('\n');

/**
 * 回复判定规则。
 *
 * 分工（2026-12-21 统一）：规则不再写在手写规则 md 里 ——
 *   · **什么时候该回** —— 由确定性预筛（@ / 名字 / 追问窗口 / 引用）+ 本段判定负责；
 *   · **怎么表达不回** —— 本模块提供哨兵（可执行的出口）；光靠提示词模型会忍不住回；
 *   · **能不能做** —— 代码门禁（buildGatePrompt 与门禁同源）。
 * 保留 hasPersonaRules 参数只为调用方兼容，不再改变输出（旧调用方仍传 true）。
 *
 * @param {'all'|'mention'|'smart'} gate
 * @param {boolean} [_hasPersonaRules] 已废弃：保留签名兼容，不再影响输出
 * @returns {string}
 */
export function buildRulesText(gate = 'all', _hasPersonaRules = false, rules) {
  let text;
  if (gate !== 'smart') {
    text = RULES_TEXT;
  } else {
    // smart：确定性预筛已把「@ / 叫名字 / 追问窗口 / 引用」之外的消息拦下；
    // 到这里的是被叫到的消息，仍需你判断「要不要接」——给最小判定 + 哨兵。
    text = [
      RULES_TEXT,
      '',
      '## 什么时候该回复',
      '',
      '群里每一条消息都会送到你这里，但**不是每条都该回**。',
      '',
      '**必须回复**：有人 @ 你、叫你的名字、问你问题、接你的话往下说。',
      '',
      '**不要回复**：群友之间聊自己的事、别人的对话已聊完、只是「哈哈」「+1」、同一话题刚回过、调侃玩梗但没叫你。',
      '',
      '拿不准时**倾向于不回复**。',
      SILENCE_HINT,
    ].join('\n');
  }
  // 门禁摘要：与代码门禁同源（lib/rules/engine.js）。规则 Tab 关掉注入时为空串。
  const gatePrompt = buildGatePrompt(rules);
  return gatePrompt ? text + '\n\n' + gatePrompt : text;
}
