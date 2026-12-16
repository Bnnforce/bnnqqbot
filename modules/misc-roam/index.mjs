/**
 * misc-roam — 上网逛逛（B站漫游）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 能做什么
 *
 *   /看 <链接或 BV号>   手动看一个视频，她用自己的人格说一句感受
 *   /漫游              看她最近看了什么
 *
 *   定时任务 roam-scheduler：每天最多主动逛 2 次（主人定的），
 *   逛到了会发图文卡片 + 一句感受。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 依赖
 *
 *   B站搜索和播放地址走独立插件 dsh-plugin-bilibili 的
 *   bilibili_search / bilibili_video / bilibili_subtitles。
 *
 *   本模块只负责：判定该不该逛、调 watch 拿字幕和画面、
 *   拼 prompt 让她自己决定看什么、控制发言配额。
 *
 *   **没有那个插件时，/看 仍然可用**（直链 BV 号能拿到元数据和字幕），
 *   只是主动逛里的「搜索」那一步会失败 —— 降级为不逛。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 配额（三层，缺一个就会刷屏）
 *
 *   ① 每群每天最多 2 次      主人定的
 *   ② 两次之间至少 6 小时     配合 ① 就是早晚各一次
 *   ③ 群必须最近 30 分钟有人说话  防凌晨对着空气说话
 *
 * @module dsh-bnnqqbot/modules/misc-roam
 */

// ⚠️ 模块装在 Bot/modules 下，**不能 import 插件的 lib/** ——
// 相对路径 ../../lib 会解析到 Bot/lib（不存在）。
// 所有能力从 ctx.base.bilibili 取（基础层统一暴露）。

/** 任务节律：一小时看一次该不该逛（真正的判定在 shouldRoam 里）。 */
const CHECK_MS = 60 * 60 * 1000;

