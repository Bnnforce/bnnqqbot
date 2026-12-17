// 阶段回归测试（dev 资产；发布包 files 不含 scripts/，不进 tgz）
import { fileURLToPath as __f2u } from 'node:url';
import { dirname as __dn, resolve as __rs } from 'node:path';
const __REPO__ = __rs(__dn(__f2u(import.meta.url)), '..', '..');
import { readFileSync } from 'node:fs';
const NEW = __REPO__;
let pass = 0, fail = 0;
const ok = (n, c, d='') => { if (c) { pass++; console.log('  ✓', n, d); } else { fail++; console.log('  ✗', n, d); } };

// 最小浏览器环境：捕获 __ModuleLoader__ 注册的 factory，用桩 React 执行一遍
const src = readFileSync(NEW + '/lib/client.js', 'utf8');
let loaded = null;
globalThis.window = { __ModuleLoader__: { load(mod) { loaded = mod; } } };
globalThis.document = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {}, createElement() { return { style: {}, setAttribute() {}, appendChild() {} }; }, head: { appendChild() {} }, getElementById() { return null; }, body: { appendChild() {} } };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test' }, configurable: true }); } catch {}
const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  Fragment: 'Fragment',
  useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  useRef: (v) => ({ current: v }),
  useSyncExternalStore: (sub, get) => get(),
  useId: () => 'id1',
  useReducer: (r, init) => [init, () => {}],
  useContext: () => null,
  createContext: () => ({ Provider: 'Provider' }),
};
const primitives = new Proxy({}, { get: (_, k) => (props) => ({ type: String(k), props: props || {}, children: [] }) });
const require = (name) => {
  if (name === 'react') return React;
  if (name === '@deepseek-ai/dsh-client-ui-primitives') return primitives;
  return {};
};
try {
  // eslint-disable-next-line no-eval
  const fn = new Function('window', 'document', 'navigator', 'react', 'require', src);
  fn(globalThis.window, globalThis.document, globalThis.navigator, React, require);
} catch (e) {
  ok('client.js 顶层执行', false, String(e && e.message));
}
ok('client.js 顶层执行', loaded !== null && typeof loaded.factory === 'function');
try {
  const mod = loaded.factory(require);
  ok('factory 执行成功', mod && typeof mod.apply === 'function' && mod.name === 'im-qqbot-client');
  ok('exports 含 apply/inject/name', Array.isArray(mod.inject) && mod.inject.includes('connection'));
} catch (e) {
  ok('factory 执行成功', false, String(e && e.message));
  console.log(e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : '');
}
console.log('\nRESULT ' + pass + ' pass / ' + fail + ' fail');
process.exit(fail ? 1 : 0);
