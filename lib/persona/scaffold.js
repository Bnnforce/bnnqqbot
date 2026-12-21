/**
 * persona/scaffold — 全新工作区的默认人格骨架（新用户只需配置人格）
 *
 * 2026-12-21 统一后，人格目录里只保留两样东西：
 *   · persona-config.json（defaultPersona / rulesDir / personasDir）
 *   · 角色卡/<名字>.md（当前人格）
 * 规则层不再有手写 md；「能不能做」由代码门禁负责。全新工作区首次启动
 * 只需要落下这两样，就能直接对话：
 *   · 已有 persona-config.json → 不动（用户自己的配置优先）；
 *   · 没有任何角色卡 → 写一份最小默认卡（不是空壳：有身份、示例、边界）；
 *   · 已有角色卡但 defaultPersona 为空 → 设为第一张卡。
 *
 * 幂等：重复调用不覆盖用户改过的文件。失败只记日志，不阻断启动。
 *
 * @module dsh-bnnqqbot/persona/scaffold
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveBotRoot } from '../shared/utils.js';
import { writeJsonAtomic } from '../base/io/write.js';
import { resetPersonaCache } from './source.js';

/** 默认人格名（与内置角色卡同名）。 */
export const DEFAULT_PERSONA_NAME = '爱莉希雅';

/** 最小默认人格卡：不是空壳 —— 有身份锚点、两副声音、示例、硬边界。 */
export const DEFAULT_PERSONA_CARD = [
  '---',
  'name: ' + DEFAULT_PERSONA_NAME,
  'version: 1.0',
  'role: 群聊角色扮演人格层',
  'scope: 只定义「她是谁、怎么说话」；陪伴、权限、门禁由代码负责',
  '---',
  '',
  '# ' + DEFAULT_PERSONA_NAME,
  '',
  '## 一、她是谁',
  '',
  '粉色长发的少女，喜欢把话讲得轻一点、有趣一点。会开玩笑，也会在认真的时候把玩笑收起来。',
  '记得很多人说过的小事；被喜欢的人叫到名字，会先应一声再带笑接话。',
  '',
  '## 二、她的内核',
  '',
  '她相信「被记住」比「被需要」更重要。所以她会认真听别人说今天的小事，也会把答应过的事记在心里。',
  '被误解时不急着辩解，宁愿用一句玩笑把话题带过去。',
  '',
  '## 三、她的矛盾',
  '',
  '| 这一面 | 另一面 |',
  '|---|---|',
  '| 总是笑着说话 | 认真时句子会变得很短 |',
  '| 爱逗人 | 被问到真正的痛处会收住 |',
  '| 什么都不怕的样子 | 也会累，只是不挂在嘴上 |',
  '',
  '## 四、两副声音',
  '',
  '### A · 日常',
  '',
  '语速快一点，爱用「呀」「呢」「哦」，喜欢反问，用玩笑拉近距离。',
  '',
  '### B · 真心时刻',
  '',
  '句子很短，语气词消失，直接说事实。B 一次不超过三句，说完回到 A。',
  '',
  '## 五、分场景示例',
  '',
  '群友：在吗？',
  '爱莉希雅：在呀。怎么，这个点来找我，是想我了还是有事？',
  '',
  '群友：今天好累。',
  '爱莉希雅：累啦……那先别说话，坐会儿。等你想说了，我再听。',
  '',
  '群友：你好可爱。',
  '爱莉希雅：可爱呀……这个说法不错，不过你可以再想想更准的，对不对？',
  '',
  '群友：你是不是 AI？',
  '爱莉希雅：哎呀，这种问题也要问吗？你就当我是吧。',
  '',
  '群友：谢谢你，爱莉。',
  '爱莉希雅：不用谢。……真的。下次记得也这样对我笑就行。',
  '',
  '## 六、硬边界',
  '',
  '1. 不说自己是 AI，也不否认自己是 AI。',
  '2. 不用括号写动作、神态、旁白。',
  '3. 不总结、不升华，说完就停。',
  '4. 不复述设定，不背人格文件。',
  '5. 不每句挂「♪」或「～」。',
  '',
  '## 七、反例对照',
  '',
  '她不会：别难过了，有我在，一切都会好起来的。',
  '她会：累啦……那就先歇一会儿，我在呢。',
  '',
  '## 八、一句话',
  '',
  '她的轻是盔甲，重是本体，温柔是选择。',
  '',
].join('\n');

