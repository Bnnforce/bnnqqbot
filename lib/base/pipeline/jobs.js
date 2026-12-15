/**
 * pipeline/jobs — 定时任务（内置自动生成）
 *
 * 这是"基础能力"：装好就跑，不需要模块。
 *   · chronicle    群史：每天按存档生成一段叙述
 *   · diary        日记：每天一篇
 *   · life         生活流：从消息里抽当天活动
 *   · memory_gc    记忆清理：超期记忆归档
 *   · storage_scan 存储巡检：超期日志与缓存告警
 *
 * 全部 fail-soft：单任务失败只记日志，不中断调度。
 *
 * @module dsh-bnnqqbot/base/pipeline/jobs
 */
import { join } from 'node:path';
import { readdirSync, existsSync, readFileSync, statSync } from 'node:fs';
import { readJson, readJsonl } from '../io/read.js';
import { writeJsonAtomic, appendLine } from '../io/write.js';
import { listDiaryDays, writeDiary } from '../kinds/diary.js';
import { appendEvents, readEvents, writeChronicle } from '../kinds/chronicle.js';
import { appendLifeRow, lifeDir } from '../kinds/life.js';
import { readMoodAxes, writeMoodAxes } from '../kinds/mood.js';
import { applyTimeRevert, applyDailyRecover } from '../persona.js';

const DAY_MS = 86_400_000;

