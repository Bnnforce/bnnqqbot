#!/usr/bin/env node
/**
 * client-render-check — 面板组件「最小渲染」冒烟（防 ReferenceError / 运行时白屏）
 *
 * 背景（2026-12-21 真机事故，3.7.94）：playMsg 未声明 → 浏览器渲染 main 槽位时抛
 * ReferenceError，整个设置页黑屏。语法检查与 client-scope 都能抓未定义标识符，
 * 但「声明了却用错」「组件内调用不存在的方法」这类运行时错误只有真渲染才暴露。
 *
 * 做法：不依赖浏览器/React 真实实现 —— 用最小 react mock + 最小 ctx mock 加载
 * lib/client.js，注册全部席位，然后把每个注册组件渲染一遍，捕获异常。
 *
 *   node scripts/client-render-check.mjs
 *   BNN_CLIENT_JS=/path/to/client.js node scripts/client-render-check.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLIENT = process.env.BNN_CLIENT_JS ? String(process.env.BNN_CLIENT_JS) : join(ROOT, 'lib', 'client.js');
const bundle = readFileSync(CLIENT, 'utf8');

// ---- 最小 React mock：hooks 返回初值，不触发重渲染 ----
const effects = [];
const react = {
  Fragment: 'FRAGMENT',
  createElement(type, props, ...children) {
    return { type, props: { ...(props || {}), children: children.length <= 1 ? children[0] : children } };
  },
  useState(init) { const v = typeof init === 'function' ? init() : init; return [v, () => {}]; },
  useEffect(fn) { effects.push(fn); },
  useCallback(fn) { return fn; },
  useMemo(fn) { return fn(); },
  useRef(v) { return { current: v }; },
  useSyncExternalStore(_s, get) { try { return get(); } catch { return null; } },
  useId() { return 'id'; },
};
const primitives = new Proxy({}, { get: () => function Primitive() { return null; } });

let captured = null;
const win = {
  __ModuleLoader__: { load: (m) => { captured = m; } },
  addEventListener() {}, removeEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  localStorage: { getItem: () => null, setItem() {} },
  navigator: {},
  location: { href: 'http://127.0.0.1:4145/' },
};
const doc = {
  head: { appendChild() {} }, body: { appendChild() {} },
  createElement: () => ({ dataset: {}, style: {}, remove() {}, setAttribute() {}, textContent: '' }),
  getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
  addEventListener() {}, removeEventListener() {}, documentElement: { style: {} },
};
const noopConsole = { log() {}, warn() {}, error() {}, debug() {} };
try {
  new Function('window', 'globalThis', 'document', 'localStorage', 'navigator', 'location', 'console', bundle)(
    win, win, doc, win.localStorage, win.navigator, win.location, noopConsole,
  );
} catch (error) {
  console.error('✗ client-render：bundle 加载抛错：' + (error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
if (!captured || typeof captured.factory !== 'function') {
  console.error('✗ client-render：bundle 没有调用 __ModuleLoader__.load');
  process.exit(1);
}
let exported;
try {
  exported = captured.factory((name) => (name === 'react' ? react : primitives));
} catch (error) {
  console.error('✗ client-render：factory 抛错：' + (error instanceof Error ? error.message : String(error)));
  process.exit(1);
}

// ---- 最小 ctx mock：收集所有席位注册 ----
const registered = {};
const slots = {
  inject(_name, cb) { return cb(); },
  register(def, comp) {
    const key = def.name + ':' + (def.id || def.key || '');
    registered[key] = { def, comp };
    return () => {};
  },
};
const ctx = {
  slots,
  sidebarRightTabs: { register(def) { registered['tab:' + def.id] = { def, comp: null }; return () => {}; } },
  connection: {},
  effect(fn) { fn(); },
  inject(_names, cb) { return cb({ slots, layout: { selectPanel() {} } }); },
};
try {
  exported.apply(ctx);
} catch (error) {
  console.error('✗ client-render：apply 抛错：' + (error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
const keys = Object.keys(registered);
if (keys.length === 0) {
  console.error('✗ client-render：没有注册任何席位');
  process.exit(1);
}

// ---- 递归渲染（最多 60 层，避免死循环） ----
const errors = [];
function render(node, depth = 0) {
  if (node === null || node === undefined || node === false || node === true) return;
  if (typeof node === 'string' || typeof node === 'number') return;
  if (Array.isArray(node)) { for (const c of node) render(c, depth); return; }
  if (depth > 60) return;
  const { type, props } = node;
  if (typeof type === 'function') {
    let out;
    try { out = type(props || {}); } catch (error) { errors.push((error && error.message) || String(error)); return; }
    render(out, depth + 1);
    return;
  }
  if (type === 'FRAGMENT') { render(props.children, depth); return; }
  if (props && props.children !== undefined) render(props.children, depth + 1);
}

let rendered = 0;
const failed = [];
for (const key of keys) {
  const comp = registered[key].comp;
  if (typeof comp !== 'function') continue;
  errors.length = 0;
  try { render(react.createElement(comp, {})); } catch (error) { errors.push((error && error.message) || String(error)); }
  rendered += 1;
  if (errors.length > 0) failed.push(key + ' → ' + errors.slice(0, 2).join(' | '));
}
// 渲染期 effect 也跑一遍（catch 同步异常；异步拒绝忽略）
for (const fn of effects) {
  try { const r = fn(); if (r && typeof r.then === 'function') r.catch(() => {}); } catch (error) {
    failed.push('effect → ' + ((error && error.message) || String(error)));
  }
}

if (failed.length === 0) {
  console.log('✓ client-render：' + rendered + ' 个面板组件全部渲染通过（无运行时异常）');
  process.exit(0);
}
for (const f of failed) console.error('✗ ' + f);
console.error('client-render: ' + failed.length + ' 个组件渲染失败（真机会白屏/缺块）');
process.exit(1);
