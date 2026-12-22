import { approvalCard, renderSpecialCard } from '../card/special.js';
/** 把审批请求渲染成 QQ 文本（委托 card/special，保持旧输出不变） */
export function buildApprovalText(request, command) {
    return String(approvalCard(request, command, '').body);
}
/** 构建审批键盘（委托 card/special，输出与旧实现一致） */
export function buildApprovalKeyboard(nonce) {
    const card = approvalCard({ toolName: '' }, null, nonce);
    return renderSpecialCard(card).keyboard;
}
