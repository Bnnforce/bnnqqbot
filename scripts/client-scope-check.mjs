#!/usr/bin/env node
/**
 * client-scope — 面板 client.js 的未定义标识符静态扫描（防「白屏」回归）
 *
 * 背景（2026-12-21 真机事故，3.7.94）：玩法页新增的 playCopied / playMsg / copyPlayCmd
 * 只在 JSX 里引用，忘了在 BnnSection 里声明 state。语法检查能过、自检能过，
 * 但浏览器一渲染就抛 ReferenceError: playMsg is not defined，
 * 整个 main 槽位崩溃 —— 真机表现是**设置页一片黑，只剩左上角一个小图标**。
 *
 * 这个脚本用 acorn 做作用域分析，扫描 client.js 里所有未声明的标识符引用；
 * 自检 client-scope 要求结果为 0。acorn 从 DSH 安装目录解析（发布包不带它），
 * 解析不到就跳过（退出码 0 并打印 skip），不阻断没有 DSH 的环境。
 *
 *   node scripts/client-scope-check.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLIENT = process.env.BNN_CLIENT_JS ? String(process.env.BNN_CLIENT_JS) : join(ROOT, 'lib', 'client.js');

const ACORN_CANDIDATES = [
  process.env.DSH_ACORN_PATH,
  join(ROOT, 'node_modules', 'acorn'),
  '/data/user/0/com.dsharnessmobile.shell/files/usr/lib/node_modules/@deepseek-ai/dsh/node_modules/acorn',
  '/usr/lib/node_modules/@deepseek-ai/dsh/node_modules/acorn',
  '/usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/acorn',
].filter(Boolean);

function loadAcorn() {
  for (const p of ACORN_CANDIDATES) {
    try {
      const req = createRequire(import.meta.url);
      if (existsSync(join(p, 'package.json')) || p.endsWith('.js')) return req(p);
    } catch { /* 试下一个 */ }
  }
  return null;
}

const acorn = loadAcorn();
if (!acorn) {
  console.log('client-scope: 跳过（找不到 acorn；仅开发/自检环境可用）');
  process.exit(0);
}

const src = readFileSync(CLIENT, 'utf8');
let ast;
try {
  ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true });
} catch (error) {
  console.error('client-scope: client.js 解析失败：' + (error instanceof Error ? error.message : String(error)));
  process.exit(1);
}

/** 浏览器/运行环境自带的全局名（不是未定义）。 */
const GLOBALS = new Set([
  'window', 'globalThis', 'document', 'console', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
  'fetch', 'navigator', 'location', 'localStorage', 'sessionStorage', 'Promise', 'JSON', 'Math', 'Date',
  'Number', 'String', 'Boolean', 'Array', 'Object', 'Error', 'TypeError', 'RangeError', 'SyntaxError', 'Map',
  'Set', 'WeakMap', 'WeakSet', 'RegExp', 'URL', 'URLSearchParams', 'undefined', 'NaN', 'Infinity',
  'requestAnimationFrame', 'cancelAnimationFrame', 'FileReader', 'File', 'Blob', 'FormData', 'Intl', 'Symbol',
  'module', 'exports', 'require', 'process', 'structuredClone', 'alert', 'confirm', 'prompt',
  'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'CustomEvent', 'Event', 'DOMException', 'Node',
  'TextEncoder', 'TextDecoder', 'AbortController', 'encodeURIComponent', 'decodeURIComponent', 'isFinite',
  'isNaN', 'parseInt', 'parseFloat', 'queueMicrotask', 'performance', 'crypto', 'atob', 'btoa', 'history',
  'screen', 'CSS', 'getComputedStyle', 'Image', 'Audio', 'Worker', 'self', 'global', 'Function', 'Proxy',
  'Reflect', 'ClipboardItem', 'MediaQueryList', 'requestIdleCallback', 'cancelIdleCallback',
]);

function collectPattern(p, names) {
  if (!p) return;
  if (p.type === 'Identifier') names.add(p.name);
  else if (p.type === 'ObjectPattern') for (const pr of p.properties) collectPattern(pr.value || pr.argument, names);
  else if (p.type === 'ArrayPattern') for (const e of p.elements) collectPattern(e, names);
  else if (p.type === 'AssignmentPattern') collectPattern(p.left, names);
  else if (p.type === 'RestElement') collectPattern(p.argument, names);
}

