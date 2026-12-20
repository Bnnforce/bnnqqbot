/**
 * misc-selfcheck — 运行时自检
 *
 * 和 scripts/check.mjs 的区别：
 *   · check.mjs 是**开发期**的 81 项代码断言，用户环境跑不了（也不需要）
 *   · 这个是**运行期**的用户视角体检 —— 「装好了没、能不能用」
 *
 * 检查六项：
 *   ① 数据目录      注册表 vs 磁盘
 *   ② 命令表        注册了几个
 *   ③ 定时任务      注册了几个、上次跑成没成
 *   ④ 模型路由      provider/model 能不能解析
 *   ⑤ 权限          主人名单有没有配
 *   ⑥ 场景          有没有可用的场景数据
 *
 * @module misc-selfcheck
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** 目录里有多少条目（失败返回 -1） */
function countIn(dir) {
  try {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return -1;
    return readdirSync(dir).length;
  } catch { return -1; }
}

export default {
  id: 'misc-selfcheck',
  name: '自检',
  version: '1.0.0',

  register(ctx) {
    ctx.command({
      // 与内置 /自检 不能重名（重名会让 slash-command 注册抛错、整个插件激活失败）
      name: '运行体检',
      ownerOnly: true,
      description: '运行时体检：数据/命令/任务/模型/权限',
      async run(c) {
        const who = String(c.senderId ?? '');
        // 自检会暴露配置细节，只给主人
        if (!ctx.canManage(who)) return '这个只有主人能用哦。';

        const lines = ['**自检**', ''];
        const icon = (ok) => (ok ? '✅' : '❌');

        // ① 数据目录
        try {
          const dr = ctx.base.dataRoot;
          const content = join(dr, 'content');
          const kinds = countIn(content);
          lines.push(icon(kinds >= 0) + ' 数据目录：' + (kinds >= 0 ? kinds + ' 类' : '不可读'));
          if (kinds >= 0) {
            const parts = [];
            for (const k of ['memory', 'people', 'history', 'birthday', 'life']) {
              const n = countIn(join(content, k));
              if (n > 0) parts.push(k + ' ' + n);
            }
            if (parts.length) lines.push('　' + parts.join(' · '));
          }
        } catch (e) {
          lines.push('❌ 数据目录：' + (e instanceof Error ? e.message : String(e)));
        }

        // ② 命令表
        try {
          const cmds = ctx.base.commands?.() ?? [];
          const n = Array.isArray(cmds) ? cmds.length : 0;
          lines.push(icon(n > 0) + ' 命令：' + n + ' 个');
        } catch {
          lines.push('⚠️ 命令表：读不到');
        }

        // ③ 定时任务
        try {
          const tasks = ctx.base.scheduler?.list?.() ?? [];
          lines.push(icon(tasks.length > 0) + ' 定时任务：' + tasks.length + ' 个');
          for (const t of tasks.slice(0, 6)) {
            const st = t.lastResult === 'ok' ? '✅' : t.lastResult === 'fail' ? '❌' : '·';
            const when = t.lastRunAt ? new Date(t.lastRunAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '未跑过';
            lines.push('　' + st + ' ' + (t.label || t.id) + '（' + when + '）' + (t.lastDetail ? ' ' + String(t.lastDetail).slice(0, 30) : ''));
          }
        } catch {
          lines.push('⚠️ 定时任务：读不到');
        }

        // ④ 模型路由
        try {
          const route = await ctx.base.llm?.resolveRoute?.(
            ctx.base.llmService ?? null,
            { dataRoot: ctx.base.dataRoot },
          );
          if (route) {
            lines.push('✅ 模型：' + route.provider + '/' + route.model);
          } else {
            lines.push('❌ 模型：没有可用路由（日记/群史/回忆录会生成不出来）');
          }
        } catch {
          lines.push('⚠️ 模型：解析失败');
        }

        // ⑤ 权限
        try {
          const owners = (ctx.base.config?.ownerIds ?? []).map(String);
          lines.push(icon(owners.length > 0) + ' 主人：' + owners.length + ' 个');
        } catch {
          lines.push('⚠️ 权限：读不到');
        }

        // ⑥ 发送链路（这一段最容易被忽略，但它是「能不能发出去」的根）
        try {
          const bot = (() => {
            try { return globalThis[Symbol.for('dsh-bnnqqbot.bot.v1')] ?? null; } catch { return null; }
          })();
          if (!bot) {
            lines.push('❌ 发送：bot 实例不存在（重启后插件没起？）');
          } else {
            const hb = Number(bot.lastHeartbeatAt) || 0;
            const age = hb > 0 ? Math.round((Date.now() - hb) / 1000) : -1;
            const fresh = age >= 0 && age < 120;
            lines.push(icon(fresh) + ' 发送：bot 在线' + (age >= 0 ? '（心跳 ' + age + ' 秒前）' : '（无心跳记录）'));
            if (!fresh && age > 120) lines.push('　⚠️ 心跳超过 2 分钟，可能已断线');
          }
        } catch {
          lines.push('⚠️ 发送：检查失败');
        }

        // ⑦ 场景
        try {
          const list = ctx.base.scenario?.list?.() ?? [];
          lines.push(icon(list.length > 0) + ' 场景：' + (list.length ? list.join(' / ') : '无（主动发言会缺场景描写）'));
        } catch {
          lines.push('⚠️ 场景：读不到');
        }

        // 汇总
        const bad = lines.filter((l) => l.startsWith('❌')).length;
        lines.push('');
        lines.push(bad === 0 ? '**全部正常。**' : '**有 ' + bad + ' 项异常。**');
        return lines.join('\n');
      },
    });
    /**
     * /任务 —— 主动触发通道
     *
     * 很多能力是「等定时器」的（群史每天、生活流每 6 小时、主动发言每 2 小时），
     * 测试和排障时不可能真等。这里给一个统一入口：
     *
     *   /任务                 列出全部任务 + 上次结果
     *   /任务 <id>            立刻跑一次
     *   /任务 all             全部跑一遍
     */
    ctx.command({
      name: '任务',
      ownerOnly: true,
      description: '列出/手动执行定时任务（仅主人）',
      async run(c) {
        const who = String(c.senderId ?? '');
        if (!ctx.canManage(who)) return '这个只有主人能用哦。';

        const args = String(c.args ?? '').trim();
        const scheduler = ctx.base.scheduler;
        if (!scheduler || typeof scheduler.runNow !== 'function') {
          return '调度器不可用（基础层没接上）。';
        }

        const list = scheduler.list();

        // 无参数：列表
        if (!args) {
          if (list.length === 0) return '还没有注册任何定时任务。';
          const lines = ['**定时任务**（' + list.length + ' 个）', ''];
          for (const t of list) {
            const st = t.lastResult === 'ok' ? '✅' : t.lastResult === 'fail' ? '❌' : '·';
            const hours = (Number(t.everyMs) / 3600000).toFixed(1);
            lines.push(st + ' ' + t.id + '　' + (t.label || '') + '　' + hours + 'h');
            if (t.lastDetail) lines.push('　　' + String(t.lastDetail).slice(0, 40));
          }
          lines.push('');
          lines.push('发 `/任务 <id>` 立刻跑一次，`/任务 all` 全部跑。');
          return lines.join('\n');
        }

        // all：全跑
        if (args === 'all') {
          const lines = ['**全部执行**', ''];
          for (const t of list) {
            try {
              const r = await scheduler.runNow(t.id);
              const ok = r && r.ok !== false;
              const detail = String(r?.detail || r?.error || '').slice(0, 50);
              lines.push((ok ? '✅ ' : '❌ ') + t.id + '：' + (detail || '（无输出）'));
            } catch (e) {
              lines.push('❌ ' + t.id + '：' + (e instanceof Error ? e.message : String(e)).slice(0, 50));
            }
          }
          return lines.join('\n');
        }

        // 指定 id
        const hit = list.find((t) => t.id === args || t.label === args);
        if (!hit) {
          return '没有这个任务：' + args + '\n可用的：' + list.map((t) => t.id).join(', ');
        }
        const r = await scheduler.runNow(hit.id);
        const ok = r && r.ok !== false;
        const detail = String(r?.detail || r?.error || '（无输出）');
        return (ok ? '✅ ' : '❌ ') + hit.id + '：' + detail;
      },
    });
  },
};
