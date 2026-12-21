/**
 * base/qq-api — 官方 OpenAPI 门面（不自己造协议）
 *
 * 原则：**官方有的一律走官方**，这里只做「官方接口 + 缓存 + 结构化错误」，不重写协议。
 * 参考：https://bot.q.qq.com/wiki/develop/api-v2/
 *
 * 当前封装：
 *   GET  /v2/groups/{group_openid}/info                        群名 / 简介 / 人数 / 标签
 *   GET  /v2/groups/{group_openid}/members                     群成员（cursor 分页，白名单）
 *   GET  /v2/groups/{group_openid}/bot_state                   机器人角色与管理员能力
 *   GET  /v2/groups/{group_openid}/restrict_chat_setting       禁言状态 + 禁言列表
 *   POST /v2/groups/{group_openid}/restrict_chat_setting       禁言 / 解禁（RFC3339 到期时间）
 *   GET  /v2/groups/{group_openid}/join_request_list           入群申请
 *   POST /v2/groups/{group_openid}/approval_join_request/{id}  审批
 *   POST /v2/groups/{group_openid}/batch_remove_members        批量踢人
 *   GET/PUT /v2/menu                                           全局自定义菜单
 *   GET  /v2/users/{openid}/info                               用户信息
 *   DELETE /v2/groups|users/{id}/messages/{msg_id}             撤回
 *
 * 错误约定（2026-12-17 起）：
 *   所有方法返回 `{ok:true, data}` 或 `{ok:false, error}`。
 *   `error` 保留平台原始字段 `{code, httpStatus, bizCode, bizMessage, message, path}`，
 *   并带 `kind` / `hint`（中文可读原因）。**不再把失败吞成 null** ——
 *   之前所有错误都变 null，工具只能猜「机器人需是群管理员」，
 *   实际是 40103009（禁言时间格式错）也会被说成没权限，误导排查。
 *
 * 权限事实（官方文档）：
 *   · 群信息、群成员、群黑名单 → 错误码 11253「仅白名单机器人可用」
 *   · 禁言、撤回、入群审批、踢人 → 机器人需是群管理员（11703），且对应开关打开
 *     （40103011 机器人关闭 / 40103012 群主关闭）
 *   · 禁言只能操作普通成员（40103004）；到期时间必须是 RFC3339（40103009）
 *   · 群信息 30 QPM / 成员 60 QPM / 禁言 60 QPM → 必须缓存
 *
 * @module dsh-bnnqqbot/base/qq-api
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';

/** 群信息的缓存时长（群名不会秒变） */
const INFO_TTL_MS = 10 * 60 * 1000;
/** 群成员列表缓存时长（变化慢，且有限流） */
const MEMBER_TTL_MS = 5 * 60 * 1000;
/** 群内状态缓存时长（角色/权限可能被群主改，60 秒足够新鲜） */
const BOT_STATE_TTL_MS = 60 * 1000;

