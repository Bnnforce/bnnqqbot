/**
 * 从命令上下文提取 scope + peerId
 */
import { authorId } from './author.js';
export function getScopePeer(cmdCtx) {
    const msg = cmdCtx.message;
    const scope = msg.kind === 'group' ? 'group' : 'c2c';
    const peerId = scope === 'group'
        ? (msg.groupOpenid ?? authorId(msg))
        : authorId(msg);
    return { scope, peerId };
}
//# sourceMappingURL=scope.js.map