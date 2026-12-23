import { commandAccessError } from "../commands/auth.js";
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { statSync } from 'node:fs';
import { MemberStore } from "./member-store.js";
import { PairingService } from "./pairing-service.js";
import { openidTail, parseWhitelistEntries } from "../shared/pairing-protocol.js";
import { getProfileDir } from "../shared/index.js";
import { resolveBotRoot } from "../shared/utils.js";
import { PLUGIN_HOME } from "../shared/dirs.js";
import { updateProfileConfig, readProfileAccess, readProfileAccessSnapshot } from "../setup/persist.js";
import { normalizeOwnerPolicy, resolveOwnerIds, ownerSourceOf, OWNER_SOURCE_LABELS } from "../shared/owner-policy.js";
import { readRules } from "../rules/store.js";
/** 配对码随机源：均匀分布于 [0, 1)。配对码是白名单授权凭据，必须使用密码学随机数。 */
const secureRandom = () => randomBytes(4).readUInt32BE(0) / 2 ** 32;

/**
 * 访问控制缓存有效期（兜底）。
 *
 * 正常情况下靠 syncConfigAccess 主动失效；这个只是防极端情况读到脏数据的保险。
 */
const ACCESS_CACHE_MS = 30 * 1000;

/**
 * 指纹检查节流：currentAccess() 每条消息都会调，之前每次都 statSync 配置文件。
 * 现在 1.5 秒才 stat 一次；面板保存走 syncConfigAccess 立即失效，
 * 外部直接改 cordis.patch.yml 最多 1.5 秒被感知。
 */
const ACCESS_SIG_CHECK_MS = 1500;

/**
 * 配置文件指纹（mtime + size）。
 *
 * 访问控制中间件**每条消息都调** currentAccess()。之前每次都
 * readFileSync + 全量 YAML 解析（14KB，3.4–8.6ms），真机实测 8.4ms/条。
 * 用 stat 一次（约 0.1ms）拿指纹做缓存键，能省掉 99% 的开销。
 *
 * @param {string} dir 配置目录
 * @returns {string|null} 拿不到就返回 null（表示复用缓存）
 */
