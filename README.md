# GJ 运营工具台

把四个独立工具整合到同一个页面，统一为奶白色基调的界面风格。

| # | 工具 | 文件 | 原始来源 |
|---|------|------|----------|
| 01 | DSG 公告（维护 / 活动） | `tools/dsg-announcement.html` | DSG_announcement（dsg-announcement.gaunjie-dsg.workers.dev） |
| 02 | 账号格式转换 | `tools/account.html` | dsg-ssp_account |
| 03 | SSP 公告生成 | `tools/ssp-announcement.html` | SSP_announcement |
| 04 | 单一玩家排查 SOP | `tools/troubleshoot.html` | SSP_Troubleshoot |
| 05 | SS 游戏列表 | `tools/ss-games.html` | SS遊戲列表_20261118.xlsx |

## 使用

直接打开 `index.html`（或部署到 GitHub Pages / Cloudflare Pages）。

- 顶部导航切换工具，网址会带 `#dsg` `#account` `#ssp` `#sop` `#games`，可以直接分享到指定工具
- `Alt + 1~5` 快速切换
- 切换工具时已填写的内容会保留（每个工具第一次打开时才载入）
- 右上角「新分页打开」可单独打开当前工具
- 每个 `tools/*.html` 也可以独立打开使用

## 结构

```
index.html               外壳：导航 + GMT+8 时钟 + 工具区
tools/                   四个工具（逻辑与原版一致，只换了样式）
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
