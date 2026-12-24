// 平台设置：每个平台有自己的后台网址格式与账号格式，管理员可在「03 平台管理」页面新增或修改。
//
// 格式里可以用的变量：
//   {site}     站点名称（例如 dsgnb90）
//   {account}  推算出来的登录账号（只能用在网址格式里）
//
// 例：账号格式  zf349{site}                      → zf349dsgnb90
//     网址格式  https://www.pg-bo.net/#/login?code={account}

// 数据库第一次升级时自动建立的平台（沿用原本的 PG 规则）
export const SEED_PLATFORMS = [
  {
    id: 'pg',
    name: 'PG',
    url_tpl: 'https://www.pg-bo.net/#/login?code={account}',
    acc_tpl: 'zf349{site}',
    note: 'dsgnb91 以后的站点账号不加 zf349 前缀',
  },
];

// 无法用格式表达的特殊规则：返回账号即覆盖格式推算的结果，返回 null 则照格式推算
const SPECIAL_ACCOUNT = {
  pg: site => {
    const m = site.match(/^dsgnb(\d+)$/);
    return m && Number(m[1]) >= 91 ? site : null;
  },
};

// custom：站点个别设置的账号（例如 EVO 每个站点账号不同），网址里的 {account} 也会用它
export function deriveSite(platform, site, custom) {
  const account = custom || (SPECIAL_ACCOUNT[platform.id]?.(site) ??
    (platform.acc_tpl || '{site}').replaceAll('{site}', site));
  const url = (platform.url_tpl || '')
    .replaceAll('{account}', encodeURIComponent(account))
    .replaceAll('{site}', encodeURIComponent(site));
  return { account, url };
}

// 全平台共用的账号密码存成这个保留站点名称（一般站点名称不会用到）
export const SHARED_SITE = '_all';

// 站点名称：去掉空白、英文转小写；允许中英文（含其他语言文字）、数字与 . _ -，例如 dsgnb90、测试站
export function normalizeSite(raw) {
  const s = String(raw ?? '').replace(/\s/g, '').toLowerCase().normalize('NFC');
  return /^[\p{L}\p{N}._-]{1,64}$/u.test(s) ? s : null;
}

// 平台代号：小写英数与 _ -，例如 pg、cq9、jdb
export function normalizePlatform(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  return /^[a-z0-9_-]{1,32}$/.test(s) ? s : null;
}

// IP 允许名单：只有这些对外 IP 能打开工具台（网页与 /api 都包含）
// 也可以在 Cloudflare → Worker → Settings → Variables 设 ALLOWED_IPS（逗号分隔，可写 1.2.3.0/24），会与这里合并
export const ALLOWED_IPS = [
  '211.22.90.109',
  '122.147.169.136',
];
