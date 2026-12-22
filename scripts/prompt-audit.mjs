#!/usr/bin/env node
/**
 * prompt-audit — 提示词体积与内容审查（可复跑）
 *
 * 提示词长期只增不减会挤占上下文、放大成本。这里量化三类注入段：
 *   · 回复判定（gate=smart，有人格规则 / 没人格规则）
 *   · 门禁摘要（与代码门禁同源）
 *   · 工具指引（从当前加载模块真实工具清单生成）
 *
 * 约束：
 *   · 门禁摘要不得出现内部实现路径（lib/、modules/）——模型不需要；
 *   · 单段与合计都有预算，超了直接红（防止以后随意加话术）。
 *
 *   node scripts/prompt-audit.mjs
 */
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();
const R = new URL('..', import.meta.url).pathname;
const problems = [];
const ok = (name, detail) => console.log('✓ ' + name.padEnd(30) + detail);
const bad = (name, detail) => { problems.push(name + '：' + detail); console.log('✗ ' + name.padEnd(30) + detail); };
const check = (name, cond, detail) => { if (cond) ok(name, detail); else bad(name, detail); };
const bytes = (s) => Buffer.byteLength(String(s || ''), 'utf8');

const { buildRulesText, buildGatePrompt } = await import(R + 'lib/prompt/rules.js').then(async (m) => ({
  buildRulesText: m.buildRulesText,
  buildGatePrompt: (await import(R + 'lib/rules/engine.js')).buildGatePrompt,
}));
const { buildToolGuide } = await import(R + 'lib/prompt/tool-guide.js');
const { QQ_PRESET_SECTION } = await import(R + 'lib/preset.js');

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const { initModules } = await import(R + 'lib/modules/index.js');
const { mkdtempSync, rmSync } = await import('node:fs');
const os = await import('node:os');
const { join } = await import('node:path');
const ws = mkdtempSync(join(os.tmpdir(), 'bnn-prompt-'));
const mods = await initModules({ workspace: ws, logger: quiet });
try { rmSync(ws, { recursive: true, force: true }); } catch {}

console.log('== 提示词体积审查（' + new Date().toISOString() + '）==');

const smartNoPersona = buildRulesText('smart', false, undefined);
const smartPersona = buildRulesText('smart', true, undefined); // 旧 hasPersonaRules 已不改变输出（兼容断言）
const allMode = buildRulesText('all', false, undefined);
const gate = buildGatePrompt(undefined);
const tools = buildToolGuide(mods);

console.log('回复判定（smart / 无人格规则） ' + bytes(smartNoPersona) + ' B');
console.log('回复判定（smart / 旧 hasPersonaRules=true 同值） ' + bytes(smartPersona) + ' B');
console.log('回复判定（all）              ' + bytes(allMode) + ' B');
console.log('门禁摘要                     ' + bytes(gate) + ' B');
console.log('工具指引（' + ((mods.baseTools?.length ?? 0) + (mods.tools?.length ?? 0)) + ' 个工具）' + '      ' + bytes(tools) + ' B');
console.log('合计（smart 统一判定 + 工具指引） ' + bytes(smartPersona + '\n' + tools) + ' B');
const qqTotal = bytes([QQ_PRESET_SECTION, smartPersona, tools, gate].join('\n'));
console.log('QQ 预设约定段                 ' + bytes(QQ_PRESET_SECTION) + ' B');
console.log('QQ 会话提示合计（约定+判定+工具+门禁） ' + qqTotal + ' B');

check('门禁摘要不含实现路径', !/lib\/|modules\//.test(gate), '无 lib//modules/ 路径');
check('门禁摘要 ≤ 1400 B', bytes(gate) <= 1400, bytes(gate) + ' B');
check('回复判定 ≤ 1600 B', bytes(smartNoPersona) <= 1600, bytes(smartNoPersona) + ' B');
check('工具指引 ≤ 4500 B', bytes(tools) <= 4500, bytes(tools) + ' B');
check('工具指引要求先查记忆', /先查记忆|先查\b/.test(tools), '有「先查记忆」纪律');
check('工具指引无未分类工具', !/\*\*未分类工具\*\*/.test(tools), '全部工具已归类');
check('合计 ≤ 6500 B', bytes(smartPersona + '\n' + tools) <= 6500, bytes(smartPersona + '\n' + tools) + ' B');
check('QQ 预设约定段 ≤ 1200 B', bytes(QQ_PRESET_SECTION) <= 1200, bytes(QQ_PRESET_SECTION) + ' B');
check('QQ 会话提示合计 ≤ 7000 B', qqTotal <= 7000, qqTotal + ' B');
check('QQ 约定含工具调用纪律', /只读查询.*并行|同一个只读工具不要重复调/.test(QQ_PRESET_SECTION), '并行只读/不重复调用');

console.log('== 结论 ==');
if (problems.length === 0) {
  console.log('✓ 提示词体积在预算内，门禁摘要只描述行为不含实现细节');
  process.exit(0);
}
for (const p of problems) console.log('  - ' + p);
process.exit(1);
