/**
 * data/kinds — 各类数据读写的统一出口
 *
 * 数据层按「域」分立，每个域一个文件，这里汇总导出，
 * 调用方只 import 本文件，不直接摸 base/kinds/*。
 *
 * @module dsh-bnnqqbot/data/kinds
 */
export * from '../base/kinds/birthday.js';
export * from '../base/kinds/chronicle.js';
export * from '../base/kinds/diary.js';
export * from '../base/kinds/history.js';
export * from '../base/kinds/life.js';
export * from '../base/kinds/members.js';
export * from '../base/kinds/memory.js';
export * from '../base/kinds/mood.js';
export * from '../base/kinds/people.js';
export * from '../base/kinds/points.js';
export * from '../base/kinds/relations.js';
export * from '../base/kinds/slang.js';
export * from '../base/kinds/taste.js';
