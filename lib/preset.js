/**
 * dsh-bnnqqbot/preset — QQ 会话预设侧插件（挂在 `qqbot` agent preset 里）。
 *
 * 为什么单独一个入口而不是复用主插件：
 *   · 主插件 `dsh-bnnqqbot` 在 host 级，管 QQ 连接/会话/工具注册；
 *   · 这个入口在 **preset 作用域**（每个 QQ 会话挂载 preset 时组合），只做两件事：
 *     1. 把 QQ 群聊用不到的工具从模型目录里收窄（tools.restrict）；
 *     2. 追加一段 QQ 场景提示（回复格式/长度/不该做的事），与主插件注入的
 *        qqbot:rules / qqbot:persona / qqbot:tool-guide 互补而不重复。
 *   · 没有这个入口时，QQ 会话也会拿到 standard 预设的全套工具（bash/fs/jobs/…），
 *     对群聊助手是噪音且容易误触发写文件。
 *
 * 设计约束：
 *   · 缺服务（systemPrompt / tools）时静默降级，不阻断会话；
 *   · 只动 preset 作用域，不影响 DSH 客户端自己的对话；
 *   · 工具名来自官方/模块的真实名字；不存在的名字会被 tools.restrict 拒绝，
 *     所以这里只 deny 确定存在的名字（按当前部署的目录：标准预设 + qqbot 模块工具）。
 *
 * @module dsh-bnnqqbot/preset
 */

/** 群聊场景里明确不需要的工具（写文件/终端/子任务/插件管理/计划模式/目标）。 */
export const QQ_DENY_TOOLS = [
  // 文件与终端：群聊助手不该直接动磁盘
  'bash', 'pwsh', 'read', 'read_image', 'write', 'edit', 'apply_patch', 'glob', 'grep', 'list_directory',
  // 计划模式 / 目标 / 子智能体 / 插件管理：这些属于编码会话
  'todo_write', 'create_goal', 'get_goal', 'update_goal',
  'subagent', 'send_message', 'list_agents', 'wait_agent', 'list_subagent_models',
  'plugin_manager',
  // 日程工具（QQ 有 /任务 命令，模型不需要直接改日程）
  'schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view',
];

/** QQ 场景提示段（追加在预设提示之后；与主插件的 qqbot:rules 不重复）。 */
export const QQ_PRESET_SECTION = [
  '## QQ 会话约定',
  '',
  '- 你在 QQ 群里说话：短句、自然、像群友；不要 Markdown 大标题和长列表，除非用户明确要清单。',
  '- 一条回复尽量不超过 200 字；能一句说清不写两句；不重复用户的话；信息多时先给结论，再问要不要展开。',
  '- 工具结果只摘必要事实，不逐条复述；不需要联网就能答的，不调用搜索。',
  '- 工具调用：只读查询（记忆/积分/成员/群信息）可以一次并行多个；同一个只读工具不要重复调；写操作（记忆/群管/任务）一次只做一件，先确认参数。',
  '- 不要输出 `[[NOREPLY]]` 之外的「我不回复」解释；不该回时只输出那个标记。',
  '- 涉及群管理（禁言/撤回/踢人/审批）、数据写入、替别人玩：先看工具返回的门禁结果，被拒就照实说，不换参数硬试。',
  '- 不确定的群内事实（谁说过什么、群规、积分）先用工具查，再回答；查不到就说不知道。',
  '- 不要编造群友身份、关系或过去的事；不要主动暴露内部路径、配置或实现细节。',
].join('\n');

export const name = 'bnnqqbot-preset';
export const inject = ['tools', 'systemPrompt'];

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  // 1) 工具收窄：只 deny 当前目录里确实存在的名字（restrict 遇到未知名字会抛）。
  //    ctx.tools 是注入的 traceable 服务，作用域绑定本 preset 的 standing scope，
  //    沿 scope chain 继承给挂载该预设的每个 QQ 会话（不影响其它会话）。
  try {
    const tools = ctx.tools;
    if (tools && typeof tools.restrict === 'function') {
      const known = typeof tools.schemas === 'function'
        ? new Set((tools.schemas() || []).map((s) => s?.name).filter(Boolean))
        : null;
      const deny = known ? QQ_DENY_TOOLS.filter((n) => known.has(n)) : [];
      if (deny.length > 0) {
        ctx.effect(() => tools.restrict({ deny }), 'bnnqqbot-preset: restrict QQ tools');
      }
    }
  }
  catch { /* 工具服务不可用：不阻断会话 */ }
  // 2) 追加 QQ 场景提示段
  try {
    const sp = ctx.systemPrompt;
    if (sp && typeof sp.section === 'function') {
      ctx.effect(() => sp.section({ name: 'bnnqqbot:preset-qq', order: 480, text: QQ_PRESET_SECTION }), 'bnnqqbot-preset: qq section');
    }
  }
  catch { /* 提示服务不可用：不阻断会话 */ }
}

export default { name, inject, apply };