/** 平台错误码 → 分类 + 中文说明（含原始码，方便对照官方文档）。 */
const ERROR_HINTS = {
  11253: { kind: 'whitelist', hint: '应用无接口访问权限（11253）：该接口仅白名单机器人可用，需向平台申请' },
  11703: { kind: 'not_admin', hint: '机器人不是群管理员（11703）：需要群主先把机器人设为管理员' },
  40103011: { kind: 'admin_switch_off', hint: '机器人侧管理权限未打开（40103011）：需在 QQ 开放平台 WEB 端打开对应开关' },
  40103012: { kind: 'admin_switch_off', hint: '群主关闭了机器人的管理权限（40103012）：需要群主在群里打开对应权限开关' },
  40103004: { kind: 'target_protected', hint: '目标成员是机器人/群主/管理员，不允许被禁言或解除禁言（40103004）' },
  40103009: { kind: 'bad_param', hint: '请求参数 mute_expire_at 无效（40103009）：必须是 RFC3339 时间' },
  40103002: { kind: 'invalid_member', hint: '无效的 member_id（40103002）：请确认申请人的 openid' },
  40062003: { kind: 'recall_forbidden', hint: '无操作权限（40062003）：机器人不是管理员，或目标消息的发送者不是普通成员（群主/管理员/机器人消息通常不可撤回）' },
  40064004: { kind: 'recall_expired', hint: '已超出消息撤回时限（40064004）：消息发送超过 2 分钟后不可撤回' },
  40064009: { kind: 'recall_already_other', hint: '消息已被其他成员撤回（40064009），无需重复操作' },
  40064010: { kind: 'recall_already_bot', hint: '消息已被本机器人撤回（40064010），无法重复操作' },
  40061001: { kind: 'bad_param', hint: '请求参数无效（40061001）：请检查消息 id / openid 是否正确' },
  50105002: { kind: 'platform_failed', hint: '平台处理失败（50105002）：目标可能不存在，或平台临时故障，请稍后重试' },
  11255: { kind: 'not_found', hint: '资源不存在（11255）：用户/群已注销或不存在' },
  40184001: { kind: 'no_relation', hint: '用户未与机器人建立好友关系（40184001），拿不到用户信息' },
  40034100: { kind: 'rate_limit', hint: '触发平台频率限制（40034100），请稍后再试' },
};

/** 平台错误码提取（ApiError.bizCode 优先；退化从 message 里找 5 位以上码）。 */
function codeOf(error) {
  const direct = Number(error?.bizCode);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const text = error instanceof Error ? error.message : String(error ?? '');
  const m = text.match(/\b(\d{5,})\b/);
  return m ? Number(m[1]) : 0;
}

/**
 * 把 SDK/网络异常整理成统一结构。
 *
 * @param {unknown} error
 * @param {string} [fallbackPath]
 */
export function describeApiError(error, fallbackPath = '') {
  const text = error instanceof Error ? error.message : String(error ?? '');
  const bizCode = codeOf(error);
  const httpStatus = Number(error?.httpStatus ?? 0) || 0;
  const path = String(error?.path ?? fallbackPath ?? '');
  const known = ERROR_HINTS[bizCode];
  let kind = known?.kind;
  let hint = known?.hint;
  if (!kind) {
    if (/network error|fetch failed|timed? ?out|ECONN|ENOTFOUND|socket/i.test(text) || httpStatus === 0) {
      kind = 'network';
      hint = '网络请求失败：请检查网络后重试';
    } else if (httpStatus === 429 || /rate|限流|频繁/i.test(text)) {
      kind = 'rate_limit';
      hint = '触发平台频率限制，请稍后再试';
    } else if (httpStatus >= 500) {
      kind = 'platform_failed';
      hint = '平台服务异常（HTTP ' + httpStatus + '），请稍后重试';
    } else {
      kind = 'platform';
      hint = '平台返回错误' + (bizCode ? '（' + bizCode + '）' : '') + '：' + (text.slice(0, 160) || '未知原因');
    }
  }
  return {
    code: bizCode,
    httpStatus,
    bizCode,
    bizMessage: String(error?.bizMessage ?? ''),
    message: text.slice(0, 400),
    path,
    kind,
    hint,
  };
}

/**
 * 把毫秒时间戳格式化成 RFC3339（带本地时区偏移，如 2026-12-17T10:00:00+08:00）。
 *
 * 官方禁言接口要求 RFC3339；之前传的是 epoch 毫秒字符串，平台报 40103009，
 * 但错误被吞成 null，工具又说「机器人需是群管理员」——线上 12-16 禁言失败的真因。
 *
 * @param {number} ms
 * @returns {string}
 */
export function formatRfc3339(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n)) return '';
  const d = new Date(n);
  const pad = (v) => String(v).padStart(2, '0');
  const off = -d.getTimezoneOffset(); // 东区为正
  const sign = off >= 0 ? '+' : '-';
  const abs = Math.abs(off);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
    + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
    + sign + pad(Math.floor(abs / 60)) + ':' + pad(abs % 60);
}

