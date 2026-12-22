/** 平台适配层：契约 / 注册表 / 路由（首批 QQ 走现有 gateway，OneBot11/TG 后续接这里） */
export * from './contract.js';
export { negotiate } from './route.js';
export { createAdapterRegistry } from './registry.js';
