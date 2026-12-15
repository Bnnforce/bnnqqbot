/**
 * QQ Bot 凭据与配置持久化 — 写入 dsh profile 的 cordis.patch.yml
 *
 * 该文件是宿主的组合覆盖层，存在多个写者（宿主设置流程、本插件、用户手工编辑）。
 * 写入遵循四条约束：
 *
 * 1. 文档保真：用 eemeli/yaml 的 Document API 原地编辑，注释、锚点、
 *    `!!js` 表达式、insert 行等所有本插件不拥有的内容一律原样保留；
 * 2. fail-closed：非法 YAML / 顶层非数组 / config 非映射 / 配置被锚点
 *    共享时拒绝写入、保留原文件；
 * 3. 原子写：同目录临时文件 + rename，崩溃不会留下截断的半份文件；
 * 4. 乐观校验：写入前重读比对（外部并发改动则重试合并），写入后读回
 *    验证本插件条目正确、其他条目集合不变，失败则回滚原内容。
 */
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { chmodSync, closeSync, existsSync, fchmodSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { parseDocument, isMap, isSeq, isScalar, YAMLMap } from 'yaml';
import { AccessControlSchema } from "../config.js";
export class AccessConfigConflict extends Error {
    constructor() { super('机器人账号、访问设置或白名单已更新，请刷新配置后确认并保存。'); }
}
export function accessRevision(access, appId = '') {
    return createHash('sha256').update(JSON.stringify([
        appId, access.c2cMode, access.c2cAllow, access.groupMode, access.groupAllow, access.commandMode ?? 'open',
    ])).digest('hex');
}
function savedAccess(config, fallback) {
    const base = AccessControlSchema((fallback ?? {}));
    const node = config?.get('access', true);
    if (node === undefined)
        return base;
    if (!isMap(node))
        throw new PatchFormatError('access 必须是映射');
    return AccessControlSchema({ ...base, ...node.toJSON() });
}
function readProfileConfig(profileDir) {
    const path = profileDir && resolve(profileDir, 'cordis.patch.yml');
    return path && existsSync(path) ? findEntryConfig(parseProfilePatch(readFileSync(path, 'utf8'))) : undefined;
}
/**
 * 读取 bnnqqbot 条目已保存的配置（纯 JSON 对象）。
 *
 * 用途：配置回显必须以「文件里刚写入的值」为准 —— 保存后宿主 HMR 重载完成前，
 * 旧 fiber 内存里的 config 仍是旧值，面板读回会显示旧值、客户端确认流程随后
 * 报「保存结果未确认」。这里直接读 patch 文件，让回显立刻反映已落盘的值。
 *
 * @param profileDir profile 目录
 * @returns {Record<string, unknown>|undefined} 条目不存在或不是映射时 undefined
 */
export function readProfileConfigValues(profileDir) {
    const config = readProfileConfig(profileDir);
    if (config === undefined)
        return undefined;
    try {
        const value = config.toJSON();
        return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
    }
    catch {
        return undefined;
    }
}
function explicitAppId(value) {
    return typeof value === 'string' && value && value !== '__FROM_ENV__' && !value.startsWith('process.env')
        ? value : undefined;
}
function checkedAppId(config, expectedAppId) {
    const node = config?.get('appId', true);
    const saved = isScalar(node) && (node.tag === undefined || node.tag === 'tag:yaml.org,2002:str')
        ? explicitAppId(node.value) : undefined;
    const expected = explicitAppId(expectedAppId);
    if (saved && expected && saved !== expected)
        throw new AccessConfigConflict();
    return saved ?? expected ?? '';
}
/** Read persisted membership even while the old plugin fiber is still serving requests. */
export function readProfileAccess(fallback, profileDir, expectedAppId) {
    const config = readProfileConfig(profileDir);
    checkedAppId(config, expectedAppId);
    return savedAccess(config, fallback);
}
export function readProfileAccessSnapshot(fallback, profileDir, expectedAppId) {
    const config = readProfileConfig(profileDir);
    const appId = checkedAppId(config, expectedAppId);
    const access = savedAccess(config, fallback);
    return { access, appId, revision: accessRevision(access, appId) };
}
/** 宿主 Include 方言：保留 !!js 等自定义标签为字面量字符串 */
const PARSE_OPTIONS = {
    customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value) => value }],
};
/** 剖析错误：fail-closed 语义（调用方拒绝写入、保留原文件） */
class PatchFormatError extends Error {
}
/** 插件在 patch 文件中的条目 id */
const ENTRY_ID = 'bnnqqbot';
/** 乐观并发重试次数（外部进程在读写窗口内改动的兜底；同进程写者被同步执行天然串行） */
const WRITE_ATTEMPTS = 3;
/** Restrict stale temporary files before writing any profile credentials. */
function writePrivateFile(path, content) {
    const fd = openSync(path, 'w', 0o600);
    try {
        fchmodSync(fd, 0o600);
        writeFileSync(fd, content, 'utf8');
    }
    finally {
        closeSync(fd);
    }
}
/**
 * 对 cordis.patch.yml 做一次「读 → 原地编辑 → 原子写 → 验证」的事务。
 *
 * 同步执行（无 await）：JS 单线程保证读-改-写不会被同进程的其他写者
 * （宿主设置流程）交错；重试与读回校验兜底外部进程的并发改动。
 *
 * @param dir - profile 目录
 * @param edit - 编辑函数（必须可重入：乐观重试会在重新解析的文档上再次执行）
 * @param options.force - 无条件写回（解绑场景靠 mtime 触发宿主 HMR）
 * @param verify - 写入后读回校验：返回 false 则回滚
 * @param log - 日志
 */
