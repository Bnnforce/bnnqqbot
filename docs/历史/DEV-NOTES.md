# 开发备忘

## 打包约定（2026-12-13 起）

**主人指示：以后先不用打包，等稳定了之后再打包。**

所以 `node scripts/pack.mjs` 暂时不跑。
开发/验证循环只做：

```bash
node scripts/dev-sync.mjs   # 同步到安装目录（含 Bot/modules）
node scripts/check.mjs      # 70 项自检
```

需要发版时再跑 pack。
