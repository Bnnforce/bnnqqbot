/**
 * base/events — 事件总线（基础）
 *
 * 为什么是基础：多模块共享同一条事件流，各自实现会重复处理同一条消息。
 *
 * 事件类型（固定，加类型要改这里）：
 *   message        普通消息
 *   member_join    有人进群
 *   member_leave   有人退群
 *   bot_join       机器人被拉进群
 *   bot_leave      机器人被移出群
 *   join_request   有人申请加群
 *   tick           定时脉搏（调度器驱动）
 */
export const EVENT_TYPES = Object.freeze({
  message: {
    required: ['scope', 'peerId', 'senderId'],
    desc: '收到消息',
  },
  member_join: {
    required: ['scope', 'peerId', 'memberId'],
    desc: '有人进群',
  },
  member_leave: {
    required: ['scope', 'peerId', 'memberId'],
    desc: '有人退群',
  },
  tick: {
    required: ['at'],
    desc: '定时脉搏',
  },
  /** 机器人被拉进群（官方 GROUP_ADD_ROBOT） */
  bot_join: {
    required: ['groupId'],
    desc: '机器人入群',
  },
  /** 机器人被移出群（官方 GROUP_DEL_ROBOT） */
  bot_leave: {
    required: ['groupId'],
    desc: '机器人退群',
  },
  /** 有人申请加群（官方 GROUP_JOIN_REQUEST） */
  join_request: {
    required: ['groupId', 'memberId'],
    desc: '加群申请',
  },
});

/**
 * 造事件总线。
 *
 * @param {{logger?:object}} p
 */
export function createEventBus({ logger } = {}) {
  const handlers = new Map();

  return {
    types: () => Object.keys(EVENT_TYPES),

    on(type, fn) {
      const t = String(type);
      if (!EVENT_TYPES[t]) throw new Error('未知事件类型：' + t);
      if (typeof fn !== 'function') throw new Error('处理器必须是函数');
      if (!handlers.has(t)) handlers.set(t, []);
      handlers.get(t).push(fn);
      return () => {
        const arr = handlers.get(t) || [];
        const i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      };
    },

    /**
     * 投递事件。单个处理器抛错不影响其他。
     *
     * @param {string} type
     * @param {object} payload
     */
    async emit(type, payload = {}) {
      const t = String(type);
      const spec = EVENT_TYPES[t];
      if (!spec) return { ok: false, error: '未知事件类型：' + t };
      for (const k of spec.required) {
        if (payload[k] === undefined || payload[k] === '') {
          return { ok: false, error: '缺字段 ' + k };
        }
      }
      const arr = handlers.get(t) || [];
      let succeeded = 0;
      for (const fn of arr) {
        try { await fn(payload); succeeded += 1; }
        catch (e) { logger?.warn?.('[事件 ' + t + '] 处理器失败：' + (e instanceof Error ? e.message : String(e))); }
      }
      return { ok: true, handlers: arr.length, succeeded };
    },

    stats: () => Object.fromEntries(Array.from(handlers.entries()).map(([k, v]) => [k, v.length])),
  };
}
