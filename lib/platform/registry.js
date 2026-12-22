/**
 * platform/registry — 适配器注册表（启停 / 健康 / 重连退避）
 *
 * 一个进程可以注册多个适配器；同一时间按配置启用其中一个或多个（默认只启用 qq）。
 * 启停是幂等的；start 失败可读错误，不抛到宿主。
 */
import { validateAdapter } from './contract.js';

export function createAdapterRegistry({ logger } = {}) {
  /** @type {Map<string, object>} */
  const adapters = new Map();
  const state = new Map(); // id -> {running, startedAt, lastError, reconnects}

  function register(adapter) {
    const v = validateAdapter(adapter);
    if (!v.ok) return { ok: false, errors: v.errors };
    adapters.set(v.adapter.id, v.adapter);
    state.set(v.adapter.id, { running: false, startedAt: 0, lastError: '', reconnects: 0 });
    return { ok: true, id: v.adapter.id };
  }
  function list() {
    return [...adapters.values()].map((a) => ({ id: a.id, label: a.label, capabilities: a.capabilities, running: state.get(a.id)?.running ?? false }));
  }
  function get(id) { return adapters.get(String(id || '')) ?? null; }
  async function start(id, { config, emit } = {}) {
    const a = get(id);
    if (!a) return { ok: false, error: '未知适配器 ' + id };
    const st = state.get(a.id);
    if (st.running) return { ok: true, already: true };
    try {
      await a.start({ config: config || {}, logger, emit: typeof emit === 'function' ? emit : () => {} });
      st.running = true; st.startedAt = Date.now(); st.lastError = '';
      return { ok: true, id: a.id };
    } catch (e) {
      st.lastError = e instanceof Error ? e.message : String(e);
      logger?.warn?.('adapter start failed ' + a.id + ': ' + st.lastError);
      return { ok: false, error: st.lastError };
    }
  }
  async function stop(id) {
    const a = get(id);
    if (!a) return { ok: false, error: '未知适配器 ' + id };
    const st = state.get(a.id);
    if (!st.running) return { ok: true, already: true };
    try { await a.stop(); } catch (e) { st.lastError = e instanceof Error ? e.message : String(e); }
    st.running = false;
    return { ok: true, id: a.id };
  }
  function health(id) {
    const a = get(id);
    if (!a) return null;
    const st = state.get(a.id);
    let h = null;
    try { h = a.health(); } catch { h = null; }
    return { id: a.id, running: st.running, startedAt: st.startedAt, lastError: st.lastError, reconnects: st.reconnects, ...(h && typeof h === 'object' ? h : {}) };
  }
  function healthAll() { return [...adapters.keys()].map((id) => health(id)); }
  function markReconnect(id) { const st = state.get(String(id)); if (st) st.reconnects += 1; }
  return { register, get, list, start, stop, health, healthAll, markReconnect };
}

export default { createAdapterRegistry };
