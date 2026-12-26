import { sendOutgoing } from "./send-out.js";
import { StreamingWriter } from "./streaming-writer.js";
/** 流式输出节流间隔(ms)：连续 chunk 累积后停顿该间隔才推送 */
const STREAM_THROTTLE_MS = 350;
export class OutboundBuffer {
    buffer = '';
    flushing = false;
    writer;
    bot;
    limit;
    logger;
    /** 构造时拍下的发送目标，本缓冲生命周期内不跟随会话 replyTarget 变化 */
    target;
    /**
     * @param {object} target 发送目标（含 scope/targetId/replyStyle）
     * @param {object} bot QQBot 实例
     * @param {number} limit 单条字节上限（保留参数；实际以 config 为准）
     * @param {object} logger 日志
     * @param {boolean} streamingEnabled 是否启用流式
     * @param {object} [config] **完整插件配置**
     *   之前没接这个参数，flush 里读 this.config 恒为 undefined ——
     *   用户在面板改的 textChunkBytes / messageSplitMax / replyFormat 对群聊回复全部不生效。
     */
    constructor(target, bot, limit, logger, streamingEnabled, config) {
        this.bot = bot;
        /** 单条消息的 UTF-8 字节上限（chunker 内部按换行切多条） */
        this.limit = limit;
        this.config = config && typeof config === 'object' ? config : {};
        this.logger = logger;
        this.target = target;
        // 单条流式消息的字节上限：取配置 textChunkBytes，但 QQ 流式 content_raw 有平台上限，
        // 压到不超过 1800 字节（约 600 汉字），超过就由 StreamingWriter 分段续发，避免被截成一半。
        const cfgChunkBytes = Number(this.config.textChunkBytes);
        const streamLimit = Number.isFinite(cfgChunkBytes) && cfgChunkBytes > 0
            ? Math.min(1800, Math.max(200, cfgChunkBytes))
            : 1800;
        this.writer = streamingEnabled
            ? new StreamingWriter({ bot, target: this.target, logger, throttleMs: STREAM_THROTTLE_MS, maxSegmentBytes: streamLimit })
            : null;
    }
    /** 追加文本增量 */
    append(text) {
        this.buffer += text;
        this.writer?.append(text);
    }
    /** 获取当前累积文本 */
    get text() {
        return this.buffer;
    }
    /** 重置累积文本（LLM 重试的新 attempt），流式会话保留由全量 update 重写 */
    reset() {
        this.buffer = '';
        this.writer?.reset();
    }
    /** 发送所有累积文本：流式优先，降级静态 */
    async flush() {
        if (this.flushing || !this.buffer.trim())
            return;
        this.flushing = true;
        // 本次要发送的快照长度：发送期间可能有新的 append，
        // finally 只能清掉这一截，否则新内容会被一起清空（实测丢消息）。
        let sentLength = 0;
        try {
            const snapshot = this.buffer;
            sentLength = snapshot.length;
            if (this.writer) {
                await this.writer.finish();
                // 流式成功（未降级）→ 直接返回
                if (!this.writer.shouldFallback)
                    return;
            }
            // 降级：静态发送（writer 不存在 or 流式失败）
            // 统一出口：群聊回复实际走这里，@回敬 / 引用回敬 / 分条全在 send-out
            await sendOutgoing({
                bot: this.bot,
                target: this.target,
                text: snapshot,
                config: this.config || {},
                tag: 'buffer-flush',
                onError: (err) => this.logger.error(`im-qqbot: flush failed: ${err instanceof Error ? err.message : String(err)}`),
            });
        }
        catch (err) {
            this.logger.error(`im-qqbot: flush failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        finally {
            // 只清掉已经发出去的那一截，保留发送期间新追加的内容
            this.buffer = this.buffer.length > sentLength ? this.buffer.slice(sentLength) : '';
            this.flushing = false;
            // 还有剩余就再发一轮（用 setTimeout 排到下一轮事件循环，避免递归过深）
            if (this.buffer.trim() && !this.writer) {
                setTimeout(() => { void this.flush(); }, 0);
            }
        }
    }
    /** 取消（异常/丢弃），中止流式并清空缓冲 */
    cancel() {
        this.writer?.abort();
        this.buffer = '';
    }
}
//# sourceMappingURL=outbound-buffer.js.map