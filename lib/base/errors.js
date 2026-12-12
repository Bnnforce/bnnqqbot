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
