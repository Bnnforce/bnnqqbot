/**
 * misc-kb — 群知识库：导入 MD/TXT、分块、BM25 检索、群内问答
 *
 * 命令：/知识库 添加 <标题> <内容> | /知识库 导入 <绝对路径 .md/.txt> | /知识库 列表 | /知识库 删除 <序号>
 *       /问 <问题>（检索 top3 片段）
 * 工具：search_kb（模型检索知识库）
 * 数据：content/modules/misc-kb/kb.json（隔离、有界，按群存）
 */
import { readFileSync, existsSync, statSync } from 'node:fs';

export const MAX_DOCS = 200;
export const MAX_CHUNKS_PER_DOC = 80;
export const MAX_CHUNK_CHARS = 1200;
export const MAX_IMPORT_BYTES = 512 * 1024;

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
  name: '群知识库',
  version: '1.0.0',

  register(ctx) {
    const gkOf = (p) => String(p?.groupId || p?.peerId || 'global');
    const load = () => ctx.data.json('kb.json', {});
    const mutate = (fn) => ctx.data.update('kb.json', (cur) => fn(cur && typeof cur === 'object' ? { ...cur } : {}));
    const docsOf = (gk) => { const g = load()[gk]; return g && Array.isArray(g.docs) ? g.docs : []; };
    const chunksOf = (gk) => {
      const out = [];
      for (const d of docsOf(gk)) for (const [i, text] of (d.chunks || []).entries()) out.push({ title: d.title, docId: d.id, idx: i, text });
      return out;
    };

    ctx.command({
      name: ['知识库', 'kb'],
      description: '群知识库：/知识库 添加 <标题> <内容> · /知识库 导入 <绝对路径.md/.txt> · /知识库 列表 · /知识库 删除 <序号>',
      async run(p) {
        const gk = gkOf(p); const raw = String(p.args || '').trim();
        if (!raw || raw === '列表' || raw === 'list') {
          const docs = docsOf(gk);
          if (!docs.length) return '本群知识库还是空的（/知识库 添加 标题 内容）。';
          return ['📚 **知识库**（' + docs.length + ' 篇）', ''].concat(docs.map((d, i) => (i + 1) + '. ' + d.title + '（' + (d.chunks || []).length + ' 段）')).concat(['', '/问 <问题> 检索；/知识库 删除 <序号>']).join('\n');
        }
        if (raw.startsWith('添加 ') || raw.startsWith('add ')) {
          const rest = raw.slice(raw.indexOf(' ') + 1).trim();
          const sp = rest.indexOf(' ');
          if (sp <= 0) return '格式：/知识库 添加 <标题> <内容>';
          const title = rest.slice(0, sp).trim().slice(0, 60); const text = rest.slice(sp + 1).trim().slice(0, 200_000);
          if (!title || !text) return '标题与内容都不能为空。';
          const chunks = chunkText(text);
          let replaced = false;
          await mutate((next) => { const g = next[gk] || (next[gk] = {}); const docs = Array.isArray(g.docs) ? g.docs : []; const old = docs.findIndex((d) => d.title === title); const doc = { id: 'd' + Date.now().toString(36), title, chunks, at: Date.now() }; if (old >= 0) { docs[old] = doc; replaced = true; } else docs.push(doc); g.docs = docs.slice(-MAX_DOCS); return next; });
          return (replaced ? '♻️ 已更新' : '✅ 已添加') + '《' + title + '》' + chunks.length + ' 段；/问 问题 可检索。';
        }
        if (raw.startsWith('导入 ') || raw.startsWith('import ')) {
          const path = raw.slice(raw.indexOf(' ') + 1).trim().replace(/^['\"]|['\"]$/g, '');
          if (!path) return '格式：/知识库 导入 <绝对路径 .md/.txt>';
          if (!existsSync(path)) return '文件不存在：' + path;
          try {
            const st = statSync(path);
            if (!st.isFile()) return '不是文件：' + path;
            if (st.size > MAX_IMPORT_BYTES) return '文件太大（>' + Math.round(MAX_IMPORT_BYTES / 1024) + 'KB）：' + st.size + ' 字节';
          } catch (e) { return '读文件失败：' + (e instanceof Error ? e.message : String(e)); }
          if (!/\.(md|txt)$/i.test(path)) return '只支持 .md / .txt 文件。';
          let text = '';
          try { text = readFileSync(path, 'utf8'); } catch (e) { return '读文件失败：' + (e instanceof Error ? e.message : String(e)); }
          const title = path.split(/[\\/]/).pop().replace(/\.(md|txt)$/i, '').slice(0, 60) || '未命名';
          const chunks = chunkText(text);
          if (!chunks.length) return '文件为空。';
          await mutate((next) => { const g = next[gk] || (next[gk] = {}); const docs = Array.isArray(g.docs) ? g.docs : []; const old = docs.findIndex((d) => d.title === title); const doc = { id: 'd' + Date.now().toString(36), title, chunks, at: Date.now(), source: path }; if (old >= 0) docs[old] = doc; else docs.push(doc); g.docs = docs.slice(-MAX_DOCS); return next; });
          return '📚 已导入《' + title + '》' + chunks.length + ' 段。';
        }
        if (raw.startsWith('删除 ') || raw.startsWith('del ') || raw.startsWith('remove ')) {
          const n = Number(raw.split(/\s+/)[1]);
          if (!Number.isFinite(n) || n < 1) return '格式：/知识库 删除 <序号>';
          let title = '';
          await mutate((next) => { const g = next[gk]; if (!g || !Array.isArray(g.docs) || !g.docs[n - 1]) return undefined; title = g.docs[n - 1].title; g.docs.splice(n - 1, 1); return next; });
          return title ? ('🗑️ 已删除《' + title + '》') : '没有第 ' + n + ' 篇。';
        }
        return '格式：/知识库 添加 <标题> <内容> | /知识库 导入 <路径> | /知识库 列表 | /知识库 删除 <序号>';
      },
    });

    ctx.command({
      name: ['问', 'ask'],
      description: '检索本群知识库：/问 <问题>（返回最相关的 3 段）',
      async run(p) {
        const gk = gkOf(p); const q = String(p.args || '').trim();
        if (!q) return '格式：/问 <问题>';
        const hits = bm25Search(chunksOf(gk), q, { topK: 3 });
        if (!hits.length) return '知识库里没有找到相关内容（先 /知识库 添加 或 导入）。';
        const lines = ['🔎 **关于**：' + q.slice(0, 60), ''];
        hits.forEach((h, i) => { lines.push((i + 1) + '. 《' + h.title + '》 ' + h.text.slice(0, 300).replace(/\n/g, ' ')); lines.push(''); });
        return lines.join('\n').trim();
      },
    });

    ctx.tool({
      name: 'search_kb',
      description: '检索本群知识库（MD/TXT 文档片段）。被问到群内资料、规则、FAQ 时先查，不要编造。',
      parameters: { type: 'object', properties: { query: { type: 'string', description: '检索问题/关键词' }, group_id: { type: 'string', description: '群 id；不填用当前会话所在群' }, top_k: { type: 'number', description: '返回片段数 1-5，默认 3' } }, required: ['query'] },
      run: async (args, callCtx) => {
        const fromCaller = String(callCtx?.caller?.scope === 'group' ? (callCtx.caller.targetId ?? '') : '').trim();
        const gk = String(args?.group_id ?? '').trim() || fromCaller;
        if (!gk) return { ok: false, error: '缺少 group_id（当前不在群聊上下文里）' };
        const q = String(args?.query ?? '').trim();
        if (!q) return { ok: false, error: '缺少 query' };
        const topK = Math.max(1, Math.min(5, Number(args?.top_k) || 3));
        const hits = bm25Search(chunksOf(gk), q, { topK });
        return { ok: true, query: q, hits, count: hits.length, note: hits.length ? '' : '知识库里没有找到相关内容' };
      },
    });

    ctx.prompt({
      name: 'misc-kb:hint',
      text: '群里有知识库（/知识库 添加/导入/列表/删除；/问 问题）。被问到群内资料、规则、FAQ 时先用 search_kb 查，查到就引用片段，查不到就照实说没有，不要编造。',
    });
  },
};