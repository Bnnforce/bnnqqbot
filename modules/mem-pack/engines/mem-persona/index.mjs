/**
 * mem-persona — 人格查看与切换
 *
 * 人格选择优先级（见 lib/persona/source.js 的 buildPersonaCached）：
 *   1. 显式 persona 参数
 *   2. persona-config.json 的 byGroup[群openid]  ← 本模块写这里
 *   3. defaultPersona
 *
 * 只有主人能切（人格影响所有对话，不能群友随手改）。
 *
 * @module mem-persona
 */
export default {
  id: 'mem-persona',
  name: '人格管理',
  version: '1.0.0',

  register(ctx) {
    /** 拿人格根：跟 session-manager 用同一个 workspace 推导 */
    const workspace = () => ctx.base.workspace || ctx.base.deps?.workspace || '';

    /** 动态 import 宿主的人格模块（模块不能直接 import 宿主路径，走 ctx.base） */
    const personaApi = () => ctx.base.persona || null;

    ctx.command({
      name: ['人格切换', '切换人格', 'persona'],
      ownerOnly: true,
      description: '查看或切换人格（只影响本群）',
      async run(c) {
        const sender = String(c?.senderId ?? '');
        const groupId = String(c?.groupId ?? '');
        const api = personaApi();

        if (!api) {
          return { kind: 'text', content: '人格模块未就绪（插件版本不支持按群切换）' };
        }

        const arg = String(c?.args ?? '').trim();

        // 不带参数 → 列出可选人格
        if (!arg) {
          const choices = api.listChoices(workspace());
          if (choices.length === 0) {
            return { kind: 'text', content: '人格目录里还没有角色卡。' };
          }
          const current = api.currentOf(workspace(), groupId);
          const body = [
            '当前：**' + (current || '（未设置）') + '**',
            '',
            '可选：',
            ...choices.map((x) => '- ' + x.name + (x.name === current ? '（当前）' : '')),
            '',
            '发 `/人格切换 <名字>` 切换。只影响本群。',
          ].join('\n');
          const sent = await ctx.base.play.sendCard(c, {
            title: '🎭 人格',
            body,
            buttons: choices.slice(0, 6).map((x) => ({ text: x.name, action: 'cmd:/人格切换 ' + x.name, style: x.name === current ? 1 : 0 })),
            perRow: 3,
          });
          return sent.ok ? { kind: 'noop' } : body;
        }

        // 带参数 → 切（管理门禁：gates.owner=anyone 时放开；默认仅主人）
        if (groupId && !ctx.canManage(sender)) {
          return { kind: 'text', content: '只有主人能切人格。' };
        }

        const r = api.setFor(workspace(), groupId, arg);
        if (!r.ok) {
          return { kind: 'text', content: '切换失败：' + (r.error || '未知原因') };
        }
        return { kind: 'text', content: '已切换到 **' + arg + '**' + (groupId ? '（本群生效）' : '（全局默认）') };
      },
    });

    ctx.tool({
      name: 'set_persona',
      description: '切换某个人格。只影响传入的群；不传 group_id 则改全局默认。仅主人可用。',
      parameters: {
        name: { type: 'string', required: true, description: '人格名（角色卡文件名，不含 .md）' },
        group_id: { type: 'string', description: '群 openid；不填改全局默认' },
        requested_by: { type: 'string', required: true, description: '发起人 openid（必须是主人）' },
      },
      // gate: 'owner' 由模块工具包装器统一按真实调用者判定（不信任 requested_by）
      gate: 'owner',
      async run(args, callCtx) {
        const api = personaApi();
        if (!api) return { ok: false, error: '人格模块未就绪' };
        const who = String(callCtx?.caller?.senderId ?? args?.requested_by ?? '');
        if (!ctx.canManage(who)) return { ok: false, error: '只有主人能切人格' };
        const name = String(args?.name ?? '').trim();
        if (!name) return { ok: false, error: '缺 name' };
        const r = api.setFor(workspace(), String(args?.group_id ?? ''), name);
        if (!r.ok) return { ok: false, error: r.error };
        return { ok: true, name };
      },
    });

    ctx.prompt({
      name: 'mem-persona:hint',
      text: '群主可以用 /人格切换 看有哪些人格、切一个人格（只影响本群）。',
    });
  },
};
