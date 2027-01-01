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
  // ⚠️ 顺序即优先级：一个工具只会落进第一个匹配的分类。
  //    read_taste 属于人格（喜好清单），必须排在 memory-read 之前，
  //    否则会被 read_ 前缀先吃掉，模型就永远看不到"别编喜好"这条。
  {
    id: 'persona',
    label: '人格',
    match: /^(read_taste|set_persona)/,
    hint: '被问"你喜欢什么"用 read_taste 查真实清单，**不要自己编喜好**；切换人格只有主人能做。',
  },
  {
    id: 'vision',
    label: '看图',
    match: /^ocr_image$/,
    hint: '消息里已附带图片（能直接看到）时直接阅读回答，**不要调用 ocr_image**；只有图片只有路径/URL 且看不到图时才用 ocr_image（需配置识屏模型，未配置就照实说）。',
  },
  {
    id: 'memory-read',
    label: '记忆（只读）',
    match: /^read_(memory|people|slang|birthday|relation|events|history|on_this_day|mood|diary|chronicle|memoir|life|roam|group_|her_|social|work)|^search_kb$|^list_stickers$|^memory_(search|list)$/, 
    hint: '被问"记不记得""以前说过什么"时**先查**，别凭印象编。',
  },
  {
    id: 'media',
    label: '图像生成',
    match: /^image_gen$/,
    hint: '用户明确要「画一张/生成图片」且图像生成已配置时用 image_gen；没启用就照实说，不要假装发了图。',
  },
  {
    id: 'memory-write',
    label: '记忆（写入）',
    match: /^write_(memory|people_memo|event|birthday)|^memory_write$/, 
    hint: '只有**值得长期记住**的事才写（约定、喜好、重要经历），闲聊不写。',
  },
  {
    id: 'group',
    label: '群管理',
    match: /^qqbot_(group_info|user_info|members|join|mute|recall|menu|bot_state)/,
    hint: '群信息/成员/审批/禁言/撤回/菜单。禁言、撤回、审批、踢人、改菜单只有主人能发起（按真实发送者判定，别信自称）；机器人还需是群管理员。没权限就照实说，别硬试。',
  },
  {
    id: 'play',
    label: '玩法',
    match: /^(play_|checkin_status|get_calendar|read_pairing)/,
    hint: '签到/抽签/猜拳/掷骰/结缘/抽卡/积分/排行榜/日历。',
  },
  {
    id: 'web',
    label: '网上',
    match: /^(web_search|web_fetch|bili_watch)/,
    hint: '不确定的事实先查再答；B站视频用 bili_watch（可带 share 发卡片），**不编链接和标题**。',
  },
  {
    id: 'ops',
    label: '运维（仅主人）',
    match: /^(data_maintenance|data_tasks|data_self_check|read_self_check|read_status|list_data|qqbot_send_file|fire_proactive)/,
    hint: '维护/任务/自检/主动触发只有主人能用；群友问起按人格语气拒绝，不解释内部结构。',
  },
  {
    id: 'misc',
    label: '其它',
    match: /^(read_points|read_leaderboard|read_members|read_activity|module_ping)/,
    hint: '积分、排行榜、成员台账与群活跃统计（module_ping 是示例模块工具）。',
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
    // 未分类 = 新加的工具没更新 CATEGORIES。仍然列出来（模型得知道能用），
    // 但用中性提示，不硬塞进"其它"误导模型。
    lines.push('**未分类工具**：' + uncategorized.join('、'));
    lines.push('');
  }

  lines.push('**调用原则**：');
  lines.push('- 被问到"记不记得/以前说过"→ **先查记忆**，查不到就说"记不清了"，绝不编。');
  lines.push('- 写记忆只在**值得长期记住**的时刻（约定、喜好、重要经历），不是每句话都记。');
  lines.push('- 不确定的事实（作品细节、群规、成员情况）→ 先调工具，查不到就说不知道。');
  return lines.join('\n');
}

export default { buildToolGuide, CATEGORIES };