export default {
  id: 'misc-roam',
  name: '上网逛逛',
  version: '1.0.0',

  register(ctx) {
    const base = ctx.base;
    const depsOf = () => (base && base.deps ? base.deps : null);

    /** 取配置（每次现读，支持热改文件）。 */
    const cfgOf = () => base.bilibili.config();

    /** 上海时区的 YYYY-MM-DD（不依赖插件内部函数）。 */
    const dateKeyOf = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

    /** 当前群号。 */
    const groupOf = (c) => String(c?.groupId ?? c?.peerId ?? '');

    /** 上海时区的 ymd。 */
    const todayKey = () => dateKeyOf();

    /* ── 命令：/看 ── */
    ctx.command({
      name: ['看', 'watch'],
      description: '看一个B站视频：/看 BV号 或 /看 链接',
      async run(c) {
        const deps = depsOf();
        if (!deps) return '基础层还没就绪，暂时用不了。';
        const gid = groupOf(c);
        if (!gid) return '/看 只能在群里用。';

        let text = String(c?.args ?? c?.text ?? '').replace(/^\/(看|watch)\s*/, '').trim();
        if (!text) return '给个链接或 BV 号：/看 BV1xx411c7mD';

        // 尾部「卡片」= 发图文卡片
        const wantCard = /卡片\s*$/.test(text);
        if (wantCard) text = text.replace(/\s*卡片\s*$/, '').trim();

        // 指代：同一个/这个/刚才那个/last → 该群最近看过的
        if (/^(同一个|这个|那个|刚才那个|刚那个|上一条|上一个|last|same)$/i.test(text)) {
          const last = base.bilibili.lastWatched?.(gid) || '';
          if (!last) return '我还没看过什么呢，先给我一个 BV 号吧';
          text = last;
        }

        const parsed = base.bilibili.parseBvid(text);
        if (!parsed) return '看不懂这个链接。支持 BV号 / av号 / b站视频链接 / b23.tv 短链。';

        const cfg = cfgOf();
        if (cfg.enabled !== true) return '「上网逛逛」现在是关着的。';

        try {
          const r = await base.bilibili.watchManual({
            gid,
            bvid: text,
            cfg,
            explicit: true,
          });
          if (!r || r.ok === false) {
            const why = String(r?.reason ?? r?.detail ?? '未知原因');
            const failText = {
              'circuit-open': 'B站那边有点问题，先缓缓',
              'risk-control': 'B站拦了，过会儿再看',
              'not-found': '这个视频好像没了',
              forbidden: '这个视频看不了',
              network: '网有点问题，等下再试',
            }[r?.reason] || '这个看不了';
            return failText;
          }
          if (r.skip) {
            const skipText = {
              'too-long': '这个太长了，看不完',
              'too-short': '这个太短了，没啥可说的',
              'low-quality': '看着像营销号，不想看',
            }[r.reason] || '这个不想看';
            return skipText;
          }

          // 发卡片：官方 msg_type=8，用命令 ctx 的 bot/replyTarget
          if (wantCard) {
            try {
              const built = base.bilibili.buildCard(r.meta, { text: '' });
              if (built.ok) {
                const shared = await base.bilibili.sendCard(null, {
                  bot: c?.bot,
                  target: c?.replyTarget,
                  config: base.config,
                }, built.card);
                if (!shared?.ok) {
                  return '卡片发不出去，我直接说吧：' + String(r.meta?.title || '').slice(0, 30);
                }
              }
            } catch (e) {
              ctx.logger?.warn?.('[看] 卡片发送失败：' + (e instanceof Error ? e.message : String(e)));
              return '卡片发不出去，我直接说吧：' + String(r.meta?.title || '').slice(0, 30);
            }
          }

          // 让她带着人格说一句：提示注入 agent（不是把提示发到群）
          const prompt = String(r.prompt || '').trim();
          if (prompt && typeof base.promptAgent === 'function') {
            const p = await base.promptAgent({ scope: 'group', targetId: gid, text: prompt, tag: wantCard ? 'watch-card' : 'watch' });
            if (p && p.ok) return { kind: 'noop' };
            ctx.logger?.warn?.('[看] 提示注入失败：' + (p?.error || 'unknown'));
          }
          return '看完了，但没想出说什么。';
        } catch (e) {
          ctx.logger?.warn?.('看视频失败：' + (e instanceof Error ? e.message : String(e)));
          return '看的时候出错了：' + (e instanceof Error ? e.message : String(e));
        }
      },
    });

    /* ── 命令：/漫游 ── */
    ctx.command({
      name: ['漫游', 'roam'],
      description: '看她最近在B站看了什么',
      async run(c) {
        const deps = depsOf();
        if (!deps) return '基础层还没就绪。';
        const gid = groupOf(c);
        if (!gid) return '/漫游 只能在群里用。';

        try {
          const s = base.bilibili.state(gid);
          const seen = Array.isArray(s.seen) ? s.seen : [];
          if (seen.length === 0) return '她还没看过什么。';
          const cfg = cfgOf();
          const today = todayKey();
          const used = s.date === today ? Number(s.dailyProactive) || 0 : 0;
          const lines = [];
          lines.push('看过 ' + seen.length + ' 个视频');
          if (s.lastWatched) {
            lines.push('最近一个：' + s.lastWatched);
            if (s.lastWatchedAt) {
              const d = new Date(Number(s.lastWatchedAt));
              lines.push('看的时间：' + d.toLocaleString('zh-CN', { timeZone: cfg.timezone }));
            }
          }
          lines.push('今天主动逛了 ' + used + ' / ' + cfg.dailyProactiveCap + ' 次');
          return lines.join(String.fromCharCode(10));
        } catch (e) {
          return '读取失败：' + (e instanceof Error ? e.message : String(e));
        }
      },
    });

    /* ── 定时任务：主动逛 ──
     *
     * 每小时判一次；真正决定逛不逛的是 shouldRoam（三层配额）。
     * 逛的时候不直接发消息 —— 生成一段 prompt 交给群里的 agent，
     * 由她自己决定搜什么、看什么、说什么（这样才像人，不是模板）。
     */
    ctx.task({
      id: 'roam-scheduler',
      label: '主动逛B站',
      everyMs: CHECK_MS,
      /**
       * @param {{manual?:boolean, force?:boolean, ignoreSleepWindow?:boolean, groupId?:string}} [opts]
       *   manual/force：主人手动一键触发（/主动 逛）。force 跳过每日配额、最小间隔、
       *   群活跃门；ignoreSleepWindow 连睡眠窗口也跳过（默认保留，防凌晨真发消息）。
       *   groupId：只针对某一个群触发。
       */
      async run(opts = {}) {
        const deps = depsOf();
        if (!deps) return { detail: '基础层没就绪' };
        const cfg = cfgOf();
        if (cfg.enabled !== true) return { detail: '功能已关闭' };

        const force = opts && opts.force === true;
        const ignoreSleep = force && opts.ignoreSleepWindow === true;

        // 只在醒着的时候判（省一次遍历）；强制模式下由 shouldRoam 决定是否忽略
        const hour = new Date(Date.now() + 8 * 3600_000).getUTCHours();
        const sw = cfg.sleepWindow || {};
        if (!ignoreSleep && hour >= Number(sw.start) && hour < Number(sw.end)) {
          return { detail: '休息时段（' + sw.start + '-' + sw.end + ' 点）', forced: force };
        }

        const groups = (() => {
          // 强制 + 指定群：就只逛那一个（哪怕它不活跃）
          if (force && opts && opts.groupId) return [String(opts.groupId)];
          try {
            // 强制模式看全部有历史的群；正常模式只看最近 6 小时活跃的
            const list = force
              ? (base.listGroups ? base.listGroups() : [])
              : (base.listActiveGroups ? base.listActiveGroups(6) : []);
            return Array.isArray(list) ? list.map(String).filter(Boolean) : [];
          } catch { return []; }
        })();
        if (groups.length === 0) return { detail: '没有可逛的群', forced: force };

        let roamed = 0;
        let skipped = 0;
        const reasons = new Set();
        for (const gid of groups) {
          try {
            const r = await base.bilibili.proactive({ gid, cfg, force, ignoreSleepWindow: ignoreSleep });
            if (r && r.roamed) {
              // 提示词只能交给 agent（promptAgent → 她自己说人话），绝不能原样发到群 ——
              // sendProactive 是「把这段文字直接发到 QQ」，系统提示会以群消息形式泄漏给群友。
              if (r.prompt && typeof base.promptAgent === 'function') {
                const p = await base.promptAgent({ scope: 'group', targetId: gid, text: r.prompt, tag: 'roam' });
                if (!p || p.ok !== true) {
                  skipped += 1;
                  reasons.add('prompt-fail');
                  ctx.logger?.warn?.('[漫游] ' + gid.slice(0, 8) + ' 提示注入失败：' + (p?.error || 'unknown'));
                  continue;
                }
              } else {
                skipped += 1;
                reasons.add('no-prompt-agent');
                continue;
              }
              // ★ 卡片由这里统一发（提示词已禁止模型自己 share，避免同群两张卡）。
              //   发卡失败不影响「已经逛到了」这个事实，只记原因。
              roamed += 1;
            } else {
              skipped += 1;
              if (r && r.reason) reasons.add(String(r.reason));
            }
          } catch (e) {
            skipped += 1;
            reasons.add('error');
            ctx.logger?.warn?.('[漫游] ' + gid.slice(0, 8) + ' 失败：' + (e instanceof Error ? e.message : String(e)));
          }
        }
        const why = reasons.size > 0 ? '（' + Array.from(reasons).slice(0, 3).join(',') + '）' : '';
        // ⚠️ 注意括号：字符串拼接优先于三元，不加括号会变成
        //    ('逛了 N 个群，跳过 M' + skipped) > 0 ? why : ''
        return { detail: '逛了 ' + roamed + ' 个群，跳过 ' + skipped + (skipped > 0 ? why : '') };
      },
    });


    /* ── 命令：/卡片测试 —— 实测各种 QQ 卡片格式哪种能发出去（仅主人） ── */
    ctx.command({
      name: ['卡片测试', 'cardtest'],
      description: '实测 5 种 QQ 卡片格式（text/markdown/ark/embed/media8），看哪种真能发（仅主人）',
      async run(c) {
        const who = String(c?.senderId ?? '');
        if (!ctx.base.policy?.isOwner?.(who)) return '这个只有主人能用哦。';
        // bot 实例走全局槽（与 base.sendProactive 同一套约定）
        const bot = (() => { try { return globalThis[Symbol.for('dsh-bnnqqbot.bot.v1')] ?? null; } catch { return null; } })();
        if (!bot || typeof bot.send !== 'function') return 'bot 没就绪';
        const target = {
          scope: c?.replyTarget?.scope || 'group',
          targetId: String(c?.replyTarget?.targetId || c?.groupId || ''),
          msgId: c?.replyTarget?.msgId,
        };
        if (!target.targetId) return '拿不到群地址';
        const limiter = ctx.base.cardLimiter ?? null;
        // 不手动解析锚点：bot.send 内部会处理；带上 msgId 就够
        const sendTarget = target;
        // ⚠️ 必须用**真实可访问**的图片：之前用了个 404 的假 URL，
        //    群里 markdown 图片显示"加载失败"（误导成 markdown 不支持图片）。
        //    这里用真实 B站 封面（已验证 200，且走 CDN 压缩）。
        const pic = 'https://i2.hdslb.com/bfs/archive/83f2dcb5e74574979fe104c3ff02c4d1e375735e.jpg@480w_270h_1c.jpg';
        const url = 'https://www.bilibili.com/video/BV1kw41177se';
        const cases = [
          ['ark-news', 3, { ark: { template_id: 1, kv: [{ key: '#TITLE#', value: 'ARK 新闻卡片' }, { key: '#DESC#', value: '测试 ark 能否发出' }, { key: '#PIC#', value: pic }, { key: '#URL#', value: url }] } }],
          // 23 号模板「链接+文本列表」：kv 只有 #DESC# / #PROMPT# / #LIST#(obj 数组)
          // - 之前传 #TITLE#/#PIC# 是错的（那些不属于 23 号模板）
          ['ark-23', 3, { ark: { template_id: 23, kv: [
            { key: '#DESC#', value: 'B站视频推荐' },
            { key: '#PROMPT#', value: '点击查看' },
            { key: '#LIST#', obj: [{ obj_kv: [{ key: 'desc', value: '【崩坏3】动画短片' }, { key: 'link', value: url }] }] },
          ] } }],
          // ★★ 关键：官方文档说「主动消息 ARK 默认开放可用；被动消息 ARK 需申请」。
          //    上面的用例都带 msgId（被动）→ 报"无 ark 模板权限"。
          //    这里试「主动」发送（不带 msgId），看能不能绕过。
          ['ark-news-主动', 3, { ark: { template_id: 1, kv: [{ key: '#TITLE#', value: 'ARK 主动卡片' }, { key: '#DESC#', value: '主动消息 ARK 测试' }, { key: '#URL#', value: url }] } }, true],
          ['ark-23-主动', 3, { ark: { template_id: 23, kv: [{ key: '#TITLE#', value: 'ARK23 主动' }, { key: '#DESC#', value: '主动测试' }, { key: '#URL#', value: url }] } }, true],
          ['embed', 4, { embed: { title: 'EMBED 卡片', prompt: '测试 embed', thumbnail: { url: pic }, fields: [{ name: '来源', value: 'B站' }] } }],
          ['tuwen8', 8, { card: { type: 'tuwen', content: { title: 'TUWEN msg8', description: '测试图文卡8', url, pic_url: pic } } }],
          ['markdown', 2, { markdown: { content: '### MARKDOWN 测试\n[点这里](' + url + ')' } }],
          // ★ 关键：markdown 里带外链图片。QQ 的 markdown 图片要求特殊，
          //   外链可能不显示，得先转存或上传拿 file_info。
          ['md-图-带尺寸', 2, { markdown: { content: '![封面 #480px #270px](' + pic + ')\n**[标题](' + url + ')**' } }],
          ['md-图-无尺寸', 2, { markdown: { content: '![](' + pic + ')\n**[标题](' + url + ')**' } }],
          ['md-图-纯URL', 2, { markdown: { content: '**[标题](' + url + ')**\n' + pic } }],
        ];
        const results = [];
        for (const [name, msgType, extra, proactive] of cases) {
          try {
            // proactive=true：不带 msgId（主动消息）；否则走被动回复带 msgId
            // 官方文档：主动消息 ARK **默认开放**；被动消息 ARK 需申请权限。
            const t = proactive
              ? { scope: sendTarget.scope, targetId: sendTarget.targetId }
              : sendTarget;
            await bot.send({ target: t, msgType, extra });
            results.push('✓ ' + name + ' (msg_type=' + msgType + (proactive ? ' 主动' : ' 被动') + ')');
          } catch (e) {
            const msg = String(e?.message || e).slice(0, 90);
            results.push('✗ ' + name + ' (msg_type=' + msgType + (proactive ? ' 主动' : ' 被动') + '): ' + msg);
          }
          await new Promise((r) => setTimeout(r, 600));
        }
        return '卡片格式实测结果（群里应能看到成功的那些）：\n' + results.join('\n');
      },
    });

    /* ── 命令：/bili登录 —— 配置 B站 SESSDATA（仅主人） ── */
    ctx.command({
      name: ['bili登录', 'bili-login'],
      description: '查看或设置 B站 SESSDATA（字幕需要登录；仅主人）',
      async run(c) {
        const who = String(c?.senderId ?? '');
        if (!ctx.base.policy?.isOwner?.(who)) return '这个只有主人能用哦。';
        const arg = String(c?.args ?? '').trim();
        const fs = await import('node:fs');
        const os = await import('node:os');
        const path = await import('node:path');
        const file = path.join(os.homedir(), '.dsh', 'qqbot-bilibili.json');
        if (!arg) {
          let has = false, len = 0, at = '';
          try {
            const j = JSON.parse(fs.readFileSync(file, 'utf8'));
            has = Boolean(j?.sessdata);
            len = String(j.sessdata || '').length;
            at = String(j.updatedAt || '');
          } catch { /* 没配过 */ }
          return has
            ? 'B站 登录：已配置（' + len + ' 字符，' + at.slice(0, 10) + ' 更新）\n改法：/bili登录 <SESSDATA>'
            : 'B站 登录：未配置。没有它只能看画面和标题，看不到字幕。\n配法：/bili登录 <SESSDATA>';
        }
        // 基本校验：SESSDATA 形如 xxx%2C时间戳%2C签名，长度通常 150+
        if (arg.length < 60 || !arg.includes('%2C')) {
          return '这不像 SESSDATA（通常 150 字符以上且含 %2C）。\n获取：浏览器登录 b站 → F12 → Application → Cookies → bilibili.com → SESSDATA';
        }
        try {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, JSON.stringify({ sessdata: arg, updatedAt: new Date().toISOString() }, null, 2) + '\n', { mode: 0o600 });
          fs.chmodSync(file, 0o600);
          return '已保存（' + arg.length + ' 字符）。下一条 /看 就会带字幕。';
        } catch (e) {
          return '保存失败：' + (e instanceof Error ? e.message : String(e));
        }
      },
    });

    /* ── 提示段 ── */
    ctx.prompt({
      name: 'misc-roam:hint',
      text: '你有「上网逛逛」的能力：/看 <BV号或链接> 可以让你看一个B站视频并说说感受；/漫游 看你的足迹。'
        + '你也会自己偶尔逛逛B站（每天最多两次），看到有意思的会分享到群里。'
        + '被问到你最近看了什么，用 /漫游 或直说，不要编。',
    });
  },
};
