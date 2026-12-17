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
 * 分工：
 *   · **什么时候该回** —— 优先由人格规则（{人格}/规则/*.md）决定，那里通常写得更细
 *   · **怎么表达不回** —— 本模块提供哨兵，这是可执行的出口；光靠提示词模型会忍不住回
 *
 * @param {'all'|'mention'|'smart'} gate
 * @param {boolean} [hasPersonaRules] 人格规则里是否已经有开口判定
 * @returns {string}
 */
export function buildRulesText(gate = 'all', hasPersonaRules = false, rules) {
  let text;
  if (gate !== 'smart') {
    text = RULES_TEXT;
  } else if (hasPersonaRules) {
    // 有人格规则：它已经写了「该不该开口」，我们只补哨兵用法，避免两套规则打架
    text = RULES_TEXT + '\n' + SILENCE_HINT;
  } else {
    // 没人格规则：给一套最小判定 + 哨兵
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
