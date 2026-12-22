import { questionCard, renderSpecialCard } from '../card/special.js';
/**
 * 为「单选、带选项」的问题构建内联键盘；不适用时返回 undefined。
 *
 * 多行多列布局：每行 BUTTONS_PER_ROW 个按钮，减少选项多时的刷屏。
 *
 * button_data 编码 `{"t":"question","q":<问题id>,"i":<选项下标>}`，由分发器解码。
 * `t` 顶层判别字段供 interaction 统一路由；`q` 关联「当前正在问的题」：逐题
 * 推进时旧题按钮在新题发出后被点击，其 q 不等于当前题 id，可被识别并忽略。
 */
export function buildKeyboard(question) {
    const card = questionCard(question, false, true);
    return renderSpecialCard(card).keyboard;
}
/** 把单个问题渲染成 QQ 文本 */
export function formatQuestion(question, requireMentionHint, withButtons) {
    return String(questionCard(question, requireMentionHint, withButtons).body);
}
//# sourceMappingURL=question-renderer.js.map