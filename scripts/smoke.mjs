#!/usr/bin/env node
/**
 * smoke — 全新工作区的「用户旅程」冒烟：插件初始化 + 面板主要端点逐个可用。
 *
 * 与 e2e（QQ 消息链路）互补：这里从空目录起，验证首次安装后的面板/数据/模块/路径/日志都能用。
 *
 *   node scripts/smoke.mjs
 */
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();
const R = new URL('..', import.meta.url).pathname;
const { mkdtempSync, rmSync, existsSync } = await import('node:fs');
const os = await import('node:os');
const { join } = await import('node:path');
const problems = [];
const ok = (name, detail) => console.log('✓ ' + name.padEnd(30) + detail);
const bad = (name, detail) => { problems.push(name + '：' + detail); console.log('✗ ' + name.padEnd(30) + detail); };
const check = (name, cond, detail) => (cond ? ok(name, detail) : bad(name, detail));
const ws = mkdtempSync(join(os.tmpdir(), 'bnn-smoke-'));
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

console.log('== 用户旅程冒烟（全新工作区）==');
const { initBase } = await import(R + 'lib/base/index.js');
const base = initBase({ workspace: ws, logger: quiet });
check('基础层初始化', Boolean(base && base.dataRoot), base.dataRoot);

const { initModules } = await import(R + 'lib/modules/index.js');
let mods = null;
try { mods = await initModules({ workspace: ws, logger: quiet, base }); } catch (error) { bad('模块系统初始化', error instanceof Error ? error.message : String(error)); }
check('模块系统初始化', Boolean(mods && Array.isArray(mods.loaded) && mods.loaded.length === 6), 'loaded=' + (mods && mods.loaded ? mods.loaded.length : -1));

const { createAdminHandler } = await import(R + 'lib/ui/service.js');
const { BNN_METHODS: M } = await import(R + 'lib/ui/rpc.js');
const h = createAdminHandler({ getBase: () => base, getModules: () => mods, getCtx: () => null, logger: quiet });
const raw = async (method, payload = {}) => h(method, payload);
const call = async (name, method, payload = {}) => {
  const r = await h(method, payload);
  if (!r || r.ok !== true) { bad(name, JSON.stringify(r && r.error).slice(0, 120)); return null; }
  return r.value;
};
const st = await call('概览', M.status);
// 备份：全新工作区首启已有默认人格骨架（persona-config + 角色卡）→ 备份应可导出且含人格文件
const bk = await raw(M.dataBackup);
check('全新工作区备份含人格骨架', Boolean(bk && bk.ok === true), bk && bk.ok === false ? String(bk.error && bk.error.code) : 'ok');
check('全新工作区人格骨架已落盘', existsSync(join(ws, 'Bot', '人格', 'persona-config.json')) && existsSync(join(ws, 'Bot', '人格', '角色卡', '爱莉希雅.md')), 'persona scaffold');
check('全新工作区备份含人格骨架', Boolean(bk && bk.ok === true && bk.value && Number(bk.value.files) >= 2), 'files=' + (bk && bk.value ? bk.value.files : '?'));

check('概览端点', st && typeof st.dataRoot === 'string', st ? st.dataRoot : 'no value');
const ds = await call('数据汇总', M.dataSummary);
check('数据汇总端点', Boolean(ds && Array.isArray(ds.items) && ds.items.length > 0), 'kinds=' + (ds && ds.items ? ds.items.length : '?'));
const ml = await call('模块清单', M.modulesList);
check('模块清单端点（只返回自装模块）', Boolean(ml && Array.isArray(ml.items) && ml.items.every((m) => m.builtin !== true)), 'modules=' + (ml && ml.items ? ml.items.length : '?'));
const po = await call('路径清单', M.pathsOverview);
check('路径清单端点', Boolean(po && Array.isArray(po.rows) && po.rows.length > 10), 'rows=' + (po && po.rows ? po.rows.length : '?'));
const missing = (po && po.rows || []).filter((r) => !r.isDir && r.displayOnly !== true).map((r) => r.id);
const pe = missing.length ? await call('路径补全', M.pathsEnsure, { ids: missing }) : { created: [], existed: [], failed: [] };
check('路径补全端点', Boolean(pe && Array.isArray(pe.created) && (pe.failed || []).length === 0), 'created=' + (pe && pe.created ? pe.created.length : '?'));
const tl = await call('任务清单', M.tasksList);
check('任务清单端点', Boolean(tl && Array.isArray(tl.items)), 'tasks=' + (tl && tl.items ? tl.items.length : '?'));
const lg = await call('日志清单', M.logsList);
check('日志清单端点', Boolean(lg && Array.isArray(lg.items)), 'files=' + (lg && lg.items ? lg.items.length : '?'));
const pl = await call('人格清单', M.personaList);
check('人格清单端点', Boolean(pl && typeof pl === 'object'), 'ok');
const { createConfigRpcHandler } = await import(R + 'lib/runtime/config-routes.js');
const cfgHandler = createConfigRpcHandler(quiet, { currentConfig: () => ({ appId: '1000000000' }), boundAppId: () => '1000000000', commands: () => [], onUpdateConfig: () => true });
const cfg = await cfgHandler('config.get', {}).then((r) => (r && r.ok ? r.value : null)).catch(() => null);
check('配置回显端点', Boolean(cfg && cfg.config && typeof cfg.config === 'object'), 'keys=' + (cfg && cfg.config ? Object.keys(cfg.config).length : '?'));


