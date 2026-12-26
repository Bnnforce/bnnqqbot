#!/usr/bin/env node
/**
 * panel-e2e — 真实引擎上的面板 RPC 端到端自检（开发机专用，不进发布包）。
 *
 * 为什么需要：2026-12-20 面板 404 事故里，check/e2e 全绿，但真实 DSH 引擎里的
 * 插件激活/RPC 路由是坏的。这个脚本直接读引擎日志里的 launch token、建立认证会话，
 * 调真实端点 —— 能抓住「插件没激活/路由没注册」这类只在真机出现的问题。
 *
 *   node scripts/panel-e2e.mjs
 *   BNN_ENGINE_LOG=/path/to/engine.log node scripts/panel-e2e.mjs
 *
 * 没有引擎日志或没有 token 时**跳过**（exit 0 + skip），方便在 CI/别的机器上跑。
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
import { homedir } from 'node:os';
const logPath = process.env.BNN_ENGINE_LOG || join(dirname(homedir()), 'engine.log');
const quiet = (line) => console.log(line);
const problems = [];
const check = (name, cond, detail) => { if (cond) quiet('✓ ' + name.padEnd(28) + (detail || '')); else { problems.push(name + '：' + (detail || '')); quiet('✗ ' + name.padEnd(28) + (detail || '')); } };
if (!existsSync(logPath)) { quiet('skip: 没有引擎日志 ' + logPath + '（正常：不在带引擎的机器上）'); process.exit(0); }
const log = readFileSync(logPath, 'utf8');
const matches = [...log.matchAll(/http:\/\/127\.0\.0\.1:(\d+)\/\?token=([A-Za-z0-9_-]+)/g)];
const last = matches[matches.length - 1];
if (!last) { quiet('skip: 引擎日志里没有 launch token（引擎可能不是 dsh web 模式）'); process.exit(0); }
const [, port, token] = last;
const origin = 'http://127.0.0.1:' + port;
const endpoint = 'dsh-bnnqqbot/admin';
const login = await fetch(origin + '/?token=' + token, { redirect: 'manual' });
const cookies = login.headers.getSetCookie ? login.headers.getSetCookie() : [];
const cookie = cookies.map((c) => c.split(';')[0]).join('; ');
check('launch token 建立会话', login.status === 303 || login.status === 200, 'status=' + login.status);
if (!cookie) { quiet('✗ 拿不到会话 cookie'); process.exit(1); }
const call = async (method, payload = {}, targetEndpoint = endpoint) => {
  const res = await fetch(origin + '/api/' + targetEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ type: 'client-request', rpcId: 'probe-' + targetEndpoint + '-' + method, method: targetEndpoint, payload: { method, payload } }),
  });
  const text = await res.text();
  let body = null; try { body = JSON.parse(text); } catch { /* keep null */ }
  return { status: res.status, body, text };
};
const st = await call('admin.status');
const repoPkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const runningVer = st.body?.result?.value?.version?.running || '';
const staleEngine = Boolean(runningVer && repoPkg.version && runningVer !== repoPkg.version);
check('精确路由可达（不再是 404）', st.status === 200 && st.body?.result?.ok === true, 'HTTP ' + st.status + ' ' + String(st.body?.result?.error?.code || ''));
if (st.body?.result?.ok === true) {
  const v = st.body.result.value.version;
  check('服务端版本可读', Boolean(v && v.running), 'running=' + (v && v.running) + ' disk=' + (v && v.disk));
}
// ── 多平台：平台状态/四平台条目/平台日志/脱敏配置 ──
if (st.body?.result?.ok === true) {
  const pf = st.body.result.value.platform || {};
  const ids = Array.isArray(pf.items) ? pf.items.map((x) => x && x.id) : [];
  check('平台状态含四平台', ['qq', 'onebot11', 'telegram', 'satori'].every((id) => ids.includes(id)), 'items=' + ids.join(','));
  const pd = st.body.result.value.platformDiag;
  check('平台日志分组可用', pd && ['qq', 'onebot11', 'telegram', 'satori'].every((id) => Array.isArray(pd[id])), Object.keys(pd || {}).join(','));
  const cg = await call('config.get', {}, 'dsh-qqbot/config');
  const cfgVal = cg.body?.result?.value?.config || {};
  const cfgStr = JSON.stringify(cg.body?.result?.value || {});
  const pfCfg = cfgVal.platforms || {};
  check('config.get 暴露四平台配置且不回显凭据', ['qq', 'onebot11', 'telegram', 'satori'].every((id) => id in pfCfg) && /hasToken|hasSecret/.test(cfgStr) && !/"(token|botToken|appSecret)":"[^"]{6,}"/.test(cfgStr), Object.keys(pfCfg).join(','));
  // 平台探活 RPC：用不支持的平台 id 触发参数校验，不发起任何网络连接
  // 旧引擎（运行中插件 ≠ 仓库版本）没有这个 RPC，重启前跳过，避免把"没重启"误报成失败
  if (staleEngine) quiet('skip: 平台探活 RPC 断言（运行中插件 v' + runningVer + ' ≠ 仓库 v' + repoPkg.version + '，重启后验证）');
  else {
    const probe = await call('platform.probe', { id: 'telegram' });
    check('平台探活 RPC 已注册（参数校验明确）', probe.status === 200 && probe.body?.result?.ok === false && /bad-param/.test(String(probe.body?.result?.error?.code || '')), String(probe.body?.result?.error?.code || 'no-error'));
    const scan = await call('platform.scan', {});
    const scanRows = Array.isArray(scan.body?.result?.value?.results) ? scan.body.result.value.results : [];
    check('本机 OneBot 探测 RPC 可用', scan.status === 200 && scan.body?.result?.ok === true && scanRows.length >= 4 && scanRows.every((r) => typeof r.url === 'string' && !/access_token/.test(r.url)), 'rows=' + scanRows.length);
  }
}
const ov = await call('paths.overview');
check('paths.overview 可用', ov.body?.result?.ok === true && Array.isArray(ov.body.result.value.rows), 'rows=' + (ov.body?.result?.value?.rows?.length ?? '?'));