function editProfilePatch(dir, edit, options, verify, log) {
    const patchPath = resolve(dir, 'cordis.patch.yml');
    mkdirSync(dir, { recursive: true });
    for (let attempt = 1;; attempt++) {
        // 1. 读取 + 解析（非法内容抛 PatchFormatError → fail-closed）
        const before = existsSync(patchPath) ? readFileSync(patchPath, 'utf8') : '';
        const doc = parseProfilePatch(before);
        const otherIdsBefore = collectEntryIds(doc);
        // 2. 原地编辑
        const changed = applyEdit(doc, edit);
        if (!changed && !options.force) {
            // 无变更 = 目标已是期望状态。文件可能本来就不存在（空 patch + 空提交），
            // 直接 chmod 会抛 ENOENT，把一次成功的 no-op 变成"保存失败"。
            try {
                if (existsSync(patchPath))
                    chmodSync(patchPath, 0o600);
            }
            catch (err) {
                // 权限位收不紧不构成失败（内容才是契约），留痕即可
                log.warn('cordis.patch.yml 权限收紧失败（内容未受影响）: ' + (err instanceof Error ? err.message : String(err)));
            }
            return true;
        }
        const next = doc.toString({ lineWidth: 0 });
        // 3. 乐观校验：解析期间文件被外部改动 → 重读重试
        const current = existsSync(patchPath) ? readFileSync(patchPath, 'utf8') : '';
        if (current !== before) {
            if (attempt < WRITE_ATTEMPTS)
                continue;
            log.warn('cordis.patch.yml 在写入窗口内被外部修改，放弃本次写入（原文件保留）');
            return false;
        }
        // 4. 原子写：同目录临时文件 + rename（同分区保证原子）
        const tmpPath = `${patchPath}.imqqbot.tmp`;
        try {
            writePrivateFile(tmpPath, next);
            renameSync(tmpPath, patchPath);
        }
        catch (err) {
            try {
                unlinkSync(tmpPath);
            }
            catch { /* 临时文件可能不存在 */ }
            throw err;
        }
        // 5. 读回验证：其他条目集合不变 + 本插件条目符合预期；失败回滚原内容
        try {
            const writtenDoc = parseProfilePatch(readFileSync(patchPath, 'utf8'));
            if (collectEntryIds(writtenDoc).join('\n') !== otherIdsBefore.join('\n')) {
                throw new Error('写入后其他条目集合发生变化');
            }
            if (!verify(findEntryConfig(writtenDoc))) {
                throw new Error('写入后 bnnqqbot 条目校验失败');
            }
        }
        catch (err) {
            log.warn(`写入验证失败，回滚 cordis.patch.yml: ${err instanceof Error ? err.message : String(err)}`);
            const rollback = `${patchPath}.imqqbot.rollback`;
            try {
                writePrivateFile(rollback, before);
                renameSync(rollback, patchPath);
            }
            catch (rollbackError) {
                try {
                    unlinkSync(rollback);
                }
                catch { /* 临时文件可能不存在 */ }
                throw rollbackError;
            }
            return false;
        }
        return true;
    }
}
/** 解析并校验顶层结构：空/仅注释 → 空列表文档；非数组 → fail-closed */
function parseProfilePatch(content) {
    const doc = parseDocument(content, PARSE_OPTIONS);
    if (doc.contents === null) {
        // 空/仅注释：等价空列表，允许安全重建
        return parseDocument('[]', PARSE_OPTIONS);
    }
    if (!isSeq(doc.contents)) {
        throw new PatchFormatError('顶层必须是 YAML 数组（条目 / patch 行列表）');
    }
    return doc;
}
/** 收集顶层行的标识（id 条目 / 非 id 行），用于写前后不变性校验；排除本插件条目（编辑对象） */
function collectEntryIds(doc) {
    const seq = doc.contents;
    if (!isSeq(seq))
        return [];
    const ids = [];
    for (const item of seq.items) {
        if (isMap(item)) {
            const idNode = item.get('id', true);
            if (isScalar(idNode)) {
                if (String(idNode.value) === ENTRY_ID)
                    continue;
                ids.push(`id:${String(idNode.value)}`);
                continue;
            }
        }
        ids.push(`row:${ids.length}`);
    }
    return ids;
}
/** 定位 bnnqqbot 条目的 config（不存在返回 undefined）；config 非映射/被锚点共享 → fail-closed */
function findEntryConfig(doc) {
    const seq = doc.contents;
    if (!isSeq(seq))
        return undefined;
    for (const item of seq.items) {
        if (!isMap(item))
            continue;
        const idNode = item.get('id', true);
        if (!isScalar(idNode) || String(idNode.value) !== ENTRY_ID)
            continue;
        const configNode = item.get('config', true);
        if (configNode === undefined)
            return undefined;
        if (!isMap(configNode)) {
            throw new PatchFormatError('bnnqqbot 条目的 config 不是映射');
        }
        if (configNode.anchor) {
            throw new PatchFormatError('bnnqqbot 的 config 被锚点共享（其他条目引用同一份），原地修改会影响引用方');
        }
        return configNode;
    }
    return undefined;
}
/** 执行编辑并检测文档变更；fail-closed 错误向上抛给调用方拒绝写入 */
function applyEdit(doc, edit) {
    const existing = findEntryConfig(doc);
    const config = existing ?? doc.createNode({});
    const attached = existing !== undefined;
    const appendEntry = () => {
        const seq = doc.contents;
        // 空文件重建的文档是流式 `[]`，追加时重置为块式输出（与手写 patch 形态一致）
        seq.flow = false;
        const entry = new YAMLMap();
        entry.set('id', ENTRY_ID);
        entry.set('config', config);
        seq.add(entry);
    };
    const before = doc.toString({ lineWidth: 0 });
    edit({ config, attached, appendEntry });
    return doc.toString({ lineWidth: 0 }) !== before;
}
/** 稳定 JSON（键排序）：YAML 往返后映射键序可能与对象字面量不同，不能直接比字符串 */
function stableJson(value) {
    if (value === null || typeof value !== 'object')
        return JSON.stringify(value) ?? 'undefined';
    if (Array.isArray(value))
        return '[' + value.map((item) => stableJson(item)).join(',') + ']';
    const keys = Object.keys(value).sort();
    return '{' + keys.map((key) => JSON.stringify(key) + ':' + stableJson(value[key])).join(',') + '}';
}
/** YAML 节点 → 纯 JSON 值；标量直接取值，集合走 toJSON */
function nodeValue(node) {
    if (node === undefined)
        return undefined;
    if (isScalar(node))
        return node.value;
    if (isMap(node) || isSeq(node)) {
        try {
            return node.toJSON();
        }
        catch {
            return undefined;
        }
    }
    return undefined;
}
/**
 * 写入后校验：提交的每个键在文件里确实等于提交值。
 *
 * 为什么必须有：原来的 verify 只判断 config !== undefined，
 * 等于「文件里有个条目就算成功」—— 写进去的值被转成字符串、
 * 或者键被静默丢弃时也会报成功，用户看到的是「保存成功但刷新变回原值」。
 *
 * @param config 读回的条目 config 节点
 * @param configPatch 本次提交的键值
 */
