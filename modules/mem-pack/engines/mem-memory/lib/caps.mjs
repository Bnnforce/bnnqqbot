/**
 * mem-memory/caps — 模块侧能力适配层
 *
 * 群记忆的读写/权限工具依赖基础层能力（kinds / valid / policy / actor / registry）。
 * 模块不能 import 宿主 lib，这里由 index.mjs 注入 ctx.base 后按需取用。
 *
 * 2026-12 合并后：优先走 base.kinds.knowledge（统一知识记忆库）；
 * 旧测试/宿主没注入 knowledge 时回退到 base.kinds.memory。
 *
 * @module mem-memory/lib/caps
 */

/** @type {null | {kinds:object, valid:object, dataPolicy:object, actor:object, registry:object}} */
let CAPS = null;

export function setCaps(caps) {
  CAPS = caps || null;
}

function need(name) {
  if (!CAPS) throw new Error('群记忆能力未初始化（缺少 ctx.base 能力）');
  return CAPS[name];
}

function memKind() {
  const k = need('kinds');
  return (k && k.knowledge) || k.memory;
}

export const readMemory = (deps, gid, maxChars) => memKind().readMemory(deps, gid, maxChars);
export const appendMemory = (deps, gid, line) => {
  const k = need('kinds');
  return k.knowledge ? k.knowledge.appendMemory(deps, gid, line, { source: 'memory' }) : k.memory.appendMemory(deps, gid, line);
};
export const toMemoryLine = (raw) => {
  const k = need('kinds');
  return k.knowledge ? k.knowledge.toMemoryLine(raw) : k.memory.toMemoryLine(raw);
};
export const assertId = (...args) => need('valid').assertId(...args);
export const assertText = (...args) => need('valid').assertText(...args);
export const getEntry = (...args) => need('registry').getEntry(...args);
export const canWrite = (...args) => need('dataPolicy').canWrite(...args);
export const denyMessage = (...args) => need('dataPolicy').denyMessage(...args);
export const ownerIdsOf = (...args) => need('actor').ownerIdsOf(...args);
export const rulesOf = (...args) => need('actor').rulesOf(...args);
export const resolveRequestedBy = (...args) => need('actor').resolveRequestedBy(...args);
export const currentGroupIdOf = (deps, exec) => { try { return (deps && typeof deps.currentGroupId === 'function' ? deps.currentGroupId(exec && exec.agent) : '') || ''; } catch { return ''; } };
