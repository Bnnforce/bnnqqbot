# Hello 模块（示例）

用来验证模块系统：安装 → 挂载 → 命令可用 → 卸载 → 移除。

## 打包

```bash
cd examples/hello-mod && zip -qr ../../dist/hello-mod.zip .
```

## 装了之后

| 资源 | 内容 |
|---|---|
| 命令 | `/你好` `/hello` `/时间` `/now` |
| 工具 | `hello_mod_ping` |
| 任务 | `hello-mod-heartbeat`（每小时） |
| 提示词 | `hello-mod:hint` |

## 这个模块演示了什么

- `module.prop` 七项校验都能过
- `ctx.command` / `ctx.tool` / `ctx.task` / `ctx.prompt` 四类注册
- `ctx.data` 模块隔离数据（`state.json` 记心跳次数）
- 卸载后命令和工具立即消失