function accessFileSig(dir) {
    try {
        const st = statSync(join(dir, 'cordis.patch.yml'));
        return String(st.mtimeMs) + ':' + String(st.size);
    }
    catch {
        return null;
    }
}
export class AccountAccessService {
    config;
    logger;
    store;
    pairing;
    constructor(config, logger, deps = {}) {
        this.config = config;
        this.logger = logger;
        this.pairing = deps.pairing ?? new PairingService({
            stateFile: join(PLUGIN_HOME, `pairing-${createHash('sha256').update(config.appId).digest('hex')}.json`),
            random: deps.random ?? secureRandom,
            codeTtlMin: config.pairing?.codeTtlMin,
            maxPending: config.pairing?.maxPending,
        });
        this.store = deps.store ?? new MemberStore(PLUGIN_HOME, config.appId, () => config.access.c2cMode === 'allowlist' ? config.access.c2cAllow : []);
    }
    // ── 配对码认领（Web 生成码 / QQ 核销） ──────────────────────────────
    /** Web：为一种名单生成限时配对批次，替换时旧码失效。 */
    issuePairCode(purpose, previousCode) {
        return this.pairing.issue(purpose, previousCode);
    }
    endPairCode(code, purpose) { this.pairing.end(code, purpose); }
    /** 主人识别策略（配置 + 面板名单按 source 合并）。 */
    ownerPolicy() {
        return normalizeOwnerPolicy(this.config?.ownerPolicy);
    }
    /** 配置文件侧的主人名单。 */
    configOwnerIds() {
        return Array.isArray(this.config?.ownerIds) ? this.config.ownerIds.map(String).filter(Boolean) : [];
    }
    /** 面板名单侧的主人（members-<appId>.json）。 */
    memberOwnerIds() {
        return this.store.ownerIds();
    }
    /** 当前生效的主人名单（配置 + 面板名单按策略合并；唯一判定源）。 */
    resolvedOwnerIds() {
        return resolveOwnerIds({
            configOwners: this.configOwnerIds(),
            memberOwners: this.memberOwnerIds(),
            source: this.ownerPolicy().source,
        });
    }
    /** 读取已认领成员：主人=合并后的名单（带来源标记）；白名单来自 store 的 access。 */
    pairStatus() {
        const profiles = this.store.memberProfiles();
        const toMember = (openid, scene) => {
            const profile = profiles[openid];
            return {
                openid,
                nickname: profile?.nickname ?? '',
                scene: scene ?? profile?.scene ?? 'c2c',
                sceneName: profile?.sceneName ?? '',
                claimedAt: profile?.claimedAt ?? 0,
            };
        };
        const cfgOwners = this.configOwnerIds();
        const memOwners = this.memberOwnerIds();
        const policy = this.ownerPolicy();
        const owners = this.resolvedOwnerIds().map((openid) => ({
            ...toMember(openid),
            source: ownerSourceOf(openid, { configOwners: cfgOwners, memberOwners: memOwners }),
        }));
        const access = this.currentAccess();
        const allowC2c = [...access.c2cAllow].map((openid) => toMember(openid, 'c2c'));
        const allowGroup = [...access.groupAllow].map((openid) => toMember(openid, 'group'));
        const challenges = this.pairing.listChallenges().map(challenge => {
            const members = challenge.purpose === 'owner' ? owners : challenge.purpose === 'allow-group' ? allowGroup : allowC2c;
            return { ...challenge, claims: challenge.claims.map(claim => {
                    const member = members.find(member => member.openid === claim.openid);
                    return member ? { ...claim, ...member } : { ...claim, state: 'revoked' };
                }) };
        });
        return {
            challenges,
            owners,
            allowC2c,
            allowGroup,
            // 主人识别策略与两个来源的原始名单（面板展示/说明用）
            ownerPolicy: policy,
            ownerSourceLabel: OWNER_SOURCE_LABELS[policy.source] || policy.source,
            configOwnerIds: cfgOwners,
            memberOwnerIds: memOwners,
        };
    }
    /** 把（openid + 展示资料）写入指定名单（超管 / 私聊白名单 / 群白名单）。返回是否成功。 */
    applyMember(purpose, openid, nickname, scene, sceneName) {
        nickname = nickname.trim() || this.store.memberProfiles()[openid]?.nickname || '';
        const member = { openid, nickname, scene, sceneName, claimedAt: Date.now() };
        if (purpose === 'owner') {
            this.store.claimOwner(openid, { nickname, scene, sceneName, claimedAt: member.claimedAt });
            return { ok: true, message: `✅ 已把「${nickname || openidTail(openid)}」加入主人名单。`, member };
        }
        this.store.setMemberProfile(openid, { nickname, scene, sceneName, claimedAt: member.claimedAt });
        const persisted = this.updateMembership(purpose, list => [...new Set([...list, openid])]);
        const label = purpose === 'allow-group' ? `群「${nickname || '本群'}」` : nickname ? `「${nickname}」` : '你';
        if (!persisted)
            return { ok: false, message: `⚠️ 已匹配 ${label}，但写入 profile 失败（源码直载？）。请手动加入白名单。` };
        return { ok: true, message: `✅ 已将${label}加入${purpose === 'allow-group' ? '群' : '私聊'}白名单。`, member };
    }
    /** 该文本是否是一个进行中的配对码（供"裸 token"拦截判断，不核销）。 */
    isActivePairCode(text) { return this.pairing.hasActiveCode(text); }
    /** 由 QQ 侧发起认领（群里/私聊直接发送配对码）：在允许接入的场景认领。 */
    beginClaimFromMessage(scope, peerId, code, senderId, senderName) {
        const validation = this.pairing.validate(code);
        if (!validation.ok) {
            return { ok: false, message: validation.reason === 'expired' ? '❌ 配对码已过期，请在网页重新生成。' : '❌ 配对码无效或已结束，请在网页重新生成。' };
        }
        const { purpose } = validation;
        if ((purpose === 'allow-group' && scope !== 'group') || (purpose === 'allow-c2c' && scope !== 'c2c')) {
            return { ok: false, message: purpose === 'allow-group'
                    ? '请在目标群聊中 @机器人发送此配对码；配对码仍然有效。'
                    : '请在私聊中发送此配对码；配对码仍然有效。' };
        }
        const access = this.currentAccess();
        if ((scope === 'group' ? access.groupMode : access.c2cMode) === 'disabled') {
            return { ok: false, message: '此类 QQ 对话的接入已关闭，无法认领配对码。' };
        }
        const entry = this.store.peerName(scope, peerId);
        // 群白名单是对「群」加白：身份用群 openID（peerId），昵称用群名；其余用发送者 openID。
        const isGroupAllow = purpose === 'allow-group';
        const savedName = this.store.memberProfiles()[isGroupAllow ? peerId : senderId]?.nickname;
        return this.claimMember(code, purpose, {
            openid: isGroupAllow ? peerId : senderId,
            nickname: isGroupAllow
                ? (entry.alias || savedName || entry.name || '')
                : (senderName?.trim() || savedName || (scope === 'c2c' ? (entry.alias || entry.name) : '') || ''),
            scene: scope,
            sceneName: scope === 'group' ? (entry.name || entry.alias || '本群') : (entry.alias || entry.name || '私聊'),
        });
    }
    claimMember(code, purpose, actor) {
        if (this.pairing.isRevoked(code, actor.openid))
            return { ok: false, message: '该身份已被移出白名单，请使用新的配对码。' };
        const status = this.pairStatus();
        const members = purpose === 'owner' ? status.owners : purpose === 'allow-group' ? status.allowGroup : status.allowC2c;
        const existing = members.find(member => member.openid === actor.openid);
        if (this.pairing.claimResult(code, actor.openid) && !existing)
            return { ok: false, message: '该身份已被移出白名单，请使用新的配对码。' };
        if (existing) {
            this.pairing.recordResult(code, { ...existing, state: 'existing' });
            return { ok: true, message: `✅ ${existing.nickname || '该身份'}已在白名单中，无需重复添加。` };
        }
        const applied = this.applyMember(purpose, actor.openid, actor.nickname, actor.scene, actor.sceneName);
        if (applied.ok)
            this.pairing.recordResult(code, { ...applied.member, state: 'added' });
        return { ok: applied.ok, message: applied.message };
    }
    /**
     * Web：手动按 openID 直接添加成员（超管 / 白名单）。允许用户自行输入 openid。
     * 显示昵称留空，待日后其在 QQ 发言或认领时补全。
     */
    addManualMember(purpose, input) {
        const entries = parseWhitelistEntries(input);
        if (entries.length === 0)
            return { ok: false, message: '请填写 OpenID', added: 0, results: [], errors: [] };
        const scene = purpose === 'allow-group' ? 'group' : 'c2c';
        const results = [];
        const errors = [];
        const status = this.pairStatus();
        const members = purpose === 'owner' ? status.owners : purpose === 'allow-group' ? status.allowGroup : status.allowC2c;
        const existing = new Set(members.map(member => member.openid));
        const processed = new Set();
        for (const entry of entries) {
            if ('message' in entry) {
                errors.push(entry);
                continue;
            }
            const { input: part, openid, nickname } = entry;
            if (processed.has(openid))
                continue;
            try {
                const result = this.applyMember(purpose, openid, nickname, scene, '');
                if (result.ok) {
                    processed.add(openid);
                    results.push({ ...result.member, state: existing.has(openid) ? 'existing' : 'added' });
                }
                else
                    errors.push({ input: part, message: result.message });
            }
            catch (err) {
                this.logger.warn(`QQ 名单写入失败: ${err instanceof Error ? err.message : String(err)}`);
                errors.push({ input: part, message: '名单写入失败，请重试此项。' });
            }
        }
        const added = results.length;
        if (added === 0)
            return { ok: false, message: errors[0]?.message ?? '添加失败', added: 0, results, errors };
        return { ok: true, added, results, errors, message: `已处理 ${added} 项${errors.length ? `；${errors.length} 项失败` : ''}` };
    }
    /** Web：修改成员显示昵称（openid 身份不变）。 */
    renameMember(openid, nickname) {
        const id = openid.trim();
        if (!id)
            return { ok: false, message: 'openID 无效' };
        this.store.setMemberNickname(id, nickname.trim());
        return { ok: true, message: '昵称已更新' };
    }
    /** Web：撤销一个已认领身份（超管 / 白名单）。 */
    revokePair(openid, purpose) {
        // Persist the fence first: a failed fence must not report a successful removal.
        this.pairing.revokeIdentity(purpose, openid);
        if (purpose === 'owner') {
            this.store.revokeOwner(openid);
            const policy = this.ownerPolicy();
            const still = this.resolvedOwnerIds().includes(String(openid));
            if (still && policy.source !== 'members') {
                return { ok: true, message: '已从面板主人名单移除；但配置文件 ownerIds 里仍有该主人（当前策略会继续生效，需改配置文件）' };
            }
            return { ok: true, message: '已从主人名单移除' };
        }
        const persisted = this.updateMembership(purpose, list => list.filter(id => id !== openid));
        return { ok: persisted, message: persisted ? '已从白名单移除' : '写入失败，请手动移除' };
    }
    updateMembership(purpose, change) {
        const profileDir = getProfileDir() ?? undefined;
        const { appId, access: fallback } = this.config;
        const { access, revision } = readProfileAccessSnapshot(fallback, profileDir, appId);
        const field = purpose === 'allow-group' ? 'groupAllow' : 'c2cAllow';
        const next = { ...access, [field]: change(access[field]) };
        const persisted = updateProfileConfig({ access: next }, profileDir, this.logger, { appId, fallback, revision });
        if (persisted)
            this.syncConfigAccess(next);
        return persisted;
    }
    /**
     * 把最新 access 写回宿主持有的 config 对象。这是刻意的 HMR 窗口同步：
     * updateProfileConfig 触发宿主重载之前，旧 fiber 仍在服务 QQ 请求，
     * 必须立即看到新名单，否则会按旧名单放行/拒绝。
     */
    syncConfigAccess(access) {
        this.config.access = access;
        // 配置刚变过，缓存必须作废（否则会按旧名单放行/拒绝）
        this._accessCache = null;
    }

