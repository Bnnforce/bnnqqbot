/**
 * prompt/tool-guide — 能力工具指引
 *
 * 为什么需要：模型看得到工具定义（宿主注入的 schema），但**不知道该先用哪个**。
 * 结果就是：明明有 read_memory，却凭印象回答"我记不清了"；
 * 明明有 write_memory，聊完就忘。
 *
 * 这段把工具按用途分类，给一条调用原则，让模型先想到"去查"而不是"编一个"。
 *
 * 生成逻辑：从当前加载的模块拿真实工具清单（不是硬编码），
 * 新增工具自动出现在指引里。
 *
 * @module dsh-bnnqqbot/prompt/tool-guide
 */

/** 工具名 → 分类 */
const CATEGORIES = [
  {
    id: 'memory-read',
    label: '记忆（只读）',
    match: /^read_(memory|people|slang|birthday|relation|events|history|on_this_day|mood|taste|diary|chronicle|memoir|life|roam|group_|her_)/,
    hint: '被问"记不记得""以前说过什么"时**先查**，别凭印象编。',
  },
  {
    id: 'memory-write',
    label: '记忆（写入）',
    match: /^write_(memory|people_memo|event|birthday)/,
    hint: '只有**值得长期记住**的事才写（约定、喜好、重要经历），闲聊不写。',
  },
  {
    id: 'group',
    label: '群管理',
    match: /^qqbot_(group_info|user_info|members|join|mute|recall|menu|bot_state)/,
    hint: '群信息/成员/审批/禁言；需要机器人是管理员才有权限。',
  },
  {
    id: 'play',
    label: '玩法',
    match: /^(play_|checkin_status|get_calendar)/,
    hint: '签到/抽签/猜拳/掷骰/结缘/抽卡/积分/排行榜/日历。',
  },
  {
    id: 'misc',
    label: '其它',
    match: /^(read_status|read_self_check|read_points|read_leaderboard|qqbot_send_file)/,
    hint: '状态总览、自检、积分查询、发文件。',
  },
];

/**
 * 从模块结果里收集工具名。
 *
 * @param {object} mods currentModules() 的返回值
 * @returns {string[]}
 */
function collectToolNames(mods) {
  const names = new Set();
  for (const t of mods?.baseTools ?? []) {
    if (t && t.name) names.add(String(t.name));
  }
  for (const t of mods?.tools ?? []) {
    if (t && t.name) names.add(String(t.name));
  }
  return [...names].sort();
}

/**
 * 生成工具指引文本。
 *
 * @param {object} mods currentModules() 的返回值
 * @returns {string} 没有工具时返回空串（不注入空段落）
 */
export function buildToolGuide(mods) {
  const names = collectToolNames(mods);
  if (names.length === 0) return '';

  const lines = ['## 你能用的工具', ''];
  for (const cat of CATEGORIES) {
    const hit = names.filter((n) => cat.match.test(n));
    if (hit.length === 0) continue;
    lines.push('**' + cat.label + '**（' + hit.length + ' 个）：' + hit.join('、'));
    lines.push('　' + cat.hint);
    lines.push('');
  }

  const uncategorized = names.filter((n) => !CATEGORIES.some((c) => c.match.test(n)));
  if (uncategorized.length > 0) {
    lines.push('**其它**：' + uncategorized.join('、'));
    lines.push('');
  }

  lines.push('**调用原则**：');
  lines.push('- 被问到"记不记得/以前说过"→ **先查记忆**，查不到就说"记不清了"，绝不编。');
  lines.push('- 写记忆只在**值得长期记住**的时刻（约定、喜好、重要经历），不是每句话都记。');
  lines.push('- 不确定的事实（作品细节、群规、成员情况）→ 先调工具，查不到就说不知道。');
  return lines.join('\n');
}

export default { buildToolGuide, CATEGORIES };