function verifyPatchedValues(config, configPatch) {
    if (config === undefined)
        return { ok: false, key: '(entry config missing)' };
    for (const [key, expected] of Object.entries(configPatch)) {
        if (key === 'appId' || key === 'appSecret')
            continue;
        const actual = nodeValue(config.get(key, true));
        if (stableJson(actual) !== stableJson(expected)) {
            return { ok: false, key };
        }
    }
    return { ok: true };
}
/** 写入字面量字符串（覆盖已有的 !!js 表达式等节点） */
function setPlainValue(config, key, value) {
    config.set(key, value);
}
/** 用扫码者 openid 覆盖 c2cAllow 并切到白名单模式（重绑即换人）；群配置不动 */
function overwriteC2cAllowlist(config, openid) {
    const access = config.get('access', true);
    if (!isMap(access)) {
        config.set('access', { c2cMode: 'allowlist', c2cAllow: [openid] });
        return;
    }
    const accessMap = access;
    accessMap.set('c2cMode', 'allowlist');
    accessMap.set('c2cAllow', [openid]);
}
/** 校验 c2cMode 为白名单且 c2cAllow 恰为 openid（读回验证用） */
function c2cAllowlistContains(config, openid) {
    const access = config.get('access', true);
    if (!isMap(access))
        return false;
    const accessMap = access;
    if (accessMap.get('c2cMode') !== 'allowlist')
        return false;
    const allow = accessMap.get('c2cAllow', true);
    if (!isSeq(allow))
        return false;
    const items = allow.items.filter((item) => isScalar(item));
    return items.length === 1 && String(items[0].value) === openid;
}
/**
 * 将凭据写入 dsh profile 的 cordis.patch.yml。
 *
 * 更新或追加 bnnqqbot 条目的 appId/appSecret，其余内容（其他插件条目、
 * insert 行、注释、锚点、`!!js` 表达式）原样保留。文件不存在时安全重建。
 */