// 配置：非法值必须被拒（防止面板保存坏数据），合法值可回显
const cfgBad = await cfgHandler('config.set', { replyFormat: 'nope', expectedAppId: '1000000000' });
check('配置非法值被拒', Boolean(cfgBad && cfgBad.ok === false), cfgBad ? (cfgBad.error && cfgBad.error.code) : 'no response');
const cfgOk = await cfgHandler('config.set', { replyFormat: 'markdown', expectedAppId: '1000000000' });
check('配置合法值可保存', Boolean(cfgOk && cfgOk.ok === true), 'replyFormat=markdown');

// 模块详情 + 启停：运行时装配安装器后，内置模块详情能列文件、启停能落状态
try {
  const { createInstaller } = await import(R + 'lib/modules/install.js');
  base.installer = createInstaller({ modulesRoot: mods.root, builtinRoot: mods.builtinRoot || '', archiveRoot: join(base.dataRoot, 'archive', 'modules'), logger: quiet, getMount: () => base.mount });
  const det = await call('模块详情', M.modulesDetail, { id: 'mem-pack' });
  check('模块详情端点', Boolean(det && Array.isArray(det.files) && det.files.length > 0), det ? (det.files.length + ' 文件 / ' + det.bytes + 'B') : 'no value');
  const off = await raw(M.modulesToggle, { id: 'nar-mood', enabled: false });
  const on = await raw(M.modulesToggle, { id: 'nar-mood', enabled: true });
  check('模块启停端点', Boolean(off && off.ok && on && on.ok), 'nar-mood off→on');
}
catch (error) { bad('模块详情/启停', error instanceof Error ? error.message : String(error)); }
// 人格：首次使用就能新建规则文件 → 读回 → 删除（归档）
const pw = await raw(M.personaWrite, { dir: '规则', name: 'smoke-规则.md', text: '# 冒烟规则\n只用于用户旅程冒烟。' });
const pr = pw && pw.ok ? await raw(M.personaRead, { dir: '规则', name: 'smoke-规则.md' }) : null;
check('人格写入/读取', Boolean(pw && pw.ok && pr && pr.ok && String(pr.value && pr.value.text).includes('冒烟')), pw && pw.ok ? 'ok' : JSON.stringify(pw && pw.error).slice(0, 80));
const pd = pw && pw.ok ? await raw(M.personaRemove, { dir: '规则', name: 'smoke-规则.md' }) : null;
check('人格删除（归档）', Boolean(pd && pd.ok && pd.value && pd.value.archivedTo), pd && pd.ok ? '已归档' : JSON.stringify(pd && pd.error).slice(0, 80));

// 模块配置：有声明字段的模块读一次 + 空 patch 保存（首次安装即有内置模块配置）
const cfgKeys = Object.keys((mods && mods.configs) || {});
if (cfgKeys.length === 0) bad('模块配置', '没有模块声明可配置项');
else {
  const mc = await call('模块配置读取', M.modulesConfig, { id: cfgKeys[0] });
  const mset = await raw(M.modulesConfigSet, { id: cfgKeys[0], patch: {} });
  check('模块配置端点', Boolean(mc && mc.fields && mset && mset.ok), cfgKeys[0] + ' fields=' + (mc && mc.fields ? mc.fields.length : '?'));
}

// 内容读写删：面板里的内容编辑走一遍（先写一条，顺便给备份造数据）
const reg = base.registryOf();
const kindEntry = Object.entries(reg.kinds || {}).find(([, k]) => String(k.path || '').startsWith('content/')) || Object.entries(reg.kinds || {})[0];
const kindId = kindEntry ? kindEntry[0] : '';
if (!kindId) bad('内容读写删', '找不到数据类别');
else {
  const w = await call('内容写入', M.contentWrite, { kind: kindId, name: 'smoke/nested.json', text: JSON.stringify({ ok: true }) });
  const rr = await call('内容读取', M.contentRead, { kind: kindId, name: 'smoke/nested.json' });
  check('内容读写端点', Boolean(w && rr && /ok/.test(String(rr.text))), kindId + '/smoke/nested.json');
  const bk = await call('备份导出', M.dataBackup);
  check('备份导出端点', Boolean(bk && bk.path && Number(bk.bytes) > 0), bk ? (bk.files + ' 文件 / ' + bk.bytes + 'B') : 'no value');
  const del = await call('内容删除', M.contentDelete, { kind: kindId, name: 'smoke/nested.json' });
  check('内容删除端点', Boolean(del && del.archivedTo), del && del.archivedTo ? '已归档' : 'no value');
}
rmSync(ws, { recursive: true, force: true });
console.log('');
if (problems.length === 0) { console.log('✓ 冒烟通过：全新工作区下插件初始化 + 面板主要端点全部可用'); process.exit(0); }
for (const p of problems) console.log('  - ' + p);
process.exit(1);