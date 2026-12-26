#!/usr/bin/env node
/**
 * new-module — 模块脚手架（开发者模板）
 *
 * 用法：
 *   node scripts/new-module.mjs <id> [--name "显示名"] [--out <目录>]
 *
 * 生成 <out>/<id>/module.prop + index.mjs（命令 + 工具 + 配置示例），
 * 默认输出到仓库 .tmp/scaffold/<id>（再由你打包成 zip 上传统过「模块」页安装或市场）。
 * 不覆盖已有目录；id 必须是 a-z0-9-_（≤32）。
 */
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const id = String(args.find((a) => !a.startsWith('--')) || '').trim();
const flag = (k, d = '') => { const i = args.indexOf('--' + k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
if (!id || !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(id)) {
  console.error('用法：node scripts/new-module.mjs <id> [--name "显示名"] [--out 目录]');
  console.error('id 只能小写字母/数字/下划线/连字符，以字母或数字开头，最多 32 字');
  process.exit(1);
}
const name = flag('name', '示例模块 ' + id).slice(0, 60);
const version = flag('version', '0.1.0');
const outRoot = resolve(flag('out', join(process.cwd(), '.tmp', 'scaffold')));
const dir = join(outRoot, id);
if (existsSync(dir)) { console.error('目录已存在，不覆盖：' + dir); process.exit(1); }
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'module.prop'), [
  'id=' + id,
  'name=' + name,
  'version=' + version,
  'author=' + flag('author', 'your-name'),
  'apiVersion=1',
  'description=' + flag('desc', '用 node scripts/new-module.mjs 生成的模块模板'),
  '',
].join('\n'));
writeFileSync(join(dir, 'index.mjs'), [
  '/**',
  ' * 模块模板（由 scripts/new-module.mjs 生成）',
  ' *',
  ' * 约定：',
  ' *   · module.prop 的 apiVersion 目前为 1；',
  ' *   · 不能 import 插件 lib/**，基础能力一律从 ctx.base / ctx.* 取；',
  ' *   · 数据写 ctx.data（隔离在本模块目录，带锁读改写用 update）；',
  ' *   · 权限用 ctx.isOwner / ctx.canManage / gate；',
  ' *   · 记得在本地测试后打包成 zip 上传（面板「模块」页或插件市场）。',
  ' */',
  'export const meta = { id: \'' + id + '\', name: \'' + name + '\', version: \'' + version + '\', apiVersion: 1 };',
  '',
  'export default {',
  '  id: \'' + id + '\',',
  '  name: \'' + name + '\',',
  '  version: \'' + version + '\',',
  '',
  '  register(ctx) {',
  '    // ① 模块配置（面板「模块」自动渲染表单；改动即时生效）',
  '    ctx.defineConfig({',
  '      title: \'' + name + '\',',
  '      fields: [',
  '        { key: \'greeting\', type: \'string\', label: \'欢迎语前缀\', default: \'你好\', help: \'命令示例用的前缀\' },',
  '      ],',
  '    });',
  '    const cfg = () => { try { return ctx.config || {}; } catch { return {}; } };',
  '',
  '    // ② 斜杠命令（name 可传数组 = 别名）',
  '    ctx.command({',
  '      name: [\'' + id + '\', \'hello\'],',
  '      description: \'示例命令：/\' + id + ' <名字>\',',
  '      async run(p) {',
  '        const who = String(p.args || \'\').trim() || String(p.senderName || p.senderId || \'群友\');',
  '        return String(cfg().greeting || \'你好\') + \'，\' + who + \'！\';',
  '      },',
  '    });',
  '',
  '    // ③ 模型工具（可选 gate：owner/self/play）',
  '    ctx.tool({',
  '      name: \'' + id + '_echo\',',
  '      description: \'示例工具：把输入回显给模型\',',
  '      parameters: { type: \'object\', properties: { text: { type: \'string\', description: \'要回显的文本\' } }, required: [\'text\'] },',
  '      run: async (args) => ({ ok: true, echo: String(args?.text ?? \'\').slice(0, 500) }),',
  '    });',
  '',
  '    // ④ 事件订阅（message/member_join/member_leave/tick/bot_join/bot_leave/join_request）',
  '    ctx.on(\'member_join\', async (ev) => {',
  '      try { await ctx.data.update(\'joins.json\', (cur) => ({ ...(cur || {}), last: ev })); } catch { /* 忽略非关键数据 */ }',
  '    });',
  '',
  '    // ⑤ 定时任务（每 60 秒）',
  '    ctx.task({ id: id + \'.tick\', label: \'示例定时任务\', everyMs: 60_000, run: async () => {} });',
  '',
  '    ctx.logger.info(\'模块已注册：命令 /\' + id + '、工具 ' + id + '_echo\');',
  '  },',
  '};',
  '',
].join('\n'));
console.log('已生成模块模板：' + dir);
console.log('下一步：检查 module.prop/index.mjs → 把目录打成 zip → 面板「模块」页安装（或放入插件市场索引）。');
