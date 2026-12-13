/** QQ 按钮 label 有长度限制，超长截断（正文保留完整文本；多列布局下阈值更短） */
export const BUTTON_LABEL_MAX = 10;
/** 单选按钮每行个数（多列布局，减少选项多时的刷屏） */
export const BUTTONS_PER_ROW = 2;
/** 截断按钮 label，超长补省略号 */
export function buttonLabel(text) {
    const s = String(text ?? '').trim();
    return s.length > BUTTON_LABEL_MAX ? s.slice(0, BUTTON_LABEL_MAX - 1) + '…' : s;
}
/** 编码 button_data（JSON 字符串） */
export function encodeButtonData(data) {
    return JSON.stringify(data);
}
/**
 * 解码 button_data。
 *
 * t 取值：
 *   question / approval —— 官方问答与审批通道
 *   play                —— 已注册的玩法动作（猜拳出拳之类）
 *   cmd                 —— 直接执行一条模块命令（{ t:'cmd', c:'/签到' }）
 *
 * cmd 这条是为了让群里点按钮**立刻有反应**：type 2 指令按钮的
 * enter:true 只在单聊生效，群聊里点了只是把命令插进输入框。
 */
export function decodeButtonData(raw) {
    try {
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object')
            return undefined;
        if (parsed.t === 'question' || parsed.t === 'approval' || parsed.t === 'play') {
            return parsed;
        }
        if (parsed.t === 'cmd' && typeof parsed.c === 'string' && parsed.c.trim()) {
            return parsed;
        }
    }
    catch {
        // fall through
    }
    return undefined;
}
//# sourceMappingURL=button-utils.js.map