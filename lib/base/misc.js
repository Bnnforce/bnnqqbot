/**
 * domain/misc — 小能力（状态总览 / 自检）
 *
 * 都是只读聚合，数据全走 data 层。
 *
 * @module dsh-bnnbot/domain/misc
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { listPeople } from './kinds/people.js';
import { readMoodAxes } from './kinds/mood.js';
import { listBirthdays } from './kinds/birthday.js';
import { listKnownGroups } from './kinds/members.js';
import { listPointAccounts } from './kinds/points.js';
import { dayKeyOf } from './persona.js';

/**
 * 状态总览。
 *
 * @param {{paths:object, registry:object, config?:object}} deps
 * @returns {object}
 */
export function statusOf(deps) {
  const groups = listKnownGroups(deps);
  const accounts = (() => { try { return listPointAccounts(deps) || []; } catch { return []; } })();
  const people = (() => { try { return listPeople(deps) || []; } catch { return []; } })();
  const mood = (() => { try { return readMoodAxes(deps); } catch { return { found: false }; } })();
  let birthdayEntries = 0;
  try {
    for (const gid of groups) birthdayEntries += (listBirthdays(deps, gid) || []).length;
  } catch { /* 忽略 */ }
  return {
    groups: groups.length,
    accounts: accounts.length,
    people: people.length,
    birthdayEntries,
    mood: mood.found ? { samples: mood.samples, axes: mood.axes } : null,
    dataRoot: deps.paths.userData,
  };
}

/**
 * 自检：注册表 vs 磁盘。
 *
 * @param {{paths:object, registry:object}} deps
 * @returns {{ok:boolean, entries:number, present:number, missing:Array<object>}}
 */
export function selfCheck(deps) {
  const sections = ['kinds', 'configs', 'states', 'logs', 'caches'];
  const reg = deps.registry || {};
  const missing = [];
  let entries = 0;
  let present = 0;
  for (const section of sections) {
    for (const [id, e] of Object.entries(reg[section] || {})) {
      entries += 1;
      const p = e && typeof e.path === 'string' ? e.path : '';
      if (!p) { missing.push({ section, id, path: '(path 缺失)' }); continue; }
      const abs = join(deps.paths.userData, p);
      if (existsSync(abs)) present += 1;
      else missing.push({ section, id, path: p });
    }
  }
  return { ok: missing.length === 0, entries, present, missing };
}
