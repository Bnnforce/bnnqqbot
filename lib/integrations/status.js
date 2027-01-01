/**
 * integrations/status — 能力接入层总览（宿主服务 / 插件配置 / 外部扩展）
 *
 * 目标：面板里一眼看清「哪些能力已经接上、哪些还差配置、哪些宿主没提供」，
 * 不用逐个页面翻。纯只读，不修改任何状态。
 *
 * 分类：
 *   · host  —— 宿主服务（llm / attachments / speechToText / textToSpeech / mcpManager）
 *   · config —— 插件配置（vision / imageGen / platforms）
 *   · extension —— 外部扩展（MCP server 数量、插件市场索引条目）
 *   · builtin —— 插件内置能力（知识库、工具、玩法、模块）
 *
 * @module dsh-bnnqqbot/integrations/status
 */
import { readMcpConfig } from '../mcp/index.js';
import { readMarketIndex } from '../market/index.js';

function hostHas(ctx, name) {
  try { return Boolean(ctx?.get?.(name)); } catch { return false; }
}

/**
 * @param {{ctx?:object, base?:object, config?:object, modules?:object}} p
 */
export function integrationsStatus({ ctx = null, base = null, config = {}, modules = null } = {}) {
  const c = config && typeof config === 'object' ? config : {};
  const vision = c.vision || {};
  const imageGen = c.imageGen || {};
  const platforms = c.platforms || {};
  const host = {
    llm: hostHas(ctx, 'llm'),
    attachments: hostHas(ctx, 'attachments'),
    speechToText: hostHas(ctx, 'speechToText'),
    textToSpeech: hostHas(ctx, 'textToSpeech'),
    mcpManager: hostHas(ctx, 'mcpManager'),
  };
  const items = [];
  const add = (id, label, group, state, detail, fix = '') => items.push({ id, label, group, state, detail, fix });
  // 宿主服务
  add('host.llm', '对话模型（宿主 LLM）', 'host', host.llm ? 'ready' : 'missing', host.llm ? '宿主 llm 服务可用；路由与模型由 DSH 设置决定' : '宿主没有 llm 服务，对话/后台生成都不可用', '检查 DSH 模型配置');
  add('host.attachments', '图片附件（宿主 attachments）', 'host', host.attachments ? 'ready' : 'missing', host.attachments ? '宿主附件服务可用；视觉直读/OCR 依赖它' : '宿主没有 attachments 服务，图片无法转成 image block', '检查 DSH 附件服务');
  add('host.speechToText', '语音转文字（宿主 speechToText）', 'host', host.speechToText ? 'ready' : 'missing', host.speechToText ? '宿主 STT 服务可用；入站 WAV 语音会自动转写' : '宿主没有 speechToText 服务；语音消息只保留链接提示', '在 DSH 设置里配置语音识别 provider');
  add('host.textToSpeech', '语音合成（宿主 textToSpeech）', 'host', host.textToSpeech ? 'ready' : 'missing', host.textToSpeech ? '宿主 TTS 服务可用；/朗读 可合成 WAV 语音' : '宿主没有 textToSpeech 服务；/朗读 会提示不可用', '在 DSH 设置里配置语音合成 provider');
  add('host.mcpManager', 'MCP 管理（宿主 mcpManager）', 'host', host.mcpManager ? 'ready' : 'missing', host.mcpManager ? '宿主 mcpManager 可用；可在「扩展」页注册 MCP server' : '宿主没有 mcpManager；MCP 扩展不可用（需要 web profile 的 dsh-mcp-manager 行）', '确认 DSH web profile 挂载 mcp-manager');
  // 配置
  const visionOn = vision.enabled === true;
  const visionReady = visionOn && Boolean(vision.provider && vision.model);
  add('config.vision', '视觉理解', 'config', visionReady ? 'ready' : visionOn ? 'partial' : 'off', visionReady ? '视觉理解已开启；/识屏 走 ' + vision.provider + '/' + vision.model : visionOn ? '视觉理解已开启；模型直接读图可用，但 /识屏 还没填 provider/model' : '视觉理解未开启', '设置 › 媒体与文件 › 视觉理解');
  const igOn = imageGen.enabled === true;
  const igReady = igOn && Boolean(imageGen.baseUrl && imageGen.apiKey && imageGen.model);
  add('config.imageGen', '图像生成', 'config', igReady ? 'ready' : igOn ? 'partial' : 'off', igReady ? '图像生成已配置；/画图 与 image_gen 工具可用' : igOn ? '已启用但 baseUrl/apiKey/model 没填全' : '图像生成默认关闭（需显式配置）', '设置 › 媒体与文件 › 图像生成');
  const enabledPlatforms = Object.entries(platforms).filter(([, p]) => p && p.enabled === true).map(([id]) => id);
  add('config.platforms', '平台接入', 'config', enabledPlatforms.length > 0 ? 'ready' : 'off', enabledPlatforms.length ? '已启用：' + enabledPlatforms.join(' / ') : '还没有启用的平台（默认 QQ 官方）', '连接 › 平台总览');
  // 外部扩展
  const mcpCfg = readMcpConfig(base?.dataRoot || '');
  const mcpEnabled = mcpCfg.servers.filter((s) => s.enabled !== false).length;
  add('ext.mcp', 'MCP 服务器', 'extension', mcpEnabled > 0 ? 'ready' : 'off', mcpEnabled > 0 ? '已配置 ' + mcpEnabled + ' 个 MCP server（重启或重载后由宿主注册工具）' : '还没有配置 MCP server', '设置 › 扩展');
  const market = readMarketIndex(base?.dataRoot || '');
  add('ext.market', '插件市场索引', 'extension', market.plugins.length > 0 ? 'ready' : 'off', market.plugins.length > 0 ? '索引里有 ' + market.plugins.length + ' 个插件' : '本地索引为空（可在扩展页粘贴索引 URL 拉取）', '设置 › 扩展');
  // 内置能力
  const mods = modules || {};
  const toolCount = (mods.baseTools || []).length + (mods.tools || []).length;
  const cmdCount = (mods.commands || []).length;
  add('builtin.tools', '工具', 'builtin', toolCount > 0 ? 'ready' : 'off', '已注册 ' + toolCount + ' 个工具（基础 ' + (mods.baseTools || []).length + ' + 模块 ' + (mods.tools || []).length + '）', '设置 › 工具');
  add('builtin.commands', '指令', 'builtin', cmdCount > 0 ? 'ready' : 'off', '已加载 ' + cmdCount + ' 条模块指令（另有内置指令）', '设置 › 玩法');
  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    host,
    summary: {
      ready: items.filter((x) => x.state === 'ready').length,
      partial: items.filter((x) => x.state === 'partial').length,
      off: items.filter((x) => x.state === 'off').length,
      missing: items.filter((x) => x.state === 'missing').length,
    },
    items,
  };
}

export default { integrationsStatus };
