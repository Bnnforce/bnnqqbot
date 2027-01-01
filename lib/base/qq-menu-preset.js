/**
 * base/qq-menu-preset — QQ 官方全局自定义菜单的推荐 10 项（单聊生效）
 *
 * QQ 官方 PUT /v2/menu 最多 10 项、每项 name 最多 10 个字符（一个汉字算 2 个）。
 * 这里按「日常最常用 → 玩法 → 账户」排好 10 个高频指令，一键写入即可用；
 * 菜单项 type=send_message，点击后把命令文本发给机器人（等价于用户输入 /签到）。
 *
 * 面板「连接 › QQ 官方 › 配置」与工具 qqbot_menu 共用同一份清单。
 *
 * @module dsh-bnnqqbot/base/qq-menu-preset
 */

/** 推荐 10 项（顺序即菜单顺序；name ≤ 5 个汉字） */
export const QQ_MENU_PRESET = [
  { name: '玩法', cmd: '/玩法', desc: '一张卡片列出所有玩法' },
  { name: '签到', cmd: '/签到', desc: '每日领积分' },
  { name: '抽签', cmd: '/抽签', desc: '每日一签' },
  { name: '猜拳', cmd: '/猜拳', desc: '石头剪刀布' },
  { name: '掷骰', cmd: '/掷骰', desc: '掷骰子' },
  { name: '抽卡', cmd: '/抽卡', desc: '积分抽卡' },
  { name: '宝箱', cmd: '/宝箱', desc: '每日宝箱' },
  { name: '红包', cmd: '/红包', desc: '发/抢红包' },
  { name: '积分', cmd: '/积分', desc: '查看余额' },
  { name: '排行榜', cmd: '/排行榜', desc: '本群积分排行' },
];

/** 转成 QQ 官方菜单项（send_message 类型） */
export function qqMenuPresetItems() {
  return QQ_MENU_PRESET.map((x) => ({ type: 'send_message', name: x.name, sendMessage: x.cmd }));
}

export default { QQ_MENU_PRESET, qqMenuPresetItems };
