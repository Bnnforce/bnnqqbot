/**
 * base/qq-api — 官方 OpenAPI 门面（不自己造协议）
 *
 * 原则：**官方有的一律走官方**，这里只做"官方接口 + 缓存 + 降级"，不重写协议。
 * 参考：https://bot.q.qq.com/wiki/develop/api-v2/
 *
 * 当前封装：
 *   GET /v2/groups/{group_openid}/info   群名 / 简介 / 人数 / 标签
 *   GET /v2/groups/{group_openid}/members          群成员（cursor 分页）
 *   GET /v2/groups/{group_openid}/restrict_chat_setting   禁言状态 + 禁言列表
 *   POST /v2/groups/{group_openid}/restrict_chat_setting  禁言 / 解禁
 *   DELETE /v2/groups/{group_openid}/messages/{id}  撤回（群）
 *   DELETE /v2/users/{user_openid}/messages/{id}    撤回（单聊）
 *
 * **刻意不封装**：
 *   · 用户昵称 —— 群/单聊消息事件的 `author` 自带 `username` 与 `member_nickname`，
 *     且 `/v2/users/{openid}/info` 在无好友关系时报 40184001，群里调不通。
 *   · 发消息 / 发文件 / 流式 —— SDK 已封装（sendMarkdown / sendFile / openStream），
 *     再包一层等于重复实现。
 *
 * 权限事实（官方文档）：
 *   · 群信息、群成员、群黑名单 → 错误码 11253「仅白名单机器人可用」，需向平台申请
 *   · 禁言、撤回 → 机器人需是群管理员
 *   · 群信息 30 QPM / 成员 60 QPM / 禁言 30~60 QPM → 必须缓存
 *
 * @module dsh-bnnqqbot/base/qq-api
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';

/** 群信息的缓存时长（群名不会秒变） */
const INFO_TTL_MS = 10 * 60 * 1000;
/** 群成员列表缓存时长（变化慢，且有限流） */
const MEMBER_TTL_MS = 5 * 60 * 1000;

/**
 * 造官方 API 门面。
 *
 * @param {{getBot:Function, logger?:object}} p
 */
