const MIN_UPDATE_DELTA = 64;
export class StreamingWriter {
    fullText = '';
    session = null;
    sentChunkCount = 0;
    /** 上一次真正 update 的文本长度（M6：增量 < MIN_DELTA 时跳过重复全量推送） */
    lastPushedLength = 0;
    failed = false;
    finished = false;
    aborted = false;
    throttleTimer = null;
    chain = Promise.resolve();
    deps;
    /** 当前流式消息的起始偏移（超过单条上限时切开，新开一条流式消息续发） */
    segmentStart = 0;
    /** 单条流式消息最大字节数（QQ 流式 content_raw 有平台上限，整段发会被截断） */
    maxSegmentBytes;
    constructor(deps) {
        this.deps = deps;
        const lim = Number(deps?.maxSegmentBytes);
        this.maxSegmentBytes = Number.isFinite(lim) && lim >= 200 ? Math.floor(lim) : 1800;
    }
    /** 是否应降级为静态发送：从未成功发送过任何分片 */
    get shouldFallback() {
        return this.sentChunkCount === 0;
    }
    /** 累积全文（降级静态发送时使用） */
    get text() {
        return this.fullText;
    }
    /** 当前这段流式消息要发送的文本（上一段已 complete 时从 segmentStart 开始） */
    get segmentText() {
        return this.fullText.slice(this.segmentStart);
    }
    /**
     * 重置累积文本（LLM 重试的新 attempt）。
     *
     * 保留已打开的流式会话与 sentChunkCount：QQ 流式 update 是全量替换语义，
     * 新 attempt 的增量会把同一条消息整体重写，用户不会看到两条消息；
     * sentChunkCount 保留则防止重试后误判"从未发送"而降级静态造成重复。
     */
    reset() {
        if (this.finished)
            return;
        this.fullText = '';
        this.segmentStart = 0;
        // 新 attempt 的文本会整体重写同一条消息：重置已推送长度并强制下一次 update
        this.lastPushedLength = 0;
        this.forceNextUpdate = true;
    }
    /** 追加增量文本，节流（throttle）后 update 全量 */
    append(delta) {
        if (this.finished)
            return;
        this.fullText += delta;
        // throttle：仅在无 pending timer 时启动，固定间隔 flush。
        // 不用 debounce（否则 chunk 持续到达时永远憋着，流式退化成一次性全量发送）
        if (this.throttleTimer === null) {
            this.throttleTimer = setTimeout(() => {
                this.throttleTimer = null;
                this.enqueue();
            }, this.deps.throttleMs);
        }
    }
    /** 结束：flush 最终文本 + complete 收尾 */
    async finish() {
        if (this.finished)
            return;
        this.finished = true;
        if (this.throttleTimer) {
            clearTimeout(this.throttleTimer);
            this.throttleTimer = null;
        }
        // 立即把最终累积文本入队（覆盖节流未触发的场景；强制推送不受增量阈值限制）
        this.forceNextUpdate = true;
        this.enqueue();
        await this.chain;
        // 只要 session 存在就 complete（关闭流式消息，无论是否降级）
        if (this.session) {
            try {
                await this.session.complete();
            }
            catch (err) {
                this.deps.logger.error(`im-qqbot: stream complete failed: ${err instanceof Error ? err.message : String(err)}`);
            }
        }
    }
    /** 中止（异常/取消）：关闭已打开的流式会话，避免悬挂 */
    abort() {
        if (this.finished)
            return;
        this.finished = true;
        this.aborted = true;
        if (this.throttleTimer) {
            clearTimeout(this.throttleTimer);
            this.throttleTimer = null;
        }
        // 串行 complete（排在 pending update 之后），关闭已打开的流式会话
        this.chain = this.chain.then(async () => {
            if (this.session) {
                try {
                    await this.session.complete();
                }
                catch (err) {
                    this.deps.logger.error(`im-qqbot: stream abort complete failed: ${err instanceof Error ? err.message : String(err)}`);
                }
            }
        });
    }
    /** 入队一次 update（串行，保证顺序） */
    enqueue() {
        this.chain = this.chain.then(() => this.pushUpdate());
    }
    /** 按字节/句末找一个切分点（返回切分长度，0 表示找不到合适位置） */
    splitIndex(text, limitBytes) {
        if (Buffer.byteLength(text, 'utf8') <= limitBytes) return 0;
        // 先按字符二分找到不超过 limitBytes 的位置
        let lo = 1;
        let hi = text.length;
        while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            if (Buffer.byteLength(text.slice(0, mid), 'utf8') <= limitBytes) lo = mid;
            else hi = mid - 1;
        }
        let cut = Math.max(1, lo);
        const window = text.slice(Math.max(0, cut - 120), cut);
        const idx = Math.max(window.lastIndexOf('。'), window.lastIndexOf('！'), window.lastIndexOf('？'), window.lastIndexOf('\n'));
        if (idx > 0) cut = Math.max(1, cut - window.length + idx + 1);
        return cut;
    }
    /** 推送当前累积文本（首次 openStream + update 全量；超长自动分段续发新流） */
    async pushUpdate() {
        if (this.aborted || this.failed || !this.fullText)
            return;
        // 处理分段：当前段超过单条上限时，先把已确定的前半段发完并 complete，再新开一条流式消息续发
        while (true) {
            const segment = this.segmentText;
            if (!segment) return;
            const cut = this.splitIndex(segment, this.maxSegmentBytes);
            const piece = cut > 0 ? segment.slice(0, cut) : segment;
            const isLast = cut <= 0;
            // 每条流式消息只装当前段的内容（超过上限会 complete 后新开一条，不能在后面那条重复前面全部内容）
            const finalText = piece;
            // M6：QQ 流式 update 是全量替换；增量太小时跳过，避免 O(n²) 上行。
            // 最终文本由 finish() 强制推送（force=true 不受此限制）。
            if (isLast && !this.forceNextUpdate && this.sentChunkCount > 0 && finalText.length - this.lastPushedLength < MIN_UPDATE_DELTA)
                return;
            if (!this.session) {
                try {
                    this.session = this.deps.bot.openStream(this.deps.target);
                    this.deps.logger.debug(`im-qqbot: stream opened (chars=${this.fullText.length})`);
                }
                catch (err) {
                    this.failed = true;
                    this.deps.logger.warn(`im-qqbot: openStream failed, fallback to static: ${err instanceof Error ? err.message : String(err)}`);
                    return;
                }
            }
            try {
                await this.session.update(finalText);
                this.sentChunkCount++;
                this.lastPushedLength = finalText.length;
                this.forceNextUpdate = false;
            }
            catch (err) {
                this.deps.logger.warn(`im-qqbot: stream update failed: ${err instanceof Error ? err.message : String(err)}`);
                return;
            }
            if (isLast) return;
            // 这一段发完了：complete 关闭当前流式消息，新开一条接着发剩余内容（平台不会把整段截成一半）
            try { await this.session.complete(); } catch (err) { this.deps.logger.warn(`im-qqbot: stream segment complete failed: ${err instanceof Error ? err.message : String(err)}`); }
            this.session = null;
            this.segmentStart += piece.length;
            this.lastPushedLength = 0;
            this.forceNextUpdate = true;
        }
    }
}
//# sourceMappingURL=streaming-writer.js.map