/**
 * 从 bot_state 响应里解析管理员能力。
 *
 * 官方 bot_state 文档只列了 member_role，但线上响应还带 admin_permissions：
 *   [{ permission:'remove_member'|'recall_others_message'|'at_all_members', group_authorized:boolean }]
 * 群主关闭或机器人侧关闭都会导致 group_authorized=false，具体错误码 40103012 / 40103011。
 *
 * @param {object} state
 */
export function adminCapabilities(state) {
  const role = String(state?.member_role ?? 'member');
  const perms = Array.isArray(state?.admin_permissions) ? state.admin_permissions : [];
  const map = {};
  for (const p of perms) {
    if (p && p.permission) map[String(p.permission)] = p.group_authorized === true;
  }
  const isOwner = role === 'owner';
  const isAdmin = role === 'admin' || isOwner;
  return {
    role,
    isAdmin,
    isOwner,
    canRemoveMember: isOwner || (isAdmin && map.remove_member === true),
    canRecallOthers: isOwner || (isAdmin && map.recall_others_message === true),
    canAtAll: isOwner || (isAdmin && map.at_all_members === true),
    permissions: map,
  };
}

/**
 * 造官方 API 门面。
 *
 * @param {{getBot:Function, logger?:object}} p
 */
export function createQqApi({ getBot, logger } = {}) {
  const infoCache = new Map();
  const memberCache = new Map();
  /** 仅缓存 11253（白名单）类不可用端点，避免反复打无权限请求；管理员权限不缓存（可能被群主打开）。 */
  const denied = new Set();
  /** 最近一次失败（按 method+path 记，诊断用；成功即清） */
  const lastErrors = new Map();

  function botOrNull() {
    try {
      const bot = getBot?.();
      return bot && typeof bot.apiRequest === 'function' ? bot : null;
    } catch {
      return null;
    }
  }

  /** 构造失败结果（参数校验 / 未就绪等本地错误）。 */
  function fail(kind, hint, extra = {}) {
    return {
      ok: false,
      error: {
        code: 0, httpStatus: 0, bizCode: 0, bizMessage: '', message: hint, path: '', kind, hint, ...extra,
      },
    };
  }

  /**
   * 带缓存 + 结构化错误的调用。
   *
   * @param {{key:string, cache:Map|null, ttl:number, method:string, path:string, body?:object, mutable?:boolean}} p
   * @returns {Promise<{ok:true, data:any}|{ok:false, error:object}>}
   */
  async function call({ key, cache, ttl, method, path, body, mutable = false }) {
    const dedupeKey = method + ' ' + path;
    if (denied.has(dedupeKey)) {
      return fail('whitelist', ERROR_HINTS[11253].hint + '（已标记，本次未重复请求）', { code: 11253, bizCode: 11253, path });
    }

    if (cache !== null && !mutable) {
      const hit = cache.get(key);
      const now = Date.now();
      if (hit !== undefined && now - hit.at < ttl) return { ok: true, data: hit.value };
      // L9：过期的顺手删掉（之前只判 TTL 不淘汰，条目随群/用户数只增不减）
      if (hit !== undefined) cache.delete(key);
    }

    const bot = botOrNull();
    if (bot === null) return fail('not_ready', '机器人尚未连接，官方接口暂不可用', { path });

    try {
      const data = await bot.apiRequest(method, path, body);
      if (cache !== null) {
        // L9：缓存有界（256 条），满了先清过期再丢最旧
        if (cache.size >= 256 && !cache.has(key)) {
          const now2 = Date.now();
          for (const [k, v] of cache) if (now2 - v.at >= ttl) cache.delete(k);
          while (cache.size >= 256) { const first = cache.keys().next().value; cache.delete(first); }
        }
        cache.set(key, { at: Date.now(), value: data });
      }
      lastErrors.delete(dedupeKey);
      return { ok: true, data };
    } catch (error) {
      const e = describeApiError(error, path);
      lastErrors.set(dedupeKey, e);
      if (e.kind === 'whitelist') {
        denied.add(dedupeKey);
        logger?.warn?.('[官方接口] ' + path + ' 无访问权限（11253），已降级；如需启用请向平台申请白名单');
      } else if (e.kind === 'not_admin' || e.kind === 'admin_switch_off') {
        logger?.warn?.('[官方接口] ' + path + ' 需要群管理员权限：' + e.hint);
      } else {
        logger?.debug?.('[官方接口] ' + method + ' ' + path + ' 失败：' + e.message);
      }
      return { ok: false, error: e };
    }
  }

  /**
   * 把本地图片上传成 markdown 可引用的素材。
   *
   * 官方流程（server-inter/message/material-management.md）：
   *   1. POST /v2/media-images/prepare  申请（要 md5/sha1）
   *   2. PUT  <presigned_url>           直传二进制（外部 COS，不走 apiRequest）
   *   3. POST /v2/media-images/complete 完成，拿 qqbot-media:// 引用
   *
   * 为什么需要这步：markdown 里不能直接引用本地文件或公网外的地址，
   * 平台发的引用是 qqbot-media://image/v1/<token>，发送时自动转存。
   *
   * @param {string} filePath 本地图片绝对路径
   * @returns {Promise<{ok:boolean, url?:string, imageId?:string, error?:string}>}
   */
  async function uploadMarkdownImage(filePath) {
    const p = String(filePath ?? '');
    if (!p || !existsSync(p)) return { ok: false, error: '图片不存在：' + p };

    let buf;
    let size;
    try {
      buf = readFileSync(p);
      size = statSync(p).size;
    } catch (error) {
      return { ok: false, error: '读图片失败：' + (error instanceof Error ? error.message : String(error)) };
    }
    if (size > 10 * 1024 * 1024) return { ok: false, error: '图片超过 10MB' };

    // 扩展名 → MIME（官方要求扩展名与 Content-Type 一致）
    const ext = (p.split('.').pop() || '').toLowerCase();
    const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
    const contentType = MIME[ext];
    if (!contentType) return { ok: false, error: '不支持的格式：' + ext };

    const md5 = createHash('md5').update(buf).digest('hex');
    const sha1 = createHash('sha1').update(buf).digest('hex');
    const fileName = p.split('/').pop() || ('image.' + ext);

    const bot = botOrNull();
    if (bot === null) return { ok: false, error: '机器人未就绪' };

    // ① prepare
    let prep;
    try {
      prep = await bot.apiRequest('POST', '/v2/media-images/prepare', {
        file_name: fileName,
        file_size: size,
        content_type: contentType,
        md5,
        sha1,
      });
    } catch (error) {
      return { ok: false, error: 'prepare 失败：' + (error instanceof Error ? error.message : String(error)) };
    }
    const uploadId = String(prep?.upload_id ?? '');
    const presigned = String(prep?.presigned_url ?? '');
    if (!uploadId || !presigned) return { ok: false, error: 'prepare 没返回 upload_id/presigned_url' };

    // ② PUT 到预签名 URL（外部 COS，Content-Type 必须与声明一致，否则 403）
    let etag = '';
    try {
      const put = await fetch(presigned, {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: buf,
      });
      if (!put.ok) return { ok: false, error: 'PUT 上传失败：HTTP ' + put.status };
      etag = String(put.headers.get('etag') || '').replace(/"/g, '');
    } catch (error) {
      return { ok: false, error: 'PUT 上传失败：' + (error instanceof Error ? error.message : String(error)) };
    }

    // ③ complete（md5 要传 COS 的 ETag；有些环境不暴露 ETag，回退用本地 md5）
    let done;
    try {
      done = await bot.apiRequest('POST', '/v2/media-images/complete', {
        upload_id: uploadId,
        md5: etag || md5,
      });
    } catch (error) {
      return { ok: false, error: 'complete 失败：' + (error instanceof Error ? error.message : String(error)) };
    }
    const url = String(done?.url ?? '');
    if (!url) return { ok: false, error: 'complete 没返回引用 url' };
    return { ok: true, url, imageId: String(done?.image_id ?? '') };
  }

  return {
    /** 上传本地图片为 markdown 素材（模块用） */
    uploadMarkdownImage,

    /**
     * 群信息（11253 白名单）。
     *
     * @param {string} groupOpenid
     * @returns {Promise<{ok:true,data:object}|{ok:false,error:object}>}
     */
    groupInfo(groupOpenid) {
      const id = String(groupOpenid ?? '');
      if (!id) return Promise.resolve(fail('bad_param', '缺 group_id'));
      return call({
        key: id,
        cache: infoCache,
        ttl: INFO_TTL_MS,
        method: 'GET',
        path: '/v2/groups/' + encodeURIComponent(id) + '/info',
      });
    },

    /** 群名（拿不到返回空串；内部调用方只关心名字）。 */
    async groupName(groupOpenid) {
      const r = await this.groupInfo(groupOpenid);
      return r.ok ? String(r.data?.group_name ?? '').trim() : '';
    },

    /**
     * 机器人在群内的状态（角色 / 管理员能力 / 是否被禁言等）。
     *
     * 官方：GET /v2/groups/{group_openid}/bot_state，30 QPM。
     * 线上响应含 member_role 与 admin_permissions（官方文档未列后者，但实测返回）。
     *
     * @param {string} groupOpenid
     */
    botState(groupOpenid) {
      const id = String(groupOpenid ?? '');
      if (!id) return Promise.resolve(fail('bad_param', '缺 group_id'));
      return call({
        key: 'state:' + id,
        cache: infoCache,
        ttl: BOT_STATE_TTL_MS,
        method: 'GET',
        path: '/v2/groups/' + encodeURIComponent(id) + '/bot_state',
      });
    },

    /**
     * 管理员能力预检：查 bot_state → 解析角色/权限。
     *
     * 返回 {known:true, ...adminCapabilities} 或 {known:false, error}。
     * 预检失败（网络/白名单）不阻断后续操作 —— 以平台真实返回为准。
     *
     * @param {string} groupOpenid
     */
    async adminCheck(groupOpenid) {
      const r = await this.botState(groupOpenid);
      if (!r.ok) return { known: false, error: r.error };
      return { known: true, state: r.data, ...adminCapabilities(r.data) };
    },

    /**
     * 入群申请列表（机器人需是群管理员）。
     *
     * 官方：GET /v2/groups/{gid}/join_request_list，30 QPM，单页最大 50。
     *
     * @param {{groupOpenid:string, cursor?:string, limit?:number}} p
     */
    joinRequests({ groupOpenid, cursor = '', limit = 20 } = {}) {
      const id = String(groupOpenid ?? '');
      if (!id) return Promise.resolve(fail('bad_param', '缺 group_id'));
      const q = ['limit=' + encodeURIComponent(String(Math.min(50, Math.max(1, Number(limit) || 20))))];
      if (cursor) q.push('cursor=' + encodeURIComponent(String(cursor)));
      return call({
        key: 'join:' + id + ':' + cursor,
        cache: null,
        ttl: 0,
        method: 'GET',
        path: '/v2/groups/' + encodeURIComponent(id) + '/join_request_list?' + q.join('&'),
      });
    },

    /**
     * 审批入群申请（机器人需是群管理员）。
     *
     * 官方：POST /v2/groups/{gid}/approval_join_request/{member_openid}，60 QPM。
     *
     * @param {{groupOpenid:string, memberOpenid:string, op:'approve'|'decline', joinRequestId?:string, rejectReason?:string, blacklist?:boolean}} p
     */
    approveJoin({ groupOpenid, memberOpenid, op, joinRequestId, rejectReason, blacklist } = {}) {
      const gid = String(groupOpenid ?? '');
      const mid = String(memberOpenid ?? '');
      if (!gid || !mid) return Promise.resolve(fail('bad_param', '缺 group_id 或 member_id'));
      const body = { op: op === 'decline' ? 'decline' : 'approve' };
      if (joinRequestId) body.join_request_id = String(joinRequestId);
      if (body.op === 'decline') {
        if (rejectReason) body.reject_reason = String(rejectReason).slice(0, 100);
        if (blacklist === true) body.add_to_member_blacklist = true;
      }
      return call({
        key: 'approve:' + gid + ':' + mid + ':' + body.op,
        cache: null,
        ttl: 0,
        method: 'POST',
        path: '/v2/groups/' + encodeURIComponent(gid) + '/approval_join_request/' + encodeURIComponent(mid),
        body,
        mutable: true,
      });
    },

    /**
     * 批量踢人（机器人需是群管理员；需「移除群成员」权限开关）。
     *
     * 官方：POST /v2/groups/{gid}/batch_remove_members，单次最多 20 个。
     *
     * @param {{groupOpenid:string, memberOpenids:string[], reason?:string}} p
     */
    batchRemoveMembers({ groupOpenid, memberOpenids = [], reason } = {}) {
      const gid = String(groupOpenid ?? '');
      const ids = Array.isArray(memberOpenids) ? memberOpenids.map(String).filter(Boolean) : [];
      if (!gid || ids.length === 0) return Promise.resolve(fail('bad_param', '缺 group_id 或 member_ids'));
      // 官方请求体只有 member_openids（文档里没有 reason 字段），
      // 多传会被忽略；这里保留参数但不塞进 body，避免「以为传了其实没用」。
      void reason;
      const body = { member_openids: ids.slice(0, 20) };
      return call({
        key: 'kick:' + gid + ':' + ids.join(','),
        cache: null,
        ttl: 0,
        method: 'POST',
        path: '/v2/groups/' + encodeURIComponent(gid) + '/batch_remove_members',
        body,
        mutable: true,
      });
    },

    /**
     * 查询全局自定义菜单（仅单聊生效）。
     *
     * 官方：GET /v2/menu，30 QPM。
     */
    menuGet() {
      return call({
        key: 'menu',
        cache: null,
        ttl: 0,
        method: 'GET',
        path: '/v2/menu',
      });
    },

    /**
     * 覆盖全局自定义菜单（仅单聊生效，用户手动触发才刷新）。
     *
     * 官方：PUT /v2/menu，5 QPM。`menu.items` 最多 10 项。
     *
     * @param {object} menu { items: [...] }
     */
    menuSet(menu) {
      if (!menu || typeof menu !== 'object') return Promise.resolve(fail('bad_param', '缺 menu 配置'));
      return call({
        key: 'menu',
        cache: null,
        ttl: 0,
        method: 'PUT',
        path: '/v2/menu',
        body: { menu },
        mutable: true,
      });
    },

    /**
     * 用户信息（昵称/头像）。
     *
     * 官方：GET /v2/users/{openid}/info。未建立关系报 40184001，不存在报 11255。
     *
     * @param {string} openid
     */
    userInfo(openid) {
      const id = String(openid ?? '');
      if (!id) return Promise.resolve(fail('bad_param', '缺 user_id'));
      return call({
        key: 'user:' + id,
        cache: infoCache,
        ttl: INFO_TTL_MS,
        method: 'GET',
        path: '/v2/users/' + encodeURIComponent(id) + '/info',
      });
    },

    /**
     * 群成员（白名单 + 内邀接入中；cursor 分页，单页最多 30）。
     *
     * @param {{groupOpenid:string, cursor?:string}} p
     */
    groupMembers({ groupOpenid, cursor = '' } = {}) {
      const id = String(groupOpenid ?? '');
      if (!id) return Promise.resolve(fail('bad_param', '缺 group_id'));
      // 官方 /members 只接受 cursor（没有 limit），传了会被忽略
      const query = {};
      if (cursor) query.cursor = cursor;
      const qs = Object.entries(query).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
      return call({
        key: id + ':' + cursor,
        cache: memberCache,
        ttl: MEMBER_TTL_MS,
        method: 'GET',
        path: '/v2/groups/' + encodeURIComponent(id) + '/members?' + qs,
      });
    },

    /**
     * 禁言状态 + 当前禁言列表（机器人需是群管理员）。
     *
     * @param {string} groupOpenid
     */
    muteStatus(groupOpenid) {
      const id = String(groupOpenid ?? '');
      if (!id) return Promise.resolve(fail('bad_param', '缺 group_id'));
      return call({
        key: 'mute:' + id,
        cache: null,
        ttl: 0,
        method: 'GET',
        path: '/v2/groups/' + encodeURIComponent(id) + '/restrict_chat_setting',
      });
    },

    /**
     * 禁言 / 解禁（单次最多 20 人，最长 30 天）。
     *
     * `mute_expire_at` 必须是 RFC3339（如 2026-12-17T10:00:00+08:00），
     * 不是 epoch 毫秒。op=del 时传空串表示立即解除。
     *
     * @param {{groupOpenid:string, members:Array<{openid:string, op:'add'|'update'|'del', expireAt?:number}>}} p
     */
    muteMembers({ groupOpenid, members } = {}) {
      const id = String(groupOpenid ?? '');
      const list = Array.isArray(members) ? members.slice(0, 20) : [];
      if (!id || list.length === 0) return Promise.resolve(fail('bad_param', '缺 group_id 或 members'));
      const built = [];
      for (const m of list) {
        const openid = String(m?.openid ?? '').trim();
        const op = m?.op === 'del' ? 'del' : (m?.op === 'update' ? 'update' : 'add');
        if (!openid) return Promise.resolve(fail('bad_param', '禁言成员缺 openid'));
        if (op === 'del') {
          // 官方：op=del 时可传空串表示立即解除禁言
          built.push({ member_openid: openid, op, mute_expire_at: '' });
          continue;
        }
        const expireAt = formatRfc3339(Number(m?.expireAt));
        if (!expireAt) return Promise.resolve(fail('bad_param', '禁言到期时间无效：需要毫秒时间戳'));
        built.push({ member_openid: openid, op, mute_expire_at: expireAt });
      }
      return call({
        key: 'mute:' + id,
        cache: null,
        ttl: 0,
        mutable: true,
        method: 'POST',
        path: '/v2/groups/' + encodeURIComponent(id) + '/restrict_chat_setting',
        body: { members: built },
      });
    },

    /**
     * 撤回消息（发出超过 2 分钟不可撤回）。
     *
     * 优先用 SDK 高层方法；平台错误原样返回，不再降级重试（避免把真实错误覆盖掉）。
     *
     * @param {{scope:'group'|'c2c', targetId:string, messageId:string}} p
     */
    async recall({ scope, targetId, messageId } = {}) {
      const id = String(targetId ?? '');
      const mid = String(messageId ?? '');
      if (!id || !mid) return fail('bad_param', '缺 target_id 或 message_id');
      // 优先用 SDK 的高层方法：它负责 target 解析、错误包装；
      // 自己拼 DELETE 路径等于重复实现官方能力。
      const bot = botOrNull();
      if (bot === null) return fail('not_ready', '机器人尚未连接，官方接口暂不可用');
      if (typeof bot.recallMessage === 'function') {
        try {
          await bot.recallMessage({ scope: scope === 'c2c' ? 'c2c' : 'group', targetId: id }, mid);
          return { ok: true, data: { via: 'sdk' } };
        } catch (error) {
          const e = describeApiError(error, 'recall');
          lastErrors.set('recall:' + id + ':' + mid, e);
          logger?.debug?.('[官方接口] 撤回失败：' + e.hint);
          return { ok: false, error: e };
        }
      }
      const base = scope === 'c2c' ? '/v2/users/' : '/v2/groups/';
      return call({
        key: id + ':' + mid,
        cache: null,
        ttl: 0,
        mutable: true,
        method: 'DELETE',
        path: base + encodeURIComponent(id) + '/messages/' + encodeURIComponent(mid),
      });
    },

    /** 诊断：哪些端点当前不可用 + 最近错误 */
    diagnostics: () => ({
      denied: [...denied],
      info: infoCache.size,
      members: memberCache.size,
      errors: Object.fromEntries([...lastErrors.entries()].map(([k, v]) => [k, v.hint])),
    }),

    /** 清缓存（改群名/群主改权限后强制刷新） */
    clear: () => {
      infoCache.clear();
      memberCache.clear();
      denied.clear();
      lastErrors.clear();
    },
  };
}