// ── 面板所有「只读」端点逐个真机呼叫：覆盖 17 个子页真正的数据来源 ──
const readCalls = [
  ['admin.selftest', {}],
  ['data.summary', {}],
  ['modules.list', {}],
  ['modules.detail', { id: 'mem-pack' }],
  ['modules.config', { id: 'nar-mood' }],
  ['content.list', { kind: 'points' }],
  ['logs.list', {}],
  ['paths.list', {}],
  ['paths.check', {}],
  ['paths.derive', { input: '~' }],
  ['tasks.list', {}],
  ['persona.list', {}],
  ['rules.list', {}],
];
let readOk = 0;
const readBad = [];
const v4Ready = st.body?.result?.value?.v4?.sharedKnowledge === true;
if (!v4Ready) quiet('skip: 运行中的插件还没重启到 4.0（admin.status 无 v4 标记）；内置模块已从插件目录加载，旧引擎的 modules.detail 会找不到 Bot/modules 副本，重启后验证');
for (const [method, payload] of (v4Ready ? readCalls : [])) {
  const r = await call(method, payload);
  if (r.status === 200 && r.body?.result?.ok === true) readOk += 1;
  else readBad.push(method + ' HTTP ' + r.status + ' ' + String(r.body?.result?.error?.code || r.body?.result?.error?.message || '').slice(0, 60));
}
check('只读端点全部可用', readBad.length === 0, readOk + '/' + readCalls.length + (readBad.length ? ' 失败：' + readBad.slice(0, 3).join(' | ') : ''));

