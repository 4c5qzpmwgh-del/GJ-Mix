# GJ 密码库

内部后台账号密码管理，部署在 Cloudflare Workers + D1（免费方案即可）。

## 功能

- 每人一个登录账号；首次登录或被重设密码后，必须自己改密码
- 字段：平台 / 后台网址 / 站点 / 账号 / 密码 / 备注
- 搜索站点、平台、账号、网址、备注；可「按平台」或「按站点」分组
- 修改：点「编辑」→「保存」→ 确认弹窗列出所有变动 →「确认修改」才生效
- 鼠标移到密码上，显示上次修改密码的人和时间
- 所有新增 / 修改 / 删除都有修改记录；Owner 可以挑任一笔「还原到此修改前」，还原本身也会记录
- Owner 管理成员：新增、重设密码、停用、设为 Owner

## 安全设计

- 登录在服务器端验证；登录密码用 PBKDF2-SHA256（10 万次）加盐哈希保存
- 后台的账号、密码、备注用 AES-256-GCM 加密后才存进数据库，金钥只在 Cloudflare 机密设定 `VAULT_KEY` 里
- 登录 Cookie 为 HttpOnly + Secure + SameSite=Strict，8 小时后失效
- 同一账号连续输错 5 次锁定 15 分钟
- 停用账号或重设密码会立即登出对方
- 列表不传送密码，点「显示」或「复制」时才单独取得，显示 20 秒后自动隐藏

> 这是自建程序，没有经过第三方安全审查。建议再加一层 Cloudflare Access（见文末），只让公司成员的邮箱能打开这个网址。

---

## 部署步骤（第一次）

需要：一台装了 [Node.js](https://nodejs.org/)（18 以上）的电脑、你的 Cloudflare 账号。
以下命令都在 `vault` 资料夹里执行。

**1. 下载代码并安装**

```bash
git clone https://github.com/4c5qzpmwgh-del/GJ-Mix.git
cd GJ-Mix/vault
npm install
```

**2. 登录 Cloudflare**（会打开浏览器让你授权）

```bash
npx wrangler login
```

**3. 建立数据库**

```bash
npx wrangler d1 create gj-vault
```

输出里会有一行 `database_id = "xxxxxxxx-...."`，把它复制，替换 `wrangler.toml` 里的 `REPLACE_WITH_YOUR_DATABASE_ID`。

**4. 建立数据表**

```bash
npx wrangler d1 execute gj-vault --remote --file=schema.sql
```

**5. 产生加密金钥并设定**

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

把输出的那串文字**另外保存在安全的地方**（例如纸本或离线保管），然后：

```bash
npx wrangler secret put VAULT_KEY
```

提示输入时贴上刚才那串文字。

> ⚠ 金钥遗失 = 所有已存的密码都无法解密。也不要更换金钥，更换后旧资料同样无法读取。

**6. 设定 DSGadmin 的初始密码**

```bash
npx wrangler secret put OWNER_INIT_PASSWORD
```

输入一个初始密码（至少 8 个字符）。第一次用 `DSGadmin` + 这个密码登录后，系统会要求立刻改成新密码。

**7. 部署**

```bash
npx wrangler deploy
```

完成后会显示网址，例如 `https://gj-vault.<你的子网域>.workers.dev`。打开网址，用 `DSGadmin` 登录即可。

---

## 之后更新程序

```bash
git pull
npx wrangler deploy
```

## 备份

```bash
npx wrangler d1 export gj-vault --remote --output=backup.sql
```

备份档里的账号密码仍是加密的，还原时需要同一把 `VAULT_KEY`。

## 加一层 Cloudflare Access（建议）

Cloudflare Zero Trust 免费方案（50 人以内）可以在网址前面再加一道邮箱验证：
Cloudflare 后台 → Zero Trust → Access → Applications → Add an application → Self-hosted，
网址填 `gj-vault.<你的子网域>.workers.dev`，规则设为只允许公司成员的邮箱。

## 本地开发

```bash
cp .dev.vars.example .dev.vars   # 填入测试用的金钥和初始密码
npx wrangler d1 execute gj-vault --local --file=schema.sql
npx wrangler dev
```
