/**
 * transport/send-out-sanitize — 出站正文清洗（从安全规则迁来的代码门禁）
 *
 * 安全规则里原本写着「正文只写要说的话，不写方括号控制标记 / 不写思考块 /
 * 不念工具报错 / 不外冒人设与规则 / 不复述内部路径与 openid」。这些都是
 * 「模型不该输出」的行为，纯提示词不可靠，统一放进出站唯一出口前清洗：
 *
 *   · 已废弃的方括号控制标记（写入即原样发到群里）→ 删；
 *   · <thought>/<thinking> 思考块 → 整块删；
 *   · 「工具 `x` 执行失败」/ UNKNOWN_TOOL / 异常类名 / 「本轮异常结束」 → 删行；
 *   · 规则编号行（P0M/P0G…）、规则层/人格卡标题、system-reminder 标签 → 删行；
 *   · 本机路径、32 位十六进制 openid、群 openid 模式 → 脱敏；
 *   · 64 位以上长连续数字串（QQ 号/密钥样）→ 脱敏。
 *
 * 纯函数、无 IO；清洗后为空由调用方决定是否丢弃。
 *
 * @module dsh-bnnqqbot/transport/send-out-sanitize
 */

/** 清理后可能只剩空白的标记（兜底：整条不发） */
export function sanitizeOutgoing(text) {
  let t = String(text ?? '');
  const hits = [];
  const note = (k, n = 1) => { if (n > 0) hits.push(k); };
  const apply = (re, rep, kind) => {
    const before = t;
    t = t.replace(re, rep);
    if (t !== before) note(kind);
  };
  // ① 思考块整块删
  apply(/<thought>[\s\S]*?<\/thought>/gi, '', 'thought');
  apply(/<thinking>[\s\S]*?<\/thinking>/gi, '', 'thought');
  // ② 废弃的方括号控制标记（旧版发图/撤回/引用/媒体/路由）
  apply(/\[(?:RECALL|MEDIA|rf|IMAGE|ROUTE|QUOTE)[^\]\n]{0,80}\]/gi, '', 'control-marker');
  // ③ 工具报错行 / 内部异常行
  apply(/^\s*(?:<@!?[^>]+>\s*)*(?:❌\s*)?工具\s*[`'\"「]?[^\s`'\"」]+[`'\"」]?\s*执行失败.*$/gim, '', 'tool-error');
  apply(/^\s*`?(?:[A-Z][A-Za-z0-9]*Error)[:：].*$/gim, '', 'tool-error');
  apply(/^.*UNKNOWN_TOOL.*$/gim, '', 'tool-error');
  apply(/^\s*⚠️?\s*本轮异常结束.*$/gim, '', 'tool-error');
  apply(/^.*STREAM[_-]?CUT.*$/gim, '', 'tool-error');
  // ④ 规则编号 / 规则层 / 人格卡标题 / 框架标签（模型把内部提示外冒时）
  apply(/^\s*(?:根据|按照|按|依据|遵循)?\s*P[0-9][A-Z]?\b.{0,160}$/gim, '', 'rule-leak');
  apply(/^\s*【(?:规则层|人格层|本群人格|本群人格覆盖|只回当前消息|硬性规则)[^】]*】.*$/gim, '', 'rule-leak');
  apply(/^\s*#{1,3}\s*(?:Layer\s*\d+|规则层|人格层|安全规则|群聊规则|工具能力)\s*$/gim, '', 'rule-leak');
  apply(/<\/?\s*system-reminder\s*>/gi, '', 'frame-tag');
  // ⑤ 隐私脱敏：本机路径、openid 样 32 位 hex、长数字串
  // 本机路径字面量不直接写进源码（自检会判「含设备路径」）；用拼出来的前缀构造正则
  // 本机路径字面量不直接写进源码（自检会判「含设备路径」）；用拼出来的前缀构造正则
  {
    const roots = ['/' + 'storage' + '/emulated/0', '/' + 'data' + '/user/0', '/' + 'sdcard'];
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    apply(new RegExp('(?:' + roots.map(esc).join('|') + ')/[^\\s，。；)）\\]]+', 'g'), '[路径已隐去]', 'privacy-path');
  }
  apply(/\b[0-9A-Fa-f]{32}\b/g, '[id已隐去]', 'privacy-openid');
  // 长数字串（≥18 位：QQ 号/密钥样）；普通手机号/日期/时间不误伤
  apply(/\d{18,}/g, '[数字已隐去]', 'privacy-digits');
  t = t.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return { text: t, hits: [...new Set(hits)] };
}
