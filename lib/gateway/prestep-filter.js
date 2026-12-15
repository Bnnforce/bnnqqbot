/**
 * QQ 会话的 DSH 内部注入剔除。
 *
 * 为什么不靠 suppressRuntimeContext 一个开关：
 *   · suppress 只压「可选」上下文，宿主把三段注册成 required: true 时它压不掉
 *     （required 补丁在 patch-suppress-context.mjs，应用升级会被覆盖）。
 *   · `skill-catalog` 不是 runtime context，是 dsh-tool-skill 在 pre-step 直接
 *     append 的 user/message，suppress 完全管不到。
 * 所以再补一层：只对「归本插件管的 agent」的 pre-step 结果做一次剔除。
 */

/** 需要剔除的 source.kind（DSH 内部注入，不属于群聊内容）。 */
export const DROPPED_CONTEXT_KINDS = Object.freeze(['runtime-context', 'time-context', 'skill-catalog']);

const DROP = new Set(DROPPED_CONTEXT_KINDS);

/**
 * 从一次 pre-step 决策里剔除 DSH 内部注入。
 *
 * @param {object} decision - `agent/pre-step` waterfall 的决策对象（`{kind, messages}`）。
 * @param {boolean} owned - 这次 pre-step 是否属于本插件管理的 agent。
 * @returns {{decision: object, dropped: number}} 新决策与剔除条数；
 *          不归本插件或没有可剔除项时原样返回（dropped = 0），省一次数组拷贝。
 */
export function dropInternalContexts(decision, owned) {
    if (!owned || !decision || decision.kind === 'reject')
        return { decision, dropped: 0 };
    const messages = Array.isArray(decision.messages) ? decision.messages : [];
    if (messages.length === 0)
        return { decision, dropped: 0 };
    const kept = messages.filter((message) => !DROP.has(String(message?.source?.kind ?? '')));
    const dropped = messages.length - kept.length;
    if (dropped === 0)
        return { decision, dropped: 0 };
    return { decision: { ...decision, messages: kept }, dropped };
}
