# GJ 运营工具台

把四个独立工具整合到同一个页面，统一为奶白色基调的界面风格。

| # | 工具 | 文件 | 原始来源 |
|---|------|------|----------|
| 01 | DSG 公告（维护 / 活动） | `tools/dsg-announcement.html` | DSG_announcement（dsg-announcement.gaunjie-dsg.workers.dev） |
| 02 | 账号格式转换 | `tools/account.html` | dsg-ssp_account |
| 03 | SSP 公告生成 | `tools/ssp-announcement.html` | SSP_announcement |
| 04 | 单一玩家排查 SOP | `tools/troubleshoot.html` | SSP_Troubleshoot |
| 05 | SS 游戏列表 | `tools/ss-games.html` | SS遊戲列表_20261118.xlsx |
| 06 | 注单核算 | `tools/bet-check.html` | — |
| 07 | 站点密码库（需登录） | `tools/vault.html` + `worker/` | site-vault |

## 使用

部署在 Cloudflare Workers（见下方「部署」）。其他工具是纯静态页面，不需要登录；只有 07 站点密码库需要登录。

- 顶部导航切换工具，网址会带 `#dsg` `#account` `#ssp` `#sop` `#games`，可以直接分享到指定工具
- `Alt + 1~7` 快速切换
- 切换工具时已填写的内容会保留（每个工具第一次打开时才载入）
- 右上角「新分页打开」可单独打开当前工具
- 每个 `tools/*.html` 也可以独立打开使用

## 结构

```
index.html               外壳：导航 + GMT+8 时钟 + 工具区
tools/                   四个工具（逻辑与原版一致，只换了样式）
assets/vault/            站点密码库前端（app.js / vault.css）
worker/                  站点密码库 API（Cloudflare Worker + D1）
wrangler.jsonc           Worker 设定（静态资源 + /api/* + D1 + 每日清理）
.assetsignore            不对外公开的文件（worker、设定档、node_modules…）
assets/theme.css         共用设计变量（颜色、字体、圆角）
assets/tailwind.css      编译好的 Tailwind（SSP 公告、排查 SOP 使用）
assets/vendor/xlsx...    SheetJS，本地化，不再依赖 CDN
tailwind.config.js       配色重映射：slate→石墨灰、indigo/blue→信号橙…
```

## 修改样式后重新编译

只有改到 `tools/ssp-announcement.html`、`tools/troubleshoot.html` 里的 Tailwind class 时才需要：

```bash
npm install
npm run build:css
```

## 更新 SS 游戏列表

游戏数据在 `assets/data/ss-games.js`，原始 Excel 在 `assets/data/`。
收到新版 Excel 时，替换这两个文件即可（可以请 Claude 代为转换）。

## 新增工具

1. 把页面放进 `tools/`，`<head>` 加上 `<link rel="stylesheet" href="../assets/theme.css">`
2. 在 `index.html` 的 `TOOLS` 数组加一行

## 站点密码库：批量导入

管理员到「D 批量导入」，选平台、贴上资料，预览没问题后按「导入」。支持格式：

- 两行一笔：`登录账号 站点名称`，下一行是密码（例如 EVO 的 `545001 dsgstable`）
- 一行一笔：`站点名称 密码` 或 `登录账号 站点名称 密码`

- 表格（从 Excel 复制，或用 `|` 分隔）：`账号 | 站点 | 密码 | 网址 | 备注`；第一行放标题（站点/环境、账号、密码、网址、备注）时顺序不限，储存格内换行的备注会保留

站点名称可以用中文（例如「测试站」「正式站」）。站点有个别账号时，平台网址格式里的 `{account}` 会用该站点自己的账号。

## 站点密码库：全平台共用

后台所有站点用同一组账号密码时，在「C 平台管理」新增 / 编辑平台，账号密码选「全平台共用」，填共用账号与密码。
站点查询选到这个平台时，站点名称栏直接显示「全平台共用」，不用输入。共用密码存成保留站点 `_all`，一样加密并留修改记录。
已经有个别站点的平台不能改成共用；共用平台也不能批量导入。

## 部署（Cloudflare Workers）

整个工具台和站点密码库部署在同一个 Worker：静态页面直接提供，`/api/*` 交给 `worker/index.js`。

1. Cloudflare → Workers & Pages → Create → Import a repository → 选 `gj-mix`
   - Deploy command：`npx wrangler deploy`
2. Settings → Variables and Secrets 新增 **Secret** `VAULT_KEY`
   - 必须和原本 site-vault Worker 的 `VAULT_KEY` **完全相同**，否则旧密码无法解密
3. D1 已绑定原本的 `site-vault` 数据库，账号、站点、记录全部沿用
4. 首次建立管理员才需要 `SETUP_TOKEN`；数据库已有管理员时不需要

之后推到 `main` 会自动重新部署。

### IP 限制

- 只有允许名单内的对外 IP 能打开工具台（网页与 `/api/*` 都包含）；其他 IP 会看到「无权限存取」页，并显示自己的 IP。
- 名单在 `worker/config.js` 的 `ALLOWED_IPS`。不改程序也能加：Cloudflare → Worker → Settings → Variables 新增 `ALLOWED_IPS`（逗号分隔，可写 `1.2.3.0/24`），会与程序里的名单合并。
- GitHub Pages 的所有页面都会转到 `moved.html`（「请改用公司网址」）。仓库是公开的，原始码仍可在 GitHub 看到；站点密码库的资料只在 Cloudflare 的数据库里。

本地测试：

```bash
npm install
npx wrangler d1 execute site-vault --local --file worker/schema.sql
# .dev.vars（不要提交）：VAULT_KEY=...  SETUP_TOKEN=...
npx wrangler dev
```