    /**
     * 当前访问控制。
     *
     * ⚠ 性能：这里是**每条消息**都会走的中间件（访问控制层）。
     * 之前每次都 `readFileSync(cordis.patch.yml)` + 全量 YAML 解析
     * （14KB，解析 3.4–8.6ms），真机实测 8.4ms/条，直接钉住事件循环。
     *
     * 现在缓存结果：
     *   · 有 `syncConfigAccess` 主动失效（配置保存时调用）
     *   · 再加 mtime+size 兜底（外部改了文件也能感知）
     *   · 最后 30 秒硬过期，防止极端情况下读到脏数据
     *
     * @returns {{c2cMode:string, c2cAllow:string[], groupMode:string, groupAllow:string[], commandMode:string}}
     */
    currentAccess() {
        const cfg = this.config.access;
        const dir = getProfileDir() ?? undefined;
        if (!dir) return readProfileAccess(cfg, undefined, this.config.appId);

        const now = Date.now();
        const cache = this._accessCache;
        if (cache && now - cache.at < ACCESS_CACHE_MS) {
            if (now - cache.sigAt < ACCESS_SIG_CHECK_MS) return cache.value;
            const sig = accessFileSig(dir);
            // sig 为 null 表示 stat 失败（文件不存在等），直接复用缓存
            if (sig === null || sig === cache.sig) {
                cache.sigAt = now;
                return cache.value;
            }
        }

        const sigNow = accessFileSig(dir);
        const value = readProfileAccess(cfg, dir, this.config.appId);
        this._accessCache = { sig: sigNow, at: now, sigAt: now, value };
        return value;
    }
    commandAccessError(actor) {
        const mode = this.currentAccess().commandMode;
        // 规则门禁 gates.command（面板「规则」Tab 可调）：
        //   · config（默认）= 跟随 access.commandMode
        //   · owner        = 仅主人可用（不看 access 模式）
        //   · anyone       = 所有人可用（不看 access 模式）
        const gate = (() => { try { return readRules(this.dataRoot())['gates.command']; } catch { return 'config'; } })();
        if (gate === 'owner') {
            if (!actor) return '无法确认发送者身份，不能执行斜杠命令。';
            return this.isOwner(actor) ? undefined : '斜杠命令仅主人可用。';
        }
        if (gate === 'anyone') return undefined;
        return commandAccessError(mode, actor, mode === 'allowlist' && this.isOwner(actor));
    }
    /** 当前斜杠命令门禁（规则 gates.command：config/owner/anyone）。 */
    commandGate() {
        try { return readRules(this.dataRoot())['gates.command'] || 'config'; } catch { return 'config'; }
    }
    /** 数据根（规则文件在 {dataRoot}/config/rules.json；由构造参数或配置推导）。 */
    dataRoot() {
        if (this._dataRoot !== undefined) return this._dataRoot;
        try {
            const botRoot = resolveBotRoot(this.config?.cwd || process.cwd());
            this._dataRoot = this.config?.dataRoot ? String(this.config.dataRoot) : join(botRoot, '用户数据');
        } catch { this._dataRoot = ''; }
        return this._dataRoot;
    }
    /** 唯一主人判定：配置 + 面板名单按 ownerPolicy.source 合并。 */
    isOwner(actor) { return !!actor && this.resolvedOwnerIds().includes(String(actor)); }
}
//# sourceMappingURL=account-service.js.map