/**
 * misc-kb — 群知识记忆库（2026-12 与群记忆合并）
 *
 * 存储：基础层 kind knowledge —— content/knowledge/<群>/<id>.md（Markdown + frontmatter）
 *       + _index.jsonl 索引。旧 kb.json 首次访问时自动迁移进来（幂等）。
 *
 * 命令：/知识库（别名 /知识） 添加 <标题> <内容> | 导入 <绝对路径 .md/.txt> | 列表 | 删除 <序号>
 *       /问 <问题>（BM25 top3）
 * 工具：search_kb（旧名，保留）；memory_search / memory_write / memory_list（统一工具族）
 */
import { readFileSync, existsSync, statSync } from 'node:fs';

export const MAX_DOCS = 200;
export const MAX_CHUNKS_PER_DOC = 80;
export const MAX_CHUNK_CHARS = 1200;
export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

export function chunkText(text, size = 600, overlap = 80) {
  const s = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!s) return [];
  const out = [];
  const step = Math.max(1, size - overlap);
  for (let i = 0; i < s.length && out.length < MAX_CHUNKS_PER_DOC; i += step) {
    const piece = s.slice(i, i + size).trim();
    if (piece) out.push(piece.slice(0, MAX_CHUNK_CHARS));
    if (i + size >= s.length) break;
  }
  return out;
}

/** 分词：中文 bigram + 英文/数字词 + 单字（短查询兜底） */
export function tokenize(text) {
  const s = String(text || '').toLowerCase();
  const tokens = [];
  for (const m of s.matchAll(/[a-z0-9_]+/g)) tokens.push(m[0]);
  const cjk = (s.match(/[\u4e00-\u9fa5]/g) || []);
  for (let i = 0; i < cjk.length; i += 1) {
    tokens.push(cjk[i]);
    if (i + 1 < cjk.length) tokens.push(cjk[i] + cjk[i + 1]);
  }
  return tokens;
}

/** BM25（纯函数版，保留给旧调用/测试；实际检索走 knowledge.searchNotes） */
export function bm25Search(chunks, query, { k1 = 1.2, b = 0.75, topK = 3 } = {}) {
  const qTokens = tokenize(query);
  if (!chunks || chunks.length === 0 || qTokens.length === 0) return [];
  const docs = chunks.map((c) => { const t = tokenize(c.text); return { ...c, tf: t.reduce((m, x) => { m[x] = (m[x] || 0) + 1; return m; }, {}), len: t.length }; });
  const N = docs.length;
  const avgLen = docs.reduce((sum, d) => sum + d.len, 0) / Math.max(1, N);
  const df = {};
  for (const d of docs) for (const t of Object.keys(d.tf)) df[t] = (df[t] || 0) + 1;
  const qUnique = [...new Set(qTokens)];
  for (const d of docs) {
    let score = 0;
    for (const t of qUnique) {
      const f = d.tf[t] || 0;
      if (!f) continue;
      const idf = Math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / Math.max(1, avgLen))));
    }
    d.score = score;
  }
  return docs.filter((d) => d.score > 0).sort((a, b2) => b2.score - a.score).slice(0, topK).map((d) => ({ title: d.title, text: d.text, score: Math.round(d.score * 1000) / 1000 }));
}