export function createQqApi({ getBot, logger } = {}) {
  const infoCache = new Map();
  const memberCache = new Map();
  /** 已知不可用的端点（11253 等），避免反复打无权限请求 */
  const denied = new Set();

  function botOrNull() {
    try {
      const bot = getBot?.();
      return bot && typeof bot.apiRequest === 'function' ? bot : null;
    } catch {
      return null;
    }
  }

  function isPermissionDenied(error) {
    const text = error instanceof Error ? error.message : String(error ?? '');
    return /11253|无接口访问权限|forbidden|unauthorized/i.test(text);
  }

  function isNotAdmin(error) {
    const text = error instanceof Error ? error.message : String(error ?? '');
    return /4010301[12]|群主已关闭|机器人已关闭|无权限操作/i.test(text);
  }

  /**
   * 带缓存 + 降级的调用。
   *
   * @param {{key:string, cache:Map|null, ttl:number, method:string, path:string, body?:object, mutable?:boolean}} p
   */
  async function call({ key, cache, ttl, method, path, body, mutable = false }) {
    const dedupeKey = method + ' ' + path;
    if (denied.has(dedupeKey)) return null;

    if (cache !== null && !mutable) {
      const hit = cache.get(key);
      if (hit !== undefined && Date.now() - hit.at < ttl) return hit.value;
    }

    const bot = botOrNull();
    if (bot === null) return null;

    try {
      const data = await bot.apiRequest(method, path, body);
      if (cache !== null) cache.set(key, { at: Date.now(), value: data });
      return data;
    } catch (error) {
      if (isPermissionDenied(error)) {
        denied.add(dedupeKey);
        logger?.warn?.('[官方接口] ' + path + ' 无访问权限（11253），已降级；如需启用请向平台申请白名单');
      } else if (isNotAdmin(error)) {
        logger?.warn?.('[官方接口] ' + path + ' 需要机器人是群管理员');
      } else {
        logger?.debug?.('[官方接口] ' + method + ' ' + path + ' 失败：' + (error instanceof Error ? error.message : String(error)));
      }
      return null;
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
     */
    groupInfo(groupOpenid) {
      const id = String(groupOpenid ?? '');
      if (!id) return Promise.resolve(null);
      return call({
        key: id,
        cache: infoCache,
        ttl: INFO_TTL_MS,
        method: 'GET',
        path: '/v2/groups/' + encodeURIComponent(id) + '/info',
      });
    },

    /** 群名（拿不到返回空串）。 */
    async groupName(groupOpenid) {
      const info = await this.groupInfo(groupOpenid);
      return String(info?.group_name ?? '').trim();
    },

    /**
     * 机器人在群内的状态（是否被禁言、是否可发言等）。
     *
     * 官方：GET /v2/groups/{group_openid}/bot_state，30 QPM。
     *
     * @param {string} groupOpenid
     */
    botState(groupOpenid) {
      const id = String(groupOpenid ?? '');
      if (!id) return Promise.resolve(null);
      return call({
        key: 'state:' + id,
        cache: infoCache,
        ttl: 60 * 1000,
        method: 'GET',
        path: '/v2/groups/' + encodeURIComponent(id) + '/bot_state',
      });
    },

    /**
     * 入群申请列表（机器人需是群管理员）。
     *
     * 官方：GET /v2/groups/{gid}/join_request_list，30 QPM，单页最大 50。
     *
     * @param {{groupOpenid:string, cursor?:string}} p
     */
    joinRequests({ groupOpenid, cursor = '', limit = 20 } = {}) {
      const id = String(groupOpenid ?? '');
      if (!id) return Promise.resolve(null);
      const q = ['limit=' + encodeURIComponent(String(Math.min(50, Math.max(1, Number(limit) || 20))))];
      if (cursor) q.push('cursor=' + encodeURIComponent(String(cursor)));
      return call({
        key: 'join:' + id + ':' + cursor,
        cache: null,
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
      if (!gid || !mid) return Promise.resolve(null);
      const body = { op: op === 'decline' ? 'decline' : 'approve' };
      if (joinRequestId) body.join_request_id = String(joinRequestId);
      if (body.op === 'decline') {
        if (rejectReason) body.reject_reason = String(rejectReason).slice(0, 100);
        if (blacklist === true) body.add_to_member_blacklist = true;
      }
      return call({
        key: 'approve:' + gid + ':' + mid + ':' + body.op,
        cache: null,
        method: 'POST',
        path: '/v2/groups/' + encodeURIComponent(gid) + '/approval_join_request/' + encodeURIComponent(mid),
        body,
        mutable: true,
      });
    },

    /**
     * 批量踢人（机器人需是群管理员）。
     *
     * 官方：POST /v2/groups/{gid}/batch_remove_members。
     *
     * @param {{groupOpenid:string, memberOpenids:string[], reason?:string}} p
     */
    batchRemoveMembers({ groupOpenid, memberOpenids = [], reason } = {}) {
      const gid = String(groupOpenid ?? '');
      const ids = Array.isArray(memberOpenids) ? memberOpenids.map(String).filter(Boolean) : [];
      if (!gid || ids.length === 0) return Promise.resolve(null);
      // 官方请求体只有 member_openids（trans 里没有 reason 字段），
      // 多传会被忽略；这里保留参数但不塞进 body，避免"以为传了其实没用"。
      void reason;
      const body = { member_openids: ids };
      return call({
        key: 'kick:' + gid + ':' + ids.join(','),
        cache: null,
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
      if (!menu || typeof menu !== 'object') return Promise.resolve(null);
      return call({
        key: 'menu',
        cache: null,
        method: 'PUT',
        path: '/v2/menu',
        body: { menu },
        mutable: true,
      });
    },

    /**
     * 用户信息（昵称/头像）。
     *
     * 官方：GET /v2/users/{openid}/info。
     *
     * @param {string} openid
     */
    userInfo(openid) {
      const id = String(openid ?? '');
      if (!id) return Promise.resolve(null);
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
      if (!id) return Promise.resolve(null);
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
      if (!id) return Promise.resolve(null);
      return call({
        key: id,
        cache: null,
        ttl: 0,
        method: 'GET',
        path: '/v2/groups/' + encodeURIComponent(id) + '/restrict_chat_setting',
      });
    },

    /**
     * 禁言 / 解禁（单次最多 20 人，最长 30 天）。
     *
     * @param {{groupOpenid:string, members:Array<{openid:string, op:'add'|'update'|'del', expireAt?:number}>}} p
     */
    muteMembers({ groupOpenid, members } = {}) {
      const id = String(groupOpenid ?? '');
      const list = Array.isArray(members) ? members.slice(0, 20) : [];
      if (!id || list.length === 0) return Promise.resolve(null);
      return call({
        key: id,
        cache: null,
        ttl: 0,
        mutable: true,
        method: 'POST',
        path: '/v2/groups/' + encodeURIComponent(id) + '/restrict_chat_setting',
        body: {
          members: list.map((m) => ({
            member_openid: m.openid,
            op: m.op,
            ...(m.expireAt !== undefined ? { mute_expire_at: String(m.expireAt) } : {}),
          })),
        },
      });
    },

    /**
     * 撤回消息（发出超过 2 分钟不可撤回）。
     *
     * @param {{scope:'group'|'c2c', targetId:string, messageId:string}} p
     */
    async recall({ scope, targetId, messageId } = {}) {
      const id = String(targetId ?? '');
      const mid = String(messageId ?? '');
      if (!id || !mid) return null;
      // 优先用 SDK 的高层方法：它负责 target 解析、错误包装；
      // 自己拼 DELETE 路径等于重复实现官方能力。
      const bot = botOrNull();
      if (bot && typeof bot.recallMessage === 'function') {
        try {
          await bot.recallMessage({ scope, targetId: id }, mid);
          return { ok: true, via: 'sdk' };
        } catch (error) {
          if (isPermissionDenied(error) || isNotAdmin(error)) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
          }
          // 其他错误降级到 apiRequest 再试一次（例如旧 SDK 缺方法）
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

    /** 诊断：哪些端点当前不可用 */
    diagnostics: () => ({
      denied: [...denied],
      info: infoCache.size,
      members: memberCache.size,
    }),

    /** 清缓存（改群名后强制刷新） */
    clear: () => {
      infoCache.clear();
      memberCache.clear();
      denied.clear();
    },
  };
}