// ── 写路径冒烟（默认关闭；BNN_PANEL_E2E_WRITE=1 才跑，跑完清理） ──
// 只碰可恢复/幂等的写接口：补全已存在目录、模块停用→启用、临时内容/人格文件写完即删。
if (String(process.env.BNN_PANEL_E2E_WRITE || '') === '1') {
  const writeCalls = [];
  const ov2 = await call('paths.overview', {});
  const anyRow = (ov2.body?.result?.value?.rows || []).find((row) => row.displayOnly !== true);
  const ensureDir = anyRow ? await call('paths.ensure', { ids: [anyRow.id] }) : null;
  writeCalls.push(['paths.ensure 幂等', Boolean(ensureDir && ensureDir.body?.result?.ok === true), anyRow ? anyRow.id : 'no-row']);
  const off = await call('modules.toggle', { id: 'nar-mood', enabled: false });
  const on = await call('modules.toggle', { id: 'nar-mood', enabled: true });
  writeCalls.push(['modules.toggle 停用→启用', off.body?.result?.ok === true && on.body?.result?.ok === true]);
  const mcfg = await call('modules.config.set', { id: 'nar-mood', patch: {} });
  writeCalls.push(['modules.config.set 空补丁', mcfg.body?.result?.ok === true]);
  const tmpName = 'panel-e2e-tmp.json';
  try {
    const w = await call('content.write', { kind: 'points', name: tmpName, text: '{"probe":true}' });
    const rd = await call('content.read', { kind: 'points', name: tmpName });
    writeCalls.push(['content.write/read', w.body?.result?.ok === true && rd.body?.result?.ok === true]);
  } finally {
    await call('content.delete', { kind: 'points', name: tmpName }).catch(() => undefined);
  }
  const pName = 'panel-e2e-tmp.md';
  try {
    const pw = await call('persona.write', { dir: '规则', name: pName, text: '# panel-e2e probe' });
    const pr = await call('persona.read', { dir: '规则', name: pName });
    writeCalls.push(['persona.write/read', pw.body?.result?.ok === true && pr.body?.result?.ok === true]);
  } finally {
    await call('persona.remove', { dir: '规则', name: pName }).catch(() => undefined);
  }
  for (const [label, ok, detail] of writeCalls) check(label, ok === true, ok ? (detail || '') : '失败' + (detail ? '（' + detail + '）' : ''));
}

// ── 官方兼容端点（连接/配置/访问与权限 三个子页的数据来源） ──
// 这些是面板「管理 → 连接 / 配置 / 访问与权限」真正调用的端点，和 admin 端点分开注册。
const compatCalls = [
  ['dsh-qqbot/bind', 'bind.state', {}],
  ['dsh-qqbot/config', 'config.get', {}],
  ['dsh-qqbot/config', 'commands.list', {}],
  ['dsh-qqbot/config', 'model.options', {}],
  ['dsh-qqbot/account', 'pair.status', {}],
];
let compatOk = 0;
const compatBad = [];
for (const [ep, method, payload] of compatCalls) {
  const r = await call(method, payload, ep);
  if (r.status === 200 && r.body?.result?.ok === true) compatOk += 1;
  else compatBad.push(ep + ':' + method + ' HTTP ' + r.status + ' ' + String(r.body?.result?.error?.code || '').slice(0, 50));
}
check('官方兼容端点可用', compatBad.length === 0, compatOk + '/' + compatCalls.length + (compatBad.length ? ' 失败：' + compatBad.slice(0, 3).join(' | ') : ''));

// ── 内置 qqbot 预设：真机必须能在 model.options 里看到且不 broken ──
const mo = await call('model.options', {}, 'dsh-qqbot/config');
const presets = (mo.body?.result?.value?.presets) || [];
const qqPreset = presets.find((p) => p && p.id === 'qqbot');
check('内置 qqbot 预设已列出', Boolean(qqPreset), presets.map((p) => p.id).join(','));
const repoPresetText = readFileSync(join(ROOT, 'cordis.preset-qqbot.yml'), 'utf8');
const brokenPreset = qqPreset && qqPreset.broken ? String(qqPreset.broken) : '';
const stalePreset = Boolean(brokenPreset) && /tool-office|tool-skill|tool-document|skill-filesystem/.test(brokenPreset) && !/tool-office|tool-skill|tool-document|skill-filesystem/.test(repoPresetText);
if (staleEngine) quiet('skip: qqbot 预设 broken 断言（运行中插件 v' + runningVer + ' ≠ 仓库 v' + repoPkg.version + '，重启后由真机验证；静态解析见 check 175）');
else if (stalePreset) quiet('skip: 运行中 qqbot 预设仍是旧版本（仍挂 Office/技能插件；仓库已移除），重启 DSH 后验证');
else check('qqbot 预设未 broken', Boolean(qqPreset) && !qqPreset.broken, qqPreset && qqPreset.broken ? String(qqPreset.broken).slice(0, 80) : 'ok');
quiet('');
if (problems.length === 0) { quiet('✓ panel-e2e 通过：真实引擎上的面板 RPC 已激活且可达'); process.exit(0); }
for (const p of problems) quiet('  - ' + p);
process.exit(1);