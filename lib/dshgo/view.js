/**
 * dsh-Go 原生面板视图（纯函数，可单测）
 *
 * 协议：dsh-Go native-plugins-views v1（docs/design/native-plugins-views.md）。
 * 只使用确认存在的组件：stack / row / metric / text / options。
 * 属性严格按协议书写；所有值都是字符串，避免 App 解析差异。
 *
 * @param {{modules:number, commands:number, tools:number, tasks:number}} stats
 * @returns {object} 视图 JSON
 */
export function buildStatusView(stats = {}) {
    const num = (v) => String(Number.isFinite(Number(v)) ? Number(v) : 0);
    return {
        type: 'stack',
        title: 'BnnBot 状态',
        children: [
            {
                type: 'row',
                children: [
                    { type: 'metric', label: '模块', value: { $: 'data.modules' } },
                    { type: 'metric', label: '命令', value: { $: 'data.commands' } },
                    { type: 'metric', label: '工具', value: { $: 'data.tools' } },
                    { type: 'metric', label: '任务', value: { $: 'data.tasks' } },
                ],
            },
            {
                type: 'text',
                text: '完整配置、日志与数据管理在设置 › BnnBot（网页版面板）。这里可直接运行常用命令。',
            },
            {
                type: 'options',
                id: 'quick',
                options: [
                    { label: '查看全部指令', value: 'help' },
                    { label: '运行自检', value: 'selfcheck' },
                ],
            },
            {
                type: 'options',
                id: 'play',
                options: [
                    { label: '签到', value: 'checkin' },
                    { label: '抽签', value: 'fortune' },
                ],
            },
        ],
    };
}

/**
 * 面板数据（bridge data(scope, emit) 每次推**完整**对象）。
 *
 * @param {{modules:number, commands:number, tools:number, tasks:number, version?:string}} stats
 * @returns {object}
 */
export function buildStatusData(stats = {}) {
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    return {
        modules: num(stats.modules),
        commands: num(stats.commands),
        tools: num(stats.tools),
        tasks: num(stats.tasks),
        version: String(stats.version || ''),
    };
}

/**
 * 状态条数据（dsh-go ctx.dshGo.strip 的 emit 载荷）。
 * text ≤ 24 字（协议上限），tone 只给语义色。
 *
 * @param {{modules?:number, version?:string}} stats
 * @returns {{text:string, icon:string, tone:string}}
 */
export function buildStripData(stats = {}) {
    const modules = Number.isFinite(Number(stats.modules)) ? Number(stats.modules) : 0;
    const text = 'BnnBot · ' + modules + ' 模块';
    return { text: text.length > 24 ? text.slice(0, 24) : text, icon: 'bot', tone: 'info' };
}

export default { buildStatusView, buildStatusData, buildStripData };