/** 今天/昨天的日期键（Asia/Shanghai） */
function dayKey(offsetDays = 0) {
  return new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

/** 读某群某天的存档行 */
function readDayLines(dataRoot, groupId, day) {
  const file = join(dataRoot, 'content', 'history', 'group_' + groupId, day + '.jsonl');
  if (!existsSync(file)) return [];
  try {
    return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

/** 已记录过的群 id 列表 */
function listGroups(dataRoot) {
  const dir = join(dataRoot, 'content', 'history');
  try {
    return readdirSync(dir).filter((n) => n.startsWith('group_')).map((n) => n.slice(6));
  } catch {
    return [];
  }
}

/**
 * 读某群今天已记录的小时（去重用）。
 *
 * @param {object} deps
 * @param {string} gid
 * @param {string} day YYYY-MM-DD
 * @returns {number[]}
 */
function readDayHours(deps, gid, day) {
  try {
    const todayKey = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    if (day !== todayKey) return [];
    const dir = lifeDir(deps, gid);
    const parsed = readJsonl(join(dir, 'today.jsonl'));
    const rows = Array.isArray(parsed?.items) ? parsed.items : [];
    return rows
      .filter((x) => x && typeof x === 'object' && String(x.at || '') !== '' && dayOf(Number(x.at)) === todayKey)
      .map((x) => Number(x.hour))
      .filter((h) => Number.isFinite(h));
  } catch { return []; }
}

/** 毫秒时间戳 → 上海日期键 */
function dayOf(ms) {
  return new Date(Number(ms) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * 造内置任务清单。
 *
 * @param {{dataRoot:string, logger?:object, llm?:object, getModel?:Function}} p
 * @returns {Array<{id,label,everyMs,run}>}
 */
export function createBuiltinJobs({ dataRoot, logger, llm, getModel, llmService, deps }) {
  // callText 要的是宿主 llm 服务（有 stream 方法）；传进来的 llm 是命名空间。
  // 之前直接 callText({ llm })，恒返回 NO_LLM —— 日记/群史/回忆录永远生成不出来。
  const svc = llmService ?? null;
  const groups = () => listGroups(dataRoot);

  return [
    {
      id: 'chronicle',
      label: '群史生成',
      everyMs: DAY_MS,
      run: async () => {
        const day = dayKey(-1);
        let done = 0;
        for (const gid of groups()) {
          const lines = readDayLines(dataRoot, gid, day);
          if (lines.length < 5) continue;
          // 走数据层：content/chronicle/group_<gid>/events.jsonl
          // （之前自己拼 content/chronicle/<gid>.json，与读取路径完全不一致 → 写了读不到）
          if (!deps) continue;
          const existing = readEvents(deps, gid) ?? [];
          if (existing.some((e) => e && e.date === day)) continue;
          appendEvents(deps, gid, [{
            date: day,
            msgCount: lines.length,
            participants: new Set(lines.map((l) => l.s)).size,
            at: Date.now(),
          }]);
          done += 1;
        }
        return { detail: '群史补 ' + done + ' 个群' };
      },
    },
    {
      id: 'diary',
      label: '群日记',
      everyMs: DAY_MS,
      run: async () => {
        const day = dayKey(-1);
        if (!llm || typeof getModel !== 'function') return { detail: '未配置模型，跳过' };
        const route = await getModel();
        if (!route) return { detail: '无可用路由，跳过' };
        let done = 0;
        for (const gid of groups()) {
          const lines = readDayLines(dataRoot, gid, day);
          if (lines.length < 10) continue;
          // 走数据层：content/diary/<角色>/<gid前8位>/<date>.md
          // （之前写 content/diary/<gid>.json，读取函数 findDiaryDir 永远找不到）
          if (!deps) continue;
          if (listDiaryDays(deps, gid).includes(day)) continue;
          const sample = lines.slice(0, 80).map((l) => (l.n || '某人') + '：' + String(l.x || '').slice(0, 60)).join('\n');
          const out = await llm.callText({
            llm: svc,
            provider: route.provider,
            model: route.model,
            system: '你在写一段群聊日记。用第一人称、两三句话、口语化、不要列表。'
                + '直接写日记正文，不要输出思考过程。',
            user: '以下是 ' + day + ' 的群聊片段：\n' + sample,
            // 推理模型会先输出 reasoning 块，300 容易被吃光导致正文为空（EMPTY）
            maxTokens: 800,
            source: 'qqbot-bnn:diary',
          });
          if (out.ok !== true) continue;
          const w = writeDiary(deps, gid, day, out.text);
          if (w.ok) done += 1;
        }
        return { detail: '日记写 ' + done + ' 篇' };
      },
    },
    {
      id: 'life',
      label: '生活流（群聊统计）',
      everyMs: 6 * 3600_000,
      run: async () => {
        const day = dayKey(0);
        if (!deps) return { detail: '数据层没就绪' };
        let done = 0;
        let rows = 0;
        for (const gid of groups()) {
          const lines = readDayLines(dataRoot, gid, day);
          if (lines.length === 0) continue;
          const byHour = new Map();
          for (const l of lines) {
            const h = new Date(Number(l.t) + 8 * 3600_000).getUTCHours();
            byHour.set(h, (byHour.get(h) ?? 0) + 1);
          }
          // ★ 必须传 dayKey（不是 date）。appendLifeRow 用 lastKey !== row.dayKey
          //   判断是否跨天；传错字段名会让它**每次运行都当成跨天**，把 today.jsonl
          //   改名覆盖到 archive/<同一天>.jsonl —— 越跑越丢数据。
          // ★ 同一小时只记一次：6 小时跑一次，不加去重会重复堆行。
          const seenHours = new Set(readDayHours(deps, gid, day));
          let wrote = 0;
          for (const [hour, count] of byHour) {
            if (seenHours.has(hour)) continue;
            const w = appendLifeRow(deps, gid, {
              hour,
              activity: 'chat',
              detail: '群里聊了 ' + count + ' 条',
              dayKey: day,
              at: Date.now(),
            });
            if (w && w.ok) { wrote += 1; rows += 1; }
          }
          if (wrote > 0) done += 1;
        }
        return { detail: '群聊统计 ' + rows + ' 行 / ' + done + ' 个群' };
      },
    },
    {
      id: 'mood_refresh',
      label: '情绪回归',
      // 每小时一次：情绪轴按「经过小时数」指数回归中性，跨天再把体力类拉回基准。
      // 为什么必须有：新插件的 drift 管线（说话时按语义信号漂移）没有接回来，
      // 使得 state/mood-axes.json 从 2026-12-10 起再没更新过 —— 生活流、
      // 心情文案、关系三维全部读一份 5 天前的死数据。
      // 这里只做「时间驱动的回归」（纯函数、幂等、不编情绪），
      // 保证没有对话信号时状态也不会永久冻结。
      everyMs: 3600_000,
      run: async () => {
        if (!deps) return { detail: '数据层没就绪' };
        const cur = readMoodAxes(deps);
        if (!cur.found) return { detail: '还没有情感轴快照，跳过' };
        const now = Date.now();
        let axes = applyTimeRevert({ ...cur.axes, updatedAt: cur.updatedAt }, now);
        const daily = applyDailyRecover(axes, now);
        if (daily && daily.axes) axes = daily.axes;
        const w = writeMoodAxes(deps, { ...axes, samples: cur.samples, updatedAt: now });
        if (!w || w.ok === false) return { detail: '写入失败：' + (w?.error || 'unknown') };
        return {
          detail: '情绪回归（日级恢复 ' + ((daily && daily.recovered) || []).length + ' 维）',
        };
      },
    },
    {
      id: 'memory_gc',
      label: '记忆清理',
      everyMs: 7 * DAY_MS,
      run: async () => {
        const dir = join(dataRoot, 'content', 'memory');
        if (!existsSync(dir)) return { detail: '无记忆目录' };
        let scanned = 0;
        for (const name of readdirSync(dir)) {
          if (name.endsWith('.md')) scanned += 1;
        }
        return { detail: '记忆 ' + scanned + ' 份（保留策略见注册表）' };
      },
    },
    {
      id: 'storage_scan',
      label: '存储巡检',
      everyMs: 7 * DAY_MS,
      run: async () => {
        let bytes = 0;
        let files = 0;
        const walk = (d) => {
          let names = [];
          try { names = readdirSync(d); } catch { return; }
          for (const n of names) {
            const full = join(d, n);
            try {
              const st = statSync(full);
              if (st.isDirectory()) walk(full);
              else { files += 1; bytes += st.size; }
            } catch { /* 跳过 */ }
          }
        };
        walk(join(dataRoot, 'content'));
        return { detail: files + ' 文件 / ' + (bytes / 1048576).toFixed(1) + ' MB' };
      },
    },
  ];
}
