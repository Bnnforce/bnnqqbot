/**
 * tools/index.js — 基础工具清单（唯一注册入口）
 *
 * 阶段 5 之后：插件只保留「框架级」工具（数据浏览/主人运维/官方群管理）。
 * 特色能力工具（记忆、生日、关系、叙事、玩法、漫游等）由对应模块在
 * `modules/<id>/index.mjs` 里用 `ctx.tool(...)` 注册；工具名保持不变。
 *
 * 加一个基础工具 = 加一行 + 在名字表里加一个名字。
 * 两个清单必须等长（有测试守着），防止「写了工具忘了注册」。
 *
 * @module dsh-bnnbot/tools
 */

import { makeListDataTool } from './list-data.js';
import { makeReadPointsTool } from './read-points.js';
import { makeReadHistoryTool } from './read-history.js';
import { makeReadLeaderboardTool } from './read-leaderboard.js';
import { makeReadMembersTool } from './read-members.js';
import { makeReadTasteTool } from './read-taste.js';
import { makeReadStatusTool } from './read-status.js';
import { makeDataSelfCheckTool } from './data-self-check.js';
import { makeDataMaintenanceTool } from './data-maintenance.js';
import { makeManageTasksTool } from './manage-tasks.js';
import { makeGroupInfoTool, makeRecallTool, makeMuteTool } from './official-api.js';
import { makeQqBotStateTool } from './qqbot-bot-state.js';
import { makeQqUserInfoTool } from './qqbot-user-info.js';
import { makeQqMenuTool } from './qqbot-menu.js';
import { makeQqJoinTool } from './qqbot-join.js';

/** 只读工具（模型可调，不写盘）。 */
export const READ_TOOL_NAMES = Object.freeze([
  'list_data',
  'read_points',
  'read_history',
  'read_leaderboard',
  'read_members',
  'read_taste',
  'read_status',
  'read_self_check',
  'qqbot_bot_state',
  'qqbot_user_info',
  'qqbot_group_info',
]);

/** 写工具（会改磁盘）。 */
export const WRITE_TOOL_NAMES = Object.freeze([
  'data_maintenance',
  'data_tasks',
  'qqbot_recall',
  'qqbot_mute',
  // 既有查询也有写入动作的工具：整体归 write（只读开关关掉后它们不注册，
  // 避免"只读模式"里还能改菜单/审批踢人）
  'qqbot_menu',
  'qqbot_join',
]);

/** 全部工具名。 */
export const ALL_TOOL_NAMES = Object.freeze([...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES]);

/**
 * 全部基础工具工厂。注册时逐个调用并交给 ctx.tools.register。
 *
 * @type {ReadonlyArray<{make:(deps:object)=>object, write:boolean}>}
 */
export const TOOL_MAKERS = Object.freeze([
  { make: makeListDataTool, write: false },
  // 通用数据读取（数据层 kinds 的直接查询；与具体玩法/叙事无关）
  { make: makeReadPointsTool, write: false },
  { make: makeReadHistoryTool, write: false },
  { make: makeReadLeaderboardTool, write: false },
  { make: makeReadMembersTool, write: false },
  { make: makeReadTasteTool, write: false },
  { make: makeReadStatusTool, write: false },
  { make: makeDataSelfCheckTool, write: false },
  { make: makeDataMaintenanceTool, write: true },
  { make: makeManageTasksTool, write: true },
  // 官方 OpenAPI 能力（群信息 / 撤回 / 禁言）——协议在 base/qq-api.js
  { make: makeGroupInfoTool, write: false },
  { make: makeRecallTool, write: true },
  { make: makeMuteTool, write: true },
  { make: makeQqBotStateTool, write: false },
  { make: makeQqUserInfoTool, write: false },
  { make: makeQqMenuTool, write: true },
  { make: makeQqJoinTool, write: true },
]);
