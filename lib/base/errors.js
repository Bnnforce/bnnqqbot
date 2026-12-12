/**
 * base/errors — 玩法/商店类错误码与构造器
 *
 * 旧实现里 `points.js` / `lottery` / `pairing` 一直引用 `ERR` 和 `shopErr`，
 * 但这两个符号从未在仓库里定义（迁移时漏了文件），导致这些玩法一调用就
 * `ERR is not defined`。这里补上最小实现。
 *
 * @module dsh-bnnqqbot/base/errors
 */

/** 错误码 */
export const ERR = Object.freeze({
  INVALID_ARG: 'INVALID_ARG',
  CONFIG_INVALID: 'CONFIG_INVALID',
  STORE_WRITE_FAILED: 'STORE_WRITE_FAILED',
  ALREADY_DONE: 'ALREADY_DONE',
  GAME_CAP: 'GAME_CAP',
  OUT_OF_STOCK: 'OUT_OF_STOCK',
  INSUFFICIENT: 'INSUFFICIENT',
  NOT_FOUND: 'NOT_FOUND',
});

/**
 * 造一个带 code 的错误。
 *
 * @param {string} code 错误码（ERR 里的值）
 * @param {string} message 人读信息
 * @param {object} [detail] 附加信息，挂到 error.detail
 * @returns {Error & {code:string, detail:object}}
 */
export function shopErr(code, message, detail = {}) {
  const error = new Error(String(message ?? code));
  error.name = 'ShopError';
  error.code = String(code ?? 'UNKNOWN');
  error.detail = detail && typeof detail === 'object' ? detail : {};
  return error;
}

/** 判断是不是玩法类错误，取出 code */
export function codeOf(error) {
  return error && typeof error === 'object' && typeof error.code === 'string' ? error.code : '';
}

/** 常见技术错误的友好说法（给用户看的，不暴露内部细节） */
const FRIENDLY = [
  [/ENOENT|no such file/i, '相关数据文件还不存在（可能是还没开始积累）'],
  [/EACCES|EPERM|permission denied/i, '没有文件权限（检查数据目录权限）'],
  [/ENOSPC|no space/i, '存储空间满了'],
  [/ETIMEDOUT|timeout|timed out/i, '操作超时了（网络或模型响应慢）'],
  [/ECONNREFUSED|ENOTFOUND|ECONNRESET/i, '网络连接失败'],
  [/is not a function|is not defined/i, '内部实现出错（版本不匹配，需要重启）'],
  [/cannot read propert/i, '内部实现出错（数据结构不符合预期）'],
];

/**
 * 把异常转成给用户看的一句话。
 *
 * 原则：**不把技术细节丢给用户**（ENOENT / TypeError 这种没人看得懂），
 * 但要保留可诊断性 —— 认出来的映射成人话，认不出来的原样返回并截断。
 *
 * @param {unknown} error
 * @param {string} [fallback]
 * @returns {string}
 */
export function friendlyError(error, fallback = '操作失败') {
  if (error === undefined || error === null) return fallback;
  const raw = error instanceof Error ? (error.message || error.name) : String(error);
  const text = String(raw || '').trim();
  if (!text) return fallback;
  for (const [re, human] of FRIENDLY) {
    if (re.test(text)) return human;
  }
  // 认不出来的截断，避免把整段堆栈甩给用户
  return text.length > 80 ? text.slice(0, 80) + '…' : text;
}