export default {
  id: 'misc-kb',
  name: '群知识记忆库',
  version: '2.0.0',

  register(ctx) {
    const gkOf = (p) => String(p?.groupId || p?.peerId || 'global');
    /** 基础层知识记忆库（唯一存储；模块不再自己落 kb.json） */
    const K = () => (ctx.base && ctx.base.kinds && ctx.base.kinds.knowledge) || null;
    const depsOf = () => ctx.base && ctx.base.deps;
    const needK = () => {
      const k = K();
      if (!k) throw new Error('基础层知识记忆库未接上（ctx.base.kinds.knowledge 缺失）');
      return k;
    };
    /** P0 语义检索：优先混合（embedding），未启用/失败自动降级回 BM25+哈希向量 */
    const searchHits = async (gk, q, opts = {}) => {
      const k = needK();
      if (typeof k.searchNotesHybrid === 'function') {
        try { return await k.searchNotesHybrid(depsOf(), gk, q, opts); } catch { /* 降级 */ }
      }
      return k.searchNotes(depsOf(), gk, q, opts);
    };
    /** 旧 kb.json（只读，用于一次性迁移） */
    const legacyAll = () => {
      try { return ctx.data && typeof ctx.data.json === 'function' ? (ctx.data.json('kb.json', {}) || {}) : {}; } catch { return {}; }
    };
    /** 首次访问某群：把旧 kb.json 的 docs 迁进 knowledge（幂等） */
    const migrated = new Set();
    const ensureMigrated = async (gk) => {
      if (migrated.has(gk)) return;
      migrated.add(gk);
      const k = K();
      if (!k) return;
      try {
        if (k.listNotes(depsOf(), gk).length > 0) return;
        const old = legacyAll()[gk];
        const docs = Array.isArray(old && old.docs) ? old.docs : [];
        if (docs.length === 0) return;
        await k.importLegacy(depsOf(), gk, { kbDocs: docs });
      } catch { /* 迁移失败不阻断使用 */ }
    };
    /** 知识类笔记（排除 memory 卡） */
    const docsOf = (gk) => {
      const k = K();
      if (!k) return [];
      try { return k.listNotes(depsOf(), gk).filter((n) => n.kind === 'knowledge').map((n) => ({ id: n.id, title: n.title, byId: n.byId, at: n.at, chars: n.chars })); } catch { return []; }
    };
    const bodyOf = (gk, id) => {
      try { const n = needK().readNote(depsOf(), gk, id); return n ? n.body : ''; } catch { return ''; }
    };
    /** 聚合权限：主人 / 管理员（导入本机文件、删别人的文档用） */
    const isManager = (p) => {
      const uid = String(p?.senderId || '');
      if (!uid) return false;
      const pf = String(p?.platform || p?.replyTarget?.platform || '');
      try { return ctx.isOwner(uid, pf) === true || ctx.canManage(uid, pf) === true; } catch { return false; }
    };
    const canEditDoc = (doc, p) => {
      const uid = String(p?.senderId || '');
      if (!uid) return false;
      if (isManager(p)) return true;
      return Boolean(doc && String(doc.byId || '') && String(doc.byId) === uid);
    };
    /** 写一篇（同标题覆盖；id 复用；有界） */
    const saveDoc = async (gk, { title, text, byId, source }) => {
      const k = needK();
      const docs = docsOf(gk);
      const old = docs.find((d) => d.title === title);
      const r = await k.upsertNote(depsOf(), gk, {
        ...(old ? { id: old.id } : {}),
        kind: 'knowledge', title, body: String(text || '').slice(0, 200_000),
        byId: String(byId || ''), source: String(source || 'kb'),
      });
      // 超出有界：删最旧的（按 updatedAt 升序，保留最新 MAX_DOCS 篇）
      const all = docsOf(gk);
      if (all.length > MAX_DOCS) {
        const sorted = all.slice().sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
        for (const d of sorted.slice(0, all.length - MAX_DOCS)) {
          if (d.id !== r.id) { try { await k.deleteNote(depsOf(), gk, d.id); } catch { /* ignore */ } }
        }
      }
      return { id: r.id, replaced: Boolean(old), chunks: chunkText(text).length };
    };

    const runKb = async (p, gk, shared) => {
      const cmd = shared ? '/知识' : '/知识库';
      const label = shared ? '共享知识库' : '本群知识库';
      await ensureMigrated(gk);
      const raw = String(p.args || '').trim();
      if (!raw || raw === '列表' || raw === 'list') {
        const docs = docsOf(gk);
        if (!docs.length) return label + '还是空的（' + cmd + ' 添加 标题 内容）。';
        return ['📚 **' + label + '**（' + docs.length + ' 篇）', ''].concat(docs.map((d, i) => (i + 1) + '. ' + d.title + '（' + chunkText(bodyOf(gk, d.id)).length + ' 段）')).concat(['', '/问 <问题> 检索；' + cmd + ' 删除 <序号>']).join('\n');
      }
      if (shared && (raw === '扫描' || raw === 'scan' || raw === '刷新')) {
        if (!isManager(p)) return '扫描资料库需要主人或管理员权限。';
        try {
          const r = await ctx.base.knowledgeScan({ force: false });
          const by = Object.entries(r.bySource || {}).map(([k, v]) => k + ' ' + v).join(' / ');
          return '🔎 资料扫描完成：新增 ' + r.added + ' / 更新 ' + r.updated + ' / 跳过 ' + r.skipped + ' / 清理 ' + r.removed + (by ? '（' + by + '）' : '') + (r.errors && r.errors.length ? ' · ' + r.errors.length + ' 个错误' : '');
        } catch (e) { return '扫描失败：' + (e instanceof Error ? e.message : String(e)); }
      }
      if (shared && (raw === '统计' || raw === 'stats')) {
        try {
          const s = ctx.base.knowledgeStats();
          const by = Object.entries(s.bySource || {}).map(([k, v]) => '  · ' + k + '：' + v).join('\n');
          return ['📊 共享知识库：' + s.total + ' 篇 / ' + s.chars + ' 字', '分组：' + s.groups.map((g) => (g.shared ? '共享 ' : g.group + ' ') + g.count).join(' / '), '来源：', by || '  （空）', '上次扫描：' + (s.lastScanAt || '从未')].join('\n');
        } catch (e) { return '统计失败：' + (e instanceof Error ? e.message : String(e)); }
      }
      if (raw.startsWith('搜索 ') || raw.startsWith('search ')) {
        const q = raw.slice(raw.indexOf(' ') + 1).trim();
        if (!q) return '格式：' + cmd + ' 搜索 <关键词>';
        const hits = await searchHits(gk, q, { topK: 3 });
        if (!hits.length) return '没有找到相关内容。';
        return ['🔎 搜索：' + q.slice(0, 40), ''].concat(hits.map((h, i) => (i + 1) + '. 《' + h.title + '》' + (h.scope === 'global' && gk !== 'global' ? '（共享）' : '') + ' ' + String(h.text).replace(/\n/g, ' ').slice(0, 220))).join('\n');
      }
      if (raw.startsWith('添加 ') || raw.startsWith('add ')) {
        const rest = raw.slice(raw.indexOf(' ') + 1).trim();
        const sp = rest.indexOf(' ');
        if (sp <= 0) return '格式：' + cmd + ' 添加 <标题> <内容>';
        const title = rest.slice(0, sp).trim().slice(0, 60); const text = rest.slice(sp + 1).trim().slice(0, 200_000);
        if (!title || !text) return '标题与内容都不能为空。';
        let saved;
        try { saved = await saveDoc(gk, { title, text, byId: p.senderId, source: shared ? 'chat-shared' : 'chat' }); } catch (e) { return '保存失败：' + (e instanceof Error ? e.message : String(e)); }
        return (saved.replaced ? '♻️ 已更新' : '✅ 已添加') + '《' + title + '》' + saved.chunks + ' 段' + (shared ? '（共享库，所有群与面板可见）' : '') + '；/问 问题 可检索。';
      }
      if (raw.startsWith('导入 ') || raw.startsWith('import ')) {
        const path = raw.slice(raw.indexOf(' ') + 1).trim().replace(/^['"]|['"]$/g, '');
        if (!path) return '格式：' + cmd + ' 导入 <绝对路径 .md/.txt>';
        if (!isManager(p)) return '导入本机文件需要主人或管理员权限（普通成员可用 ' + cmd + ' 添加 标题 内容）。';
        if (!existsSync(path)) return '文件不存在：' + path;
        try {
          const st = statSync(path);
          if (!st.isFile()) return '不是文件：' + path;
          if (st.size > MAX_IMPORT_BYTES) return '文件太大（>' + Math.round(MAX_IMPORT_BYTES / 1024) + 'KB）：' + st.size + ' 字节';
        } catch (e) { return '读文件失败：' + (e instanceof Error ? e.message : String(e)); }
        let text = '';
        try {
          if (/\.(md|txt)$/i.test(path)) text = readFileSync(path, 'utf8');
          else if (ctx.base.document && typeof ctx.base.document.extractText === 'function') {
            const ex = ctx.base.document.extractText(readFileSync(path), path);
            if (!ex || ex.ok !== true) return '解析失败：' + String((ex && ex.error) || '不支持的格式');
            text = String(ex.text || '');
          } else return '只支持 .md / .txt 文件（文档解析能力未就绪）。';
        } catch (e) { return '读文件失败：' + (e instanceof Error ? e.message : String(e)); }
        const title = path.split(/[\\/]/).pop().replace(/\.[a-z0-9]+$/i, '').slice(0, 60) || '未命名';
        if (!chunkText(text).length) return '文件为空。';
        let saved;
        try { saved = await saveDoc(gk, { title, text, byId: p.senderId, source: path }); } catch (e) { return '保存失败：' + (e instanceof Error ? e.message : String(e)); }
        return '📚 已导入《' + title + '》' + saved.chunks + ' 段' + (shared ? '（共享库）' : '') + '。';
      }
      if (raw.startsWith('删除 ') || raw.startsWith('del ') || raw.startsWith('remove ')) {
        const n = Number(raw.split(/\s+/)[1]);
        if (!Number.isFinite(n) || n < 1) return '格式：' + cmd + ' 删除 <序号>';
        const target = docsOf(gk)[n - 1];
        if (!target) return '没有第 ' + n + ' 篇。';
        if (!canEditDoc(target, p)) return '只能删自己添加的知识库文档（主人/管理员可删任何人的）。';
        try {
          const r = await needK().deleteNote(depsOf(), gk, target.id);
          return r.ok ? ('🗑️ 已删除《' + target.title + '》') : '文档已变化，重试一次。';
        } catch (e) { return '删除失败：' + (e instanceof Error ? e.message : String(e)); }
      }
      return '格式：' + cmd + ' 添加 <标题> <内容> | 导入 <路径> | 列表 | 搜索 <词> | 删除 <序号>' + (shared ? ' | 扫描 | 统计' : '');
    };

    ctx.command({
      name: ['知识库', 'kb'],
      description: '本群知识记忆库：/知识库 添加 <标题> <内容> · 导入 <绝对路径，支持 md/txt/docx/xlsx/pdf/html/csv/json> · 列表 · 删除 <序号> · 搜索 <词>',
      async run(p) { return runKb(p, gkOf(p), false); },
    });

    ctx.command({
      name: ['知识', 'shared'],
      description: '共享知识库（所有群与 DSH 面板共用）：/知识 添加 <标题> <内容> · 导入 <路径> · 列表 · 搜索 <词> · 删除 <序号> · 扫描（管理员）· 统计',
      async run(p) { return runKb(p, 'global', true); },
    });

    ctx.command({
      name: ['问', 'ask'],
      description: '检索本群知识记忆库：/问 <问题>（返回最相关的 3 段）',
      async run(p) {
        const gk = gkOf(p); const q = String(p.args || '').trim();
        await ensureMigrated(gk);
        if (!q) return '格式：/问 <问题>';
        const hits = await searchHits(gk, q, { topK: 3 });
        if (!hits.length) return '知识库里没有找到相关内容（先 /知识 添加 或 导入）。';
        const lines = ['🔎 **关于**：' + q.slice(0, 60), ''];
        hits.forEach((h, i) => { lines.push((i + 1) + '. 《' + h.title + '》' + (h.scope === 'global' && gk !== 'global' ? '（共享）' : '') + ' ' + h.text.slice(0, 300).replace(/\n/g, ' ')); lines.push(''); });
        return lines.join('\n').trim();
      },
    });

    ctx.tool({
      name: 'search_kb',
      description: '检索本群知识记忆库（旧工具名；新代码用 memory_search）。被问到群内资料、规则、FAQ 时先查，不要编造。',
      parameters: { type: 'object', properties: { query: { type: 'string', description: '检索问题/关键词' }, group_id: { type: 'string', description: '群 id；不填用当前会话所在群' }, top_k: { type: 'number', description: '返回片段数 1-5，默认 3' } }, required: ['query'] },
      run: async (args, callCtx) => {
        const fromCaller = String(callCtx?.caller?.scope === 'group' ? (callCtx.caller.targetId ?? '') : '').trim();
        const gk = String(args?.group_id ?? '').trim() || fromCaller;
        if (!gk) return { ok: false, error: '缺少 group_id（当前不在群聊上下文里）' };
        const q = String(args?.query ?? '').trim();
        if (!q) return { ok: false, error: '缺少 query' };
        const topK = Math.max(1, Math.min(5, Number(args?.top_k) || 3));
        await ensureMigrated(gk);
        const hits = (await searchHits(gk, q, { topK })).map((h) => ({ title: h.title, text: h.text, noteId: h.noteId }));
        return { ok: true, query: q, hits, count: hits.length, note: hits.length ? '' : '知识库里没有找到相关内容' };
      },
    });

    /* ── 统一工具族 memory_search / memory_write / memory_list ── */
    ctx.tool({
      name: 'memory_search',
      description: '在知识记忆库里检索（本群 + 共享库一起搜；记忆与知识库已合并）：返回最相关的片段。被问到群资料、工作办公资料、规则、FAQ 或以前记过的事时先查，不要编造。',
      parameters: { type: 'object', properties: { query: { type: 'string', description: '检索问题/关键词' }, group_id: { type: 'string', description: '群 openid；不填用当前会话所在群' }, top_k: { type: 'number', description: '返回片段数 1-5，默认 3' }, kind: { type: 'string', description: '限定种类：memory / knowledge；不填不限' } }, required: ['query'] },
      run: async (args, callCtx) => {
        const fromCaller = String(callCtx?.caller?.scope === 'group' ? (callCtx.caller.targetId ?? '') : '').trim();
        const gk = String(args?.group_id ?? '').trim() || fromCaller;
        if (!gk) return { ok: false, error: '缺少 group_id（当前不在群聊上下文里）' };
        const q = String(args?.query ?? '').trim();
        if (!q) return { ok: false, error: '缺少 query' };
        const topK = Math.max(1, Math.min(5, Number(args?.top_k) || 3));
        const kind = String(args?.kind ?? '').trim();
        await ensureMigrated(gk);
        const hits = (await searchHits(gk, q, { topK: kind ? 8 : topK }))
          .filter((h) => !kind || h.kind === kind).slice(0, topK)
          .map((h) => ({ title: h.title, text: h.text, kind: h.kind, noteId: h.noteId }));
        return { ok: true, query: q, hits, count: hits.length, note: hits.length ? '' : '知识记忆库里没有找到相关内容' };
      },
    });
    ctx.tool({
      name: 'memory_write',
      description: '把一条内容写入知识记忆库：kind=memory 追加一条记忆（任何群友都能记，/记住 同款）；kind=knowledge 写一篇知识笔记（同标题覆盖）；scope=shared 写共享库（所有群/工作办公资料共用）。',
      parameters: { type: 'object', properties: { text: { type: 'string', description: '正文' }, title: { type: 'string', description: '标题（kind=knowledge 时必填；不填则取正文前 40 字）' }, kind: { type: 'string', description: 'memory 或 knowledge，默认 memory' }, scope: { type: 'string', description: 'group（默认，本群）或 shared（共享库，所有群可见）' }, group_id: { type: 'string', description: '群 openid；不填用当前会话所在群' } }, required: ['text'] },
      run: async (args, callCtx) => {
        const fromCaller = String(callCtx?.caller?.scope === 'group' ? (callCtx.caller.targetId ?? '') : '').trim();
        const sharedWrite = String(args?.scope ?? '').trim() === 'shared';
        const gk = sharedWrite ? 'global' : (String(args?.group_id ?? '').trim() || fromCaller);
        if (!gk) return { ok: false, error: '缺少 group_id（当前不在群聊上下文里）' };
        const text = String(args?.text ?? '').trim();
        if (!text) return { ok: false, error: '缺少 text' };
        const kind = String(args?.kind ?? 'memory') === 'knowledge' ? 'knowledge' : 'memory';
        const senderId = String(callCtx?.caller?.senderId ?? callCtx?.caller?.userId ?? '');
        await ensureMigrated(gk);
        try {
          if (kind === 'memory') {
            const r = await needK().appendMemory(depsOf(), gk, text, { byId: senderId, source: 'tool' });
            if (!r || r.ok !== true) return { ok: false, error: (r && r.error) || '写入失败' };
            return { ok: true, kind: 'memory', groupId: gk, line: r.line };
          }
          const title = String(args?.title || text.replace(/\s+/g, ' ').slice(0, 40));
          const saved = await saveDoc(gk, { title, text, byId: senderId, source: 'tool' });
          return { ok: true, kind: 'knowledge', groupId: gk, id: saved.id, title, replaced: saved.replaced, chunks: saved.chunks };
        } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
      },
    });
    ctx.tool({
      name: 'memory_list',
      description: '列出知识记忆库里的条目（本群 + 共享库；标题/种类/字数）。group_id 不填用当前会话所在群。',
      parameters: { type: 'object', properties: { group_id: { type: 'string', description: '群 openid；不填用当前会话所在群' }, kind: { type: 'string', description: '只看 memory 或 knowledge；不填全部' } } },
      run: async (args, callCtx) => {
        const fromCaller = String(callCtx?.caller?.scope === 'group' ? (callCtx.caller.targetId ?? '') : '').trim();
        const gk = String(args?.group_id ?? '').trim() || fromCaller;
        if (!gk) return { ok: false, error: '缺少 group_id（当前不在群聊上下文里）' };
        const kind = String(args?.kind ?? '').trim();
        await ensureMigrated(gk);
        const out = needK().listNotes(depsOf(), gk).filter((n) => !kind || n.kind === kind).map((n) => ({ id: n.id, title: n.title, kind: n.kind, chars: n.chars, updatedAt: n.updatedAt }));
        // 共享库一并列出（所有群可见；标出 scope）
        if (gk !== 'global') {
          try {
            for (const n of needK().listNotes(depsOf(), 'global')) {
              if (kind && n.kind !== kind) continue;
              out.push({ id: n.id, title: n.title, kind: n.kind, chars: n.chars, updatedAt: n.updatedAt, scope: 'shared', source: n.source });
            }
          } catch { /* 共享库读不到不影响本群 */ }
        }
        return { ok: true, groupId: gk, count: out.length, notes: out };
      },
    });

    ctx.prompt({
      name: 'misc-kb:hint',
      text: '有「知识记忆库」（记忆与知识库合并）+ 共享库（所有群共用，含工作办公资料、场景/事件库/人格/资料自动扫描，DSH 面板可增删）：本群用 /知识库 添加/导入/列表/搜索/删除；共享库用 /知识 添加/导入/列表/搜索/删除/扫描/统计；/问 问题；/记住 追加一条记忆。被问到群内或共享资料、规则、FAQ、以前记过的事时先用 memory_search 查（旧名 search_kb 也可），查到就引用片段，查不到就照实说没有，不要编造。',
    });
  },
};