export function persistCredentialsToProfile(credentials, profileDir, logger) {
    const log = logger ?? console;
    if (!profileDir) {
        // 开发模式：插件从源码加载、不在 node_modules 下，无法定位 profile 目录
        printEnvInstructions(credentials);
        return false;
    }
    try {
        const ok = editProfilePatch(profileDir, ({ config, attached, appendEntry }) => {
            setPlainValue(config, 'appId', credentials.appId);
            setPlainValue(config, 'appSecret', credentials.appSecret);
            if (credentials.userOpenid) {
                overwriteC2cAllowlist(config, credentials.userOpenid);
            }
            if (!attached)
                appendEntry();
            return true;
        }, {}, (config) => config !== undefined
            && config.get('appId') === credentials.appId
            && config.get('appSecret') === credentials.appSecret
            && (!credentials.userOpenid || c2cAllowlistContains(config, credentials.userOpenid)), log);
        if (ok) {
            log.info(`✔ 凭据已写入: ${resolve(profileDir, 'cordis.patch.yml')}`);
            if (credentials.userOpenid) {
                log.info(`  扫码用户已加入私聊白名单: ${credentials.userOpenid}`);
            }
            log.info(`  下次启动将自动使用保存的凭据`);
        }
        return ok;
    }
    catch (err) {
        if (err instanceof PatchFormatError) {
            log.warn(`拒绝写入 cordis.patch.yml: ${err.message}（原文件保留）`);
            return false;
        }
        log.warn(`写入配置失败: ${err instanceof Error ? err.message : String(err)}`);
        printYamlInstructions(credentials, resolve(profileDir, 'cordis.patch.yml'));
        return false;
    }
}
/**
 * 从 dsh profile 的 cordis.patch.yml 中移除已保存的凭据（解绑）。
 *
 * 保留 bnnqqbot 条目的其余 config（requireMention 等用户配置）与其他所有
 * 条目。条目或字段不存在时仍强制写回一次——宿主 HMR 靠文件 mtime 触发
 * 重载，不写则 bound fiber 永不卸载，解绑后状态会停留在 bound。
 */