/** 收集块/函数体里声明的名字（变量、函数、类）。 */
function bodyNames(body) {
  const names = new Set();
  for (const b of body || []) {
    if (b.type === 'VariableDeclaration') for (const d of b.declarations) collectPattern(d.id, names);
    if ((b.type === 'FunctionDeclaration' || b.type === 'ClassDeclaration') && b.id) names.add(b.id.name);
  }
  return names;
}

const undef = new Map();

function walk(node, scopes, parent) {
  if (!node || typeof node.type !== 'string') return;
  let newScope = scopes;

  if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
    const names = new Set();
    if (node.id && node.id.name) names.add(node.id.name);
    for (const p of node.params) collectPattern(p, names);
    if (node.body && node.body.type === 'BlockStatement') for (const n of bodyNames(node.body.body)) names.add(n);
    newScope = [...scopes, names];
  }
  if (node.type === 'BlockStatement' && !(parent && (parent.type === 'FunctionDeclaration' || parent.type === 'FunctionExpression' || parent.type === 'ArrowFunctionExpression'))) {
    newScope = [...scopes, bodyNames(node.body)];
  }
  if (node.type === 'ForStatement' || node.type === 'ForOfStatement' || node.type === 'ForInStatement') {
    const names = new Set();
    const init = node.init || node.left;
    if (init && init.type === 'VariableDeclaration') for (const d of init.declarations) collectPattern(d.id, names);
    newScope = [...scopes, names];
  }
  if (node.type === 'CatchClause' && node.param) {
    const names = new Set();
    collectPattern(node.param, names);
    newScope = [...scopes, names];
  }
  if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
    const names = new Set();
    if (node.id && node.id.name) names.add(node.id.name);
    newScope = [...scopes, names];
  }

  if (node.type === 'Identifier') {
    const p = parent;
    const isPropKey = p && p.type === 'Property' && p.key === node && !p.computed;
    const isMemberProp = p && p.type === 'MemberExpression' && p.property === node && !p.computed;
    const isLabel = p && (p.type === 'LabeledStatement' || p.type === 'BreakStatement' || p.type === 'ContinueStatement');
    const isDeclName = p && (
      (p.type === 'VariableDeclarator' && p.id === node)
      || ((p.type === 'FunctionDeclaration' || p.type === 'FunctionExpression' || p.type === 'ClassDeclaration' || p.type === 'ClassExpression') && p.id === node)
      || (p.type === 'CatchClause' && p.param === node)
      || p.type === 'ImportSpecifier' || p.type === 'ImportDefaultSpecifier' || p.type === 'ImportNamespaceSpecifier'
      || (p.type === 'PropertyDefinition' && p.key === node)
      || (p.type === 'MethodDefinition' && p.key === node)
      || (p.type === 'Property' && p.value === node && p.shorthand === true && false)
    );
    if (isPropKey || isMemberProp || isLabel || isDeclName) return;
    const ok = scopes.some((s) => s.has(node.name)) || GLOBALS.has(node.name);
    if (!ok && !undef.has(node.name)) undef.set(node.name, node.start);
    return;
  }

  for (const k of Object.keys(node)) {
    if (k === 'loc' || k === 'start' || k === 'end' || k === 'range') continue;
    const v = node[k];
    if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') walk(c, newScope, node); }
    else if (v && typeof v.type === 'string') walk(v, newScope, node);
  }
}

walk(ast, [new Set()], null);

const list = [...undef.entries()].map(([name, pos]) => {
  const line = src.slice(0, pos).split('\n').length;
  return { name, line };
});
if (list.length === 0) {
  console.log('✓ client-scope：client.js 未定义标识符 = 0（不会因 ReferenceError 白屏）');
  process.exit(0);
}
for (const u of list) console.error('✗ 未定义标识符：' + u.name + '（client.js:' + u.line + '）');
console.error('client-scope: 发现 ' + list.length + ' 个未定义标识符（运行时会 ReferenceError → 白屏）');
process.exit(1);
