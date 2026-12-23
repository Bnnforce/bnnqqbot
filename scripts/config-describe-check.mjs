#!/usr/bin/env node
/**
 * config-describe-check — 配置描述与 schema 的四向一致性。
 *
 * 断言：schema 顶层键全部有 meta；分组/层级合法；枚举有取值；
 * 敏感键不进 config surface；describe 不返回当前值/凭据；
 * 每个配置组都能映射到面板里的页面。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigSchema } from '../lib/config.js';
import { describeConfigSchema, CONFIG_GROUPS } from '../lib/config-meta.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fail = (msg) => { console.error('✗ config-describe：' + msg); process.exitCode = 1; };
const ok = (msg) => console.log('✓ ' + msg);

const schemaKeys = Object.keys(ConfigSchema.dict || {});
const desc = describeConfigSchema();
const fields = desc.fields || [];
const groups = desc.groups || [];

if (!schemaKeys.length) fail('schema 为空');
const covered = new Set(fields.map((f) => f.path));
const missing = schemaKeys.filter((k) => !covered.has(k));
if (missing.length) fail('describe 漏 schema 键：' + missing.join(', '));
if (fields.length !== schemaKeys.length) fail('顶层字段数与 schema 不一致：' + fields.length + ' vs ' + schemaKeys.length);

const tierOk = new Set(['basic', 'advanced', 'danger']);
const surfaceOk = new Set(['config', 'platform', 'account']);
const domainOk = new Set(['dialog', 'system', 'connect', 'settings']);
const groupIds = new Set(groups.map((g) => g.id));
for (const g of groups) {
  if (!domainOk.has(g.domain)) fail('组 ' + g.id + ' 域名非法：' + g.domain);
  if (!g.label) fail('组 ' + g.id + ' 缺 label');
}

let leafCount = 0;
const walk = (list) => {
  for (const f of list || []) {
    if (!f.path || !f.type) fail('字段缺 path/type：' + JSON.stringify(f).slice(0, 80));
    if (!tierOk.has(f.tier)) fail('字段 ' + f.path + ' 层级非法：' + f.tier);
    if (!surfaceOk.has(f.surface)) fail('字段 ' + f.path + ' surface 非法：' + f.surface);
    if (!groupIds.has(f.group)) fail('字段 ' + f.path + ' 组不存在：' + f.group);
    if (f.type === 'object') walk(f.fields);
    else {
      leafCount += 1;
      if (f.type === 'enum' && (!Array.isArray(f.values) || f.values.length === 0)) fail('枚举 ' + f.path + ' 没有取值');
      if (/(?:^|\.)(token|botToken|appSecret)$/.test(f.path) && f.surface === 'config') fail('敏感键进了可编辑索引：' + f.path);
    }
  }
};
walk(fields);
if (leafCount < 60) fail('叶子字段过少：' + leafCount);

if (JSON.stringify(desc).includes('accessRevision')) fail('describe 不应包含运行时版本号');
if ('values' in desc || 'config' in desc) fail('describe 不应返回当前值');

if (fields.find((f) => f.path === 'replyGate')?.default !== 'smart') fail('replyGate 默认值没有从 schema 带出');
if (fields.find((f) => f.path === 'dataRoot')?.tier !== 'danger') fail('dataRoot 应为 danger 层');
const tierTotals = { basic: 0, advanced: 0, danger: 0 };
const countTier = (list) => { for (const f of list || []) { if (f.type === 'object') countTier(f.fields); else if (f.surface === 'config') tierTotals[f.tier] = (tierTotals[f.tier] || 0) + 1; } };
countTier(fields);
if (tierTotals.basic < 30 || tierTotals.danger < 3) fail('层级分布异常：' + JSON.stringify(tierTotals));
if (tierTotals.advanced < 10) fail('进阶层过少（折叠没有意义）：' + tierTotals.advanced);
const flat = [];
const collect = (list) => { for (const f of list || []) { if (f.type === 'object') collect(f.fields); else flat.push(f); } };
collect(fields);
for (const [path, def] of [['media.downloadTimeoutMs', 120000], ['media.downloadConcurrency', 2], ['media.cleanupIntervalMin', 60], ['backup.maxFiles', 5000], ['backup.maxTotalMB', 64], ['backup.maxFileMB', 8], ['dedup.ttlMin', 10], ['dedup.maxEntries', 2000], ['outbox.maxItems', 200], ['outbox.maxAttempts', 5], ['send.ratePerSec', 5], ['send.burst', 10], ['send.chunkGapMs', 300], ['diag.maxKB', 256], ['diag.keepLines', 200], ['recentMedia.windowSec', 120], ['recentMedia.maxImages', 3], ['newcomer.gapMin', 10], ['newcomer.dailyCap', 5], ['pairing.codeTtlMin', 10], ['pairing.maxPending', 20], ['followupClosingHints', ['先去忙', '先这样', '回头聊', '不聊了', '拜拜', '晚安']], ['llm.timeoutMs', 20000], ['llm.maxTokens', 800], ['llm.retries', 1], ['qq.startRetrySecs', [5, 15, 30]], ['onebot.scanPorts', [3001, 6700, 6701, 8080, 8081, 3000, 18080, 2536]], ['platforms.telegram.pollTimeoutSec', 50], ['platforms.telegram.apiTimeoutMs', 25000], ['platforms.satori.pingIntervalMs', 10000], ['platforms.satori.reconnectMs', 2000]]) {
  const f = flat.find((x) => x.path === path);
  if (!f) fail('缺新增配置键：' + path);
  else if (JSON.stringify(f.default) !== JSON.stringify(def)) fail(path + ' 默认值应为 ' + JSON.stringify(def) + '，实际 ' + JSON.stringify(f.default));
}

const cli = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
for (const id of ['access', 'chat', 'model', 'media', 'platform', 'data', 'system']) {
  if (!new RegExp('\\["' + id + '", "').test(cli)) fail('客户端缺少配置页 ' + id);
}
for (const g of CONFIG_GROUPS) {
  if (g.id === 'platform') continue;
  if (!g.label) fail('组缺 label：' + g.id);
}

if (process.exitCode === 1) {
  console.error('config-describe: 一致性校验失败');
} else {
  ok('config-describe：' + schemaKeys.length + ' 个顶层键 / ' + leafCount + ' 个叶子 / ' + groups.length + ' 个组与面板一致，凭据不进索引');
}