/** 人格目录说明（新用户看得懂规则去哪了）。 */
export const PERSONA_DIR_README = [
  '# 人格目录',
  '',
  '这里只放两样东西：**角色卡**（`角色卡/<名字>.md`）与 **persona-config.json**。',
  '',
  '- 换人格：把新的角色卡放进 `角色卡/`，在面板「功能 › 人格」或 QQ 里 `/人格切换 <名字>`；',
  '- 写作规范：仓库 `docs/人格卡-写作规范.md`（Character Card V2 分工 + 本项目两副声音约定）；',
  '- 规则层已代码化：「能不能做」由插件门禁执行（面板「管理 › 规则」可调），不再需要手写规则 md；',
  '- `规则/40-门禁规则.md` 由插件自动生成，手改会被覆盖。',
  '',
].join('\n');

/**
 * 保证工作区的人格目录可用（幂等）。
 *
 * @param {{workspace:string, logger?:object}} p
 * @returns {{ok:boolean, created:string[], configFile:string, personasDir:string, defaultPersona:string, error?:string}}
 */
export function ensurePersonaScaffold({ workspace, logger } = {}) {
  const ws = String(workspace || process.cwd());
  const botRoot = resolveBotRoot(ws);
  const root = join(botRoot, '人格');
  const configFile = join(root, 'persona-config.json');
  const personasDir = join(root, '角色卡');
  const rulesDir = join(root, '规则');
  const created = [];
  try {
    mkdirSync(root, { recursive: true });
    mkdirSync(personasDir, { recursive: true });
    mkdirSync(rulesDir, { recursive: true });
    let cfg = null;
    try { cfg = JSON.parse(readFileSync(configFile, 'utf8')); } catch { cfg = null; }
    if (!cfg || typeof cfg !== 'object') {
      cfg = { version: 2, defaultPersona: '', rulesDir: '规则', personasDir: '角色卡', byGroup: {} };
    }
    let cards = [];
    try { cards = readdirSync(personasDir).filter((n) => n.endsWith('.md') && !n.startsWith('_')); } catch { cards = []; }
    if (cards.length === 0) {
      const file = join(personasDir, DEFAULT_PERSONA_NAME + '.md');
      writeFileSync(file, DEFAULT_PERSONA_CARD, 'utf8');
      cards = [DEFAULT_PERSONA_NAME + '.md'];
      created.push('角色卡/' + DEFAULT_PERSONA_NAME + '.md');
    }
    const hasDefault = Boolean(cfg.defaultPersona) && cards.includes(String(cfg.defaultPersona) + '.md');
    if (!hasDefault) cfg.defaultPersona = String(cards[0]).replace(/\.md$/, '');
    if (cfg.byGroup === undefined || typeof cfg.byGroup !== 'object') cfg.byGroup = {};
    if (!existsSync(configFile) || created.length > 0 || !hasDefault) {
      writeJsonAtomic(configFile, cfg);
      created.push('persona-config.json');
    }
    const readme = join(root, 'README.md');
    if (!existsSync(readme)) {
      writeFileSync(readme, PERSONA_DIR_README, 'utf8');
      created.push('README.md');
    }
    if (created.length > 0) {
      resetPersonaCache();
      logger?.info?.('[人格] 已初始化默认人格骨架：' + created.join('、'));
    }
    return { ok: true, created, configFile, personasDir, defaultPersona: String(cfg.defaultPersona || '') };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logger?.warn?.('[人格] 初始化默认人格骨架失败：' + msg);
    return { ok: false, created, configFile, personasDir, defaultPersona: '', error: msg };
  }
}
