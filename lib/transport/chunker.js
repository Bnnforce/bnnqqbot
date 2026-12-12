/**
 * Markdown 文本切分器
 *
 * 官方原实现只在「超过上限」时才切，整段回复会挤成一条。
 * 这里改成**按句子切成多条**（像真人一条条发），并保持原有约束。
 *
 * 为什么不是纯按换行：模型输出有时整段不换行，纯按换行会「有时切有时不切」，
 * 体验不稳定。所以：
 *   ① 有换行 → 先用换行分段（尊重模型自己分好的段）
 *   ② 每段再按句末标点切句（。！？；… 及半角）
 *   ③ 相邻短句合并成一条（避免「嗯。」单独发）
 *   ④ 单条超过 maxBytes（默认 180 字节 ≈ 60 汉字）就单独成条
 *   ⑤ 代码块 / GFM 表格 / 列表整块保留，不在中间断
 *   ⑥ 总条数受被动回复次数约束（默认最多 4 条，超出合并尾部）
 *
 * @param {string} text
 * @param {number} limit 单条字节上限（默认 3500，硬限制）
 * @param {number} maxMessages 最多几条（默认 4）
 * @param {number} softLimit 单条软上限（默认 180 字节，超了就切开更细）
 * @returns {string[]}
 */
const CODE_FENCE_OPEN = /^```/;
const GFM_TABLE_LINE = /^\|.+\|$/;
const LIST_LINE = /^\s*(?:[-*+]|\d+[.)])\s+/;
/** 句末标点 */
const SENTENCE_END = /[。！？；…!?;]+[」』"'）】》]?/g;
/** 过短句子的合并阈值（字符） */
const MIN_SENTENCE_CHARS = 6;
/** 单条软上限：一句超过这个字节数就单独成一条 */
const DEFAULT_SOFT_BYTES = 180;

function bytesOf(text) {
    return Buffer.byteLength(String(text ?? ''), 'utf8');
}

/**
 * 按换行+结构收集块。
 *
 * @param {string} text
 * @returns {Array<{text:string, atomic:boolean}>}
 */
function collectBlocks(text) {
    const blocks = [];
    let inCode = false;
    let blockKind = '';
    const pushBlock = (kind, line) => {
        const last = blocks[blocks.length - 1];
        if (last !== undefined && last.kind === kind) last.text += '\n' + line;
        else blocks.push({ kind, text: line, atomic: true });
    };

    for (const raw of text.split('\n')) {
        const line = raw.replace(/\s+$/, '');
        if (CODE_FENCE_OPEN.test(line.trim())) {
            inCode = !inCode;
            pushBlock('code', line);
            blockKind = inCode ? 'code' : '';
            continue;
        }
        if (inCode) { pushBlock('code', line); continue; }
        if (line.trim() === '') { blockKind = ''; continue; }

        if (GFM_TABLE_LINE.test(line.trim())) { blockKind = 'table'; pushBlock('table', line); continue; }
        if (LIST_LINE.test(line)) { blockKind = 'list'; pushBlock('list', line); continue; }
        if (blockKind === 'table') {
            if (GFM_TABLE_LINE.test(line.trim()) || /^\s+/.test(line)) { pushBlock('table', line); continue; }
            blockKind = '';
        }
        if (blockKind === 'list') {
            if (LIST_LINE.test(line) || /^\s+/.test(line)) { pushBlock('list', line); continue; }
            blockKind = '';
        }
        blocks.push({ kind: 'line', text: line, atomic: false });
    }
    return blocks;
}

/**
 * 把一段文字按句末标点切句。
 *
 * @param {string} text
 * @returns {string[]}
 */
function splitSentences(text) {
    const out = [];
    let start = 0;
    SENTENCE_END.lastIndex = 0;
    for (let m = SENTENCE_END.exec(text); m !== null; m = SENTENCE_END.exec(text)) {
        const end = m.index + m[0].length;
        const piece = text.slice(start, end).trim();
        if (piece) out.push(piece);
        start = end;
    }
    const rest = text.slice(start).trim();
    if (rest) out.push(rest);
    return out.length > 0 ? out : [text.trim()];
}

/**
 * 单条超上限时按字节硬切（尽量在句末/换行处断）。
 */
function hardSplit(text, limit) {
    const out = [];
    let rest = String(text);
    while (bytesOf(rest) > limit) {
        let lo = 1;
        let hi = rest.length;
        while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            if (bytesOf(rest.slice(0, mid)) <= limit) lo = mid;
            else hi = mid - 1;
        }
        let cut = Math.max(1, lo);
        const window = rest.slice(Math.max(0, cut - 200), cut);
        const idx = Math.max(window.lastIndexOf('。'), window.lastIndexOf('！'), window.lastIndexOf('？'), window.lastIndexOf('\n'));
        if (idx > 0) cut = Math.max(1, cut - window.length + idx + 1);
        out.push(rest.slice(0, cut));
        rest = rest.slice(cut);
    }
    if (rest) out.push(rest);
    return out;
}

/**
 * 切分 Markdown 文本为多条消息。
 *
 * @param {string} text
 * @param {number} limit 硬上限（字节）
 * @param {number} maxMessages 最多几条
 * @param {number} softLimit 单条软上限（字节）
 * @returns {string[]}
 */
export function chunkMarkdownText(text, limit, maxMessages = 4, softLimit = DEFAULT_SOFT_BYTES) {
    const source = String(text ?? '').replace(/\r\n/g, '\n').trim();
    if (!source) return [source];
    const byteLimit = Math.max(512, Number(limit) || 3500);
    const max = Math.max(1, Math.min(Number(maxMessages) || 4, 8));
    const soft = Math.max(60, Number(softLimit) || DEFAULT_SOFT_BYTES);

    // ① 换行 + 结构分块
    const blocks = collectBlocks(source);
    if (blocks.length === 0) return [source];

    // ② 把每块展开成句子（结构块整块保留）
    const sentences = [];
    for (const block of blocks) {
        if (block.atomic) { sentences.push({ text: block.text, atomic: true }); continue; }
        for (const s of splitSentences(block.text)) sentences.push({ text: s, atomic: false });
    }

    // ③ 合并：短句并到上一条；但单句已超软上限就独立成条
    const units = [];
    for (const item of sentences) {
        const prev = units[units.length - 1];
        const tooShort = prev !== undefined && !prev.atomic && !item.atomic && prev.text.length < MIN_SENTENCE_CHARS;
        const itemHuge = bytesOf(item.text) > soft;
        if (prev !== undefined && tooShort && !itemHuge) {
            prev.text = prev.text + item.text;
            continue;
        }
        units.push({ ...item });
    }

    // ④ 合并后仍超软上限的普通条，按句子再切一次
    const expanded = [];
    for (const u of units) {
        if (u.atomic || bytesOf(u.text) <= soft) { expanded.push(u); continue; }
        const pieces = splitSentences(u.text);
        if (pieces.length <= 1) { expanded.push(u); continue; }
        // 贪心拼到软上限
        let cur = '';
        for (const p of pieces) {
            const cand = cur ? cur + p : p;
            if (cur && bytesOf(cand) > soft) { expanded.push({ text: cur, atomic: false }); cur = p; }
            else cur = cand;
        }
        if (cur) expanded.push({ text: cur, atomic: false });
    }

    // ⑤ 条数上限：尾部合并
    let final = expanded;
    if (expanded.length > max) {
        const head = expanded.slice(0, max - 1);
        head.push({ text: expanded.slice(max - 1).map((u) => u.text).join(''), atomic: false });
        final = head;
    }

    // ⑥ 单条仍超硬上限 → 按字节硬切
    const out = [];
    for (const u of final) {
        const t = u.text.trim();
        if (!t) continue;
        if (bytesOf(t) > byteLimit) out.push(...hardSplit(t, byteLimit));
        else out.push(t);
    }
    return out.length > 0 ? out : [source];
}
