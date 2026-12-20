# 发布操作手册

> 这份文档是给**发布者**看的。代码侧已全部就绪，剩下的是需要账号授权的动作。

## 发布前检查（已全部通过）

```bash
node scripts/check.mjs     # 60 项，必须全过
node scripts/pack.mjs      # 生成 tgz
npm pack --dry-run         # 验证 npm 包结构
```

当前状态：

| 项 | 值 |
|---|---|
| 包名 | `dsh-bnnqqbot`（npm 上 404，可用） |
| 版本 | 1.1.5 |
| 许可证 | MIT（保留上游 Tencent 版权 + 二改声明） |
| 包大小 | 682 KB（444 文件） |
| 依赖 | `@tencent-connect/qqbot-nodejs`、`@tencent-connect/qqbot-connector`、`js-yaml`、`yaml`、`qrcode` |

## 一、发布到 GitHub

```bash
cd <仓库目录>

# 1. 关联远端（仓库需先在 GitHub 上创建）
git remote add origin https://github.com/Bnnforce/bnnqqbot.git

# 2. 推上去
git push -u origin main
```

**注意**：当前分支可能是 `master`（取决于 git 版本），确认一下：

```bash
git branch --show-current
# 如果是 master 而远端是 main：
git branch -M main
```

### 不该推的东西（已在 .gitignore 里）

- `node_modules/`（210 MB）
- `dist/`（打包产物）
- `docs/wiki-live/`（从官网抓的 423 篇文档，可重新生成）
- `archive/`

## 二、发布到 npm

```bash
cd <仓库目录>

# 1. 登录（会打开浏览器或要求在终端输入 token）
npm login

# 2. 确认身份
npm whoami

# 3. 发布
npm publish --access public
```

**prepublishOnly** 会自动跑 `check` + `version:check` —— 检测不过发不出去。

### 如果 npm 上已有同名包

```bash
npm view dsh-bnnqqbot   # 看是不是自己的
```

如果被占，改 `package.json` 的 `name` 后重新发布。

## 三、发布后验证

```bash
# 1. 确认包在 npm 上
npm view dsh-bnnqqbot version

# 2. 在干净目录试装
cd /tmp && mkdir try && cd try
npm init -y
npm i dsh-bnnqqbot@1.1.5
ls node_modules/dsh-bnnqqbot/lib/index.js

# 3. 装到 DSH
dsh plugin --profile web add dsh-bnnqqbot
```

## 四、打 tag（推荐）

```bash
git tag -a v1.1.5 -m "bnnqqbot 1.1.5"
git push origin v1.1.5
```

## 五、发布前最后确认清单

- [ ] `node scripts/check.mjs` 60 项全过
- [ ] `npm pack --dry-run` 包内容正确（无 scripts/docs/archive/.map）
- [ ] 真机验证过按钮点击 / 记忆面板 / `/来张图`
- [ ] `git status` 干净（没有未提交的改动）
- [ ] CHANGELOG 顶部有本次版本条目
- [ ] 没有把 `appSecret` 之类提交上去（`secrets` 检测守着）

## 六、如果发布后发现问题

```bash
# 修完
npm version patch          # 1.1.5 → 1.1.6
node scripts/check.mjs
git commit -am "修 xxx"
npm publish
```

**npm 不允许覆盖已发布的版本**，只能发新版。

## 撤销发布（24 小时内）

```bash
npm unpublish dsh-bnnqqbot@1.1.5
```

超过 24 小时要看 npm 政策。

---

## 为什么这些我没做

需要账号授权的动作我不能替你做：

- `git push` 需要 GitHub 凭据
- `npm publish` 需要 npm 账号

代码侧（检测、打包、文档、许可证、贡献指南）全部就绪。