export function removeCredentialsFromProfile(profileDir, logger) {
    const log = logger ?? console;
    if (!profileDir)
        return false;
    try {
        const ok = editProfilePatch(profileDir, ({ config }) => {
            if (config.has('appId'))
                config.delete('appId');
            if (config.has('appSecret'))
                config.delete('appSecret');
            return true;
        }, { force: true }, (config) => config === undefined
            || (config.get('appId') === undefined && config.get('appSecret') === undefined), log);
        if (ok) {
            log.info(`✔ 凭据已移除: ${resolve(profileDir, 'cordis.patch.yml')}`);
            log.info(`  插件将重新进入绑定流程`);
        }
        return ok;
    }
    catch (err) {
        if (err instanceof PatchFormatError) {
            log.warn(`拒绝写入 cordis.patch.yml: ${err.message}（原文件保留）`);
            return false;
        }
        log.warn(`移除凭据失败: ${err instanceof Error ? err.message : String(err)}`);
        return false;
    }
}
/**
 * 将配置更新合并进 dsh profile 的 cordis.patch.yml（bnnqqbot 条目）。
 *
 * 最小写入原则：只把「本次提交的顶层键」合并进条目 config——
 * 不固化 bundle patch 的默认值（保持其版本演进的覆盖能力），
 * 不触碰已保存的凭据字段（appId/appSecret 由绑定/更换/解绑流程管理）。
 * 嵌套对象（如 access）按顶层键整体替换，避免部分合并出混合态。
 * 写入触发 HMR 重载，新 fiber 以新配置启动。
 */
export function updateProfileConfig(configPatch, profileDir, logger, accessCondition) {
    const log = logger ?? console;
    // 防复发：profile 目录探测曾错误落在 node_modules 上，配置被写进依赖目录，
    // 而 DSH 只读 {profile}/cordis.patch.yml —— 表现为「保存成功但刷新变回原值」。
    if (profileDir && /[\\/]node_modules[\\/]?$/.test(String(profileDir))) {
        log.warn('profile 目录探测异常（落在 node_modules），已拒绝写入：' + profileDir);
        return false;
    }
    if (!profileDir) {
        log.warn('未定位到 profile 目录（源码直载或非常规安装），配置未保存');
        log.warn('请手动编辑对应 profile 的 cordis.patch.yml（bnnqqbot 条目的 config）后重启生效');
        return false;
    }
    try {
        const ok = editProfilePatch(profileDir, ({ config, attached, appendEntry }) => {
            if (accessCondition) {
                const appId = checkedAppId(config, accessCondition.appId);
                if (accessRevision(savedAccess(config, accessCondition.fallback), appId) !== accessCondition.revision) {
                    throw new AccessConfigConflict();
                }
            }
            for (const [key, value] of Object.entries(configPatch)) {
                if (key === 'appId' || key === 'appSecret')
                    continue;
                config.set(key, value);
            }
            if (!attached)
                appendEntry();
            return true;
        }, {}, (config) => {
            const verdict = verifyPatchedValues(config, configPatch);
            if (!verdict.ok) {
                log.warn(`写入后校验失败：字段 ${String(verdict.key)} 未按提交值落盘`);
                return false;
            }
            return true;
        }, log);
        if (ok) {
            log.info(`✔ 配置已保存: ${resolve(profileDir, 'cordis.patch.yml')}`);
            log.info(`  插件将自动重载`);
        }
        return ok;
    }
    catch (err) {
        if (err instanceof AccessConfigConflict)
            throw err;
        if (err instanceof PatchFormatError) {
            log.warn(`拒绝写入 cordis.patch.yml: ${err.message}（原文件保留）`);
            return false;
        }
        log.warn(`保存配置失败: ${err instanceof Error ? err.message : String(err)}`);
        return false;
    }
}
/** 开发模式引导：未定位到 profile 目录，引导用环境变量配置（console.log 确保可见） */
function printEnvInstructions(credentials) {
    console.log('未检测到 profile 目录（开发模式），请通过环境变量配置凭据:');
    if (process.platform === 'win32') {
        // Windows CMD 语法（PowerShell 请用 $env:QQBOT_APPID="xxx"）
        console.log(`  set QQBOT_APPID=${credentials.appId}`);
        console.log(`  set QQBOT_SECRET=${credentials.appSecret}`);
    }
    else {
        console.log(`  export QQBOT_APPID="${credentials.appId}"`);
        console.log(`  export QQBOT_SECRET="${credentials.appSecret}"`);
    }
}
/** 正式安装引导：自动写入失败，引导手动在 cordis.patch.yml 配置（console.log 确保可见） */
function printYamlInstructions(credentials, patchPath) {
    console.log('无法自动保存凭据，请手动打开以下文件添加配置:');
    console.log(`  ${patchPath}`);
    console.log('');
    console.log('  - id: bnnqqbot');
    console.log('    config:');
    console.log(`      appId: "${credentials.appId}"`);
    console.log(`      appSecret: "${credentials.appSecret}"`);
}
//# sourceMappingURL=persist.js.map