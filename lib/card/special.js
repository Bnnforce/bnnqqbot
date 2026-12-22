/**
 * card/special — 特殊卡片（审批 / 问答）的统一 IR 与 QQ 渲染
 *
 * 之前审批/问答各自拼文本 + 拼 keyboard；现在统一走同一份卡片底座：
 *   · IR：kind='approval'|'question' + 语义按钮（callback: 原始 button_data JSON 不变）
 *   · QQ 渲染输出与旧 approval-renderer/question-renderer 逐字节一致（golden 断言）
 *   · 按钮 data 编码格式不变（button-utils.encodeButtonData），interaction 分发零变化
 */
import { encodeButtonData, buttonLabel, BUTTONS_PER_ROW } from '../features/button-utils.js';

const NL = String.fromCharCode(10);

export function approvalCard(request, command, nonce) {
  const lines = ['🔐 **执行审批**', ''];
  lines.push('🔧 工具: ' + String(request?.toolName ?? ''));
  if (command) {
    lines.push('');
    lines.push('```');
    lines.push(String(command));
    lines.push('```');
  }
  if (request?.reason) {
    lines.push('');
    lines.push('📝 ' + String(request.reason));
  }
  lines.push('');
  lines.push('> 👇 点击下方按钮确认是否允许执行');
  return {
    kind: 'approval',
    title: '🔐 **执行审批**',
    body: lines.join(NL),
    nonce: String(nonce ?? ''),
    buttons: [
      { id: 'approval-allow', label: '✅ 允许一次', visitedLabel: '✓ 已允许', style: 1, callback: true, groupId: 'approval', clickLimit: 1, data: encodeButtonData({ t: 'approval', d: 'allow', n: nonce }) },
      { id: 'approval-deny', label: '❌ 拒绝', visitedLabel: '✓ 已拒绝', style: 0, callback: true, groupId: 'approval', clickLimit: 1, data: encodeButtonData({ t: 'approval', d: 'deny', n: nonce }) },
    ],
    perRow: 2,
  };
}

export function questionCard(question, requireMentionHint, withButtons) {
  const opts = Array.isArray(question?.options) ? question.options : [];
  const multi = question?.multiSelect === true;
  const lines = [];
  if (question?.header) lines.push('**' + String(question.header) + '**');
  lines.push(multi ? String(question?.question ?? '') + '（可多选）' : String(question?.question ?? ''));
  opts.forEach((o, i) => {
    lines.push((i + 1) + '. ' + String(o?.label ?? '') + (o?.description ? ' · ' + String(o.description) : ''));
  });
  if (opts.length > 0) {
    lines.push('');
    const mention = requireMentionHint ? '（需 @机器人）' : '';
    if (withButtons) lines.push('> 👇 点击下方按钮选择，或回复编号' + mention);
    else if (multi) lines.push('> 💡 回复多个编号即可多选（如 1,3）' + mention + '，或直接输入你的想法');
    else lines.push('> 💡 回复编号选择' + mention + '，或直接输入你的想法');
  }
  const buttons = [];
  const single = opts.length > 0 && !multi;
  if (single) {
    for (let i = 0; i < opts.length; i += 1) {
      const o = opts[i];
      buttons.push({ id: 'q-' + question.id + '-opt-' + i, label: buttonLabel(o?.label), visitedLabel: '✓ 已选', style: 1, callback: true, groupId: 'q-' + question.id, clickLimit: 1, data: encodeButtonData({ t: 'question', q: question.id, i: i }) });
    }
  }
  return {
    kind: 'question',
    title: question?.header ? '**' + String(question.header) + '**' : '',
    body: lines.join(NL),
    questionId: String(question?.id ?? ''),
    withButtons: withButtons === true,
    buttons,
    perRow: BUTTONS_PER_ROW,
  };
}

/** 回调按钮（文字/数据/分组与旧 renderer 逐字节一致） */
export function callbackButton(b) {
  return {
    id: b.id,
    render_data: { label: b.label, visited_label: b.visitedLabel ?? b.label, style: b.style === 1 ? 1 : 0 },
    action: {
      type: 1,
      permission: { type: 2 },
      click_limit: b.clickLimit ?? 1,
      data: b.data,
    },
    group_id: b.groupId,
  };
}

/** 自定义键盘（分组卡片）：与旧 buildApprovalKeyboard/buildKeyboard 同构 */
export function specialKeyboard(buttons, perRow = BUTTONS_PER_ROW) {
  const rows = [];
  for (let i = 0; i < buttons.length; i += perRow) rows.push({ buttons: buttons.slice(i, i + perRow).map(callbackButton) });
  return { content: { rows } };
}

/** 渲染特殊卡片 → { text, keyboard }（text 与旧 buildApprovalText / formatQuestion 逐字节一致） */
export function renderSpecialCard(card) {
  const text = String(card?.body ?? '');
  const buttons = Array.isArray(card?.buttons) ? card.buttons : [];
  const keyboard = buttons.length > 0 ? specialKeyboard(buttons, card.perRow || BUTTONS_PER_ROW) : undefined;
  return { text, keyboard };
}

export default { approvalCard, questionCard, callbackButton, specialKeyboard, renderSpecialCard };
