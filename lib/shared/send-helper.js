import { sendOutgoing } from "../transport/send-out.js";
/**
 * 分块发送 markdown（斜杠命令回复用）
 *
 * 薄壳：真正的 @回敬 / 引用回敬 / 分条 / 诊断 全在 transport/send-out。
 * 保留这个函数名是为了不动官方命令文件里的 import。
 */
export async function sendMarkdownChunked(cmdCtx, content, chunkLimit) {
    return sendOutgoing({
        bot: cmdCtx.bot,
        target: cmdCtx.replyTarget,
        text: content,
        config: { textChunkBytes: Number(chunkLimit) || 3500 },
        tag: 'command',
    });
}
