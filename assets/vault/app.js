const $ = id => document.getElementById(id);
const REVEAL_MS = 20000;           // 显示的密码 20 秒后自动遮住

let me = null;
let cur = null;                    // 目前查询到的站点信息
let shownPw = null, hideTimer = 0;
let lookupSeq = 0, lookupTimer = 0;
let logCursor = 0;
let logType = '';
let tab = 'search';
let platforms = [];                // 全部平台
let platform = localStorage.getItem('sv_platform') || '';   // 目前选择的平台代号
let editingPlatform = null;        // 平台管理：正在编辑的平台代号（null = 新增）
let impPlatform = '';              // 批量导入：目标平台
let impRows = [];                  // 批量导入：解析结果
const pName = id => platforms.find(x => x.id === id)?.name || id || '';
const SHARED = '_all';             // 全平台共用的账号密码存成这个站点名称
const SHARED_LABEL = '全平台共用';
const isShared = id => !!platforms.find(x => x.id === id)?.shared;
const siteLabel = s => s === SHARED ? SHARED_LABEL : s;
let pfShared = false;              // 平台表单：目前选择的模式

// ---------------------------------------------------------------- 共用
let toastTimer = 0;
function say(text, err = false) {
  const t = $('toast');
  t.textContent = text;
  t.classList.toggle('err', err);
  clearTimeout(toastTimer);
  if (text) toastTimer = setTimeout(() => (t.textContent = ''), err ? 6000 : 2500);
}

async function api(path, body) {
  const r = await fetch('/api/' + path, body === undefined
    ? { cache: 'no-store' }
    : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && !['login', 'setup'].includes(path)) { me = null; view(j.setup); }
    throw new Error(j.error || '操作失败，请稍后再试');
  }
  return j;
}

const run = f => async e => {
  e?.preventDefault?.();
  const btn = e?.submitter || (e?.currentTarget instanceof HTMLButtonElement ? e.currentTarget : null);
  if (btn) btn.disabled = true;
  try { await f(e); } catch (err) { say(err.message, true); }
  finally { if (btn) btn.disabled = false; refreshButtons(); }
};

function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter(k => k != null));
  return n;
}

// 对话框：取代 confirm / alert，可显示临时密码并一键复制
function dialog(text, { code = null, cancel = true } = {}) {
  const d = $('dlg');
  $('dlg-text').textContent = text;
  $('dlg-code').hidden = !code; $('dlg-code').textContent = code || '';
  $('dlg-copy').hidden = !code;
  $('dlg-copy').onclick = () => copyText(code).then(() => say('已复制'));
  $('dlg-cancel').hidden = !cancel;
  d.returnValue = '';
  d.showModal();
  return new Promise(res => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
}

const fmt = t => new Date(t).toLocaleString('zh-CN', { hour12: false });

async function copyText(textOrPromise) {
  // Safari 需要在点击当下调用 clipboard.write，所以让它接受 Promise
  if (window.ClipboardItem && navigator.clipboard?.write) {
    const blob = Promise.resolve(textOrPromise).then(t => new Blob([t], { type: 'text/plain' }));
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
  } else {
    await navigator.clipboard.writeText(await textOrPromise);
  }
}

// ---------------------------------------------------------------- 画面切换
function view(setup = false) {
  const authed = !!me;
  $('setup').hidden = authed || !setup;
  $('login').hidden = authed || setup;
  $('top').hidden = !authed;
  $('pass').hidden = !(authed && me.must);
  $('must').hidden = !(authed && me.must);
  $('pass-cancel').hidden = !!(authed && me.must);
  $('tabs').hidden = !authed || me.must;
  showTab(authed && !me.must ? tab : null);
  if (!authed) {
    cur = null; hidePw();
    for (const id of ['log', 'users', 'sitelist', 'plist', 'platform-list', 'imp-preview', 'imp-plist']) $(id).replaceChildren();
    $('imp-text').value = ''; $('imp-sum').textContent = ''; impRows = []; impSites = { p: '', set: new Set() };
    $('q').value = ''; $('new').value = '';
    return;
  }
  $('me').replaceChildren(me.name, me.admin ? el('b', { textContent: 'ADMIN' }) : '');
  $('tab-admin-btn').hidden = !me.admin;
  $('tab-platform-btn').hidden = !me.admin;
  $('tab-import-btn').hidden = !me.admin;
  $('ltype').hidden = !me.admin;
  $('key-error').hidden = !me.key_error;
  $('key-error').textContent = me.key_error ? `⚠ 加密密钥设置有误，目前无法保存或查看密码：${me.key_error}。请到 Cloudflare → Workers → site-vault → Settings → Variables and Secrets 重新设置 VAULT_KEY。` : '';
}

function showTab(name) {
  if (['admin', 'platforms', 'import'].includes(name) && !me?.admin) name = 'search';
  if (name) tab = name;
  $('app').hidden = name !== 'search';
  $('admin').hidden = name !== 'admin';
  $('platforms').hidden = name !== 'platforms';
  $('import').hidden = name !== 'import';
  for (const b of document.querySelectorAll('#tabs [data-tab]')) {
    b.classList.toggle('active', b.dataset.tab === name);
    if (b.dataset.tab === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
}

async function start() {
  let r, j;
  try {
    r = await fetch('/api/me', { cache: 'no-store' });
    j = (r.headers.get('content-type') || '').includes('application/json') ? await r.json() : null;
  } catch { j = null; }
  if (!j) {
    // 没有后端（例如从 GitHub Pages 打开）：密码库需要 Cloudflare Worker 才能登录
    $('login').hidden = true; $('setup').hidden = true;
    $('no-api').hidden = false;
    $('no-api').textContent = '站点密码库需要从 Cloudflare 部署的网址打开（…workers.dev），目前这个网址没有后端服务，无法登录。';
    return;
  }
  me = r.ok ? j : null;
  const setup = !r.ok && !!j.setup;
  view(setup);
  if (!me) { (setup ? $('st') : $('lu')).focus(); return; }
  if (me.must) { say('第一次登录，请先设置自己的密码'); $('po').focus(); return; }
  // 网址格式：#平台/站点，例如 #pg/dsgnb90（旧格式 #dsgnb90 视为目前平台）
  const [hp, hs] = decodeURIComponent(location.hash.slice(1)).split('/');
  await loadPlatforms(hs !== undefined ? hp : null);
  await Promise.all([loadSites(), loadLogs(true), me.admin && loadUsers()]);
  const fromHash = hs !== undefined ? hs : hp;
  if (fromHash && !isShared(platform)) $('q').value = fromHash;
  lookup();
  $('q').focus();
}

// ---------------------------------------------------------------- 站点查询
const siteName = () => isShared(platform) ? SHARED : $('q').value.replace(/\s/g, '').toLowerCase();

// 全平台共用的平台：站点名称栏直接显示「全平台共用」，不能输入
function applySharedMode() {
  const sh = isShared(platform);
  const q = $('q');
  if (sh) { q.value = SHARED_LABEL; q.readOnly = true; q.classList.add('is-shared'); }
  else if (q.readOnly) { q.value = ''; q.readOnly = false; q.classList.remove('is-shared'); }
  $('q-hint').hidden = sh;
}

// ---------------------------------------------------------------- 平台选择
async function loadPlatforms(prefer) {
  ({ platforms } = await api('platforms'));
  if (prefer && platforms.some(x => x.id === prefer)) platform = prefer;
  if (!platforms.some(x => x.id === platform)) platform = platforms[0]?.id || '';
  localStorage.setItem('sv_platform', platform);
  const total = platforms.reduce((n, x) => n + x.count, 0);
  $('count').textContent = `${platforms.length} 个平台 · 共 ${total} 个站点`;
  $('plist').replaceChildren(...platforms.map(x => {
    const b = el('button', {
      type: 'button', className: 'pill' + (x.id === platform ? ' active' : ''), title: x.note || '',
      onclick: () => selectPlatform(x.id),
    }, x.name, el('span', { className: 'count', textContent: x.shared ? '共用' : x.count }));
    b.dataset.id = x.id;
    return b;
  }));
  $('no-platform').hidden = platforms.length > 0;
  applySharedMode();
  if (me.admin) renderPlatformAdmin();
}

async function selectPlatform(id) {
  if (id === platform) return;
  platform = id;
  localStorage.setItem('sv_platform', id);
  for (const b of $('plist').children) b.classList.toggle('active', b.dataset.id === id);
  applySharedMode();
  try { await loadSites(); } catch (e) { say(e.message, true); }
  lookup();
  $('q').focus();
}

async function loadSites() {
  if (!platform) { $('sitelist').replaceChildren(); return; }
  const { sites } = await api('sites?p=' + encodeURIComponent(platform));
  $('sitelist').replaceChildren(...sites.map(s =>
    el('option', { value: s.site, label: `${s.updated_by} · ${fmt(s.updated_at)}` })));
}

function hidePw() {
  shownPw = null; clearTimeout(hideTimer);
  $('pw').textContent = cur?.exists ? '••••••••' : (cur ? '未收录' : '—');
  $('pw').classList.remove('shown');
  $('eye').textContent = '显示';
}

function render() {
  const s = siteName();
  const c = cur && cur.site === s && cur.platform === platform ? cur : null;
  $('url').textContent = c ? c.url : '—';
  if (c) $('url').href = c.url; else $('url').removeAttribute('href');
  $('acc').textContent = c ? c.account : '—';
  if (!shownPw) hidePw();
  // 平台备注（平台管理设置，整个平台通用）＋ 站点备注（个别站点 / 共用账号的备注）
  $('pnote').hidden = !c?.platform_note;
  $('pnote').replaceChildren(...(c?.platform_note ? [el('strong', { textContent: '平台备注　' }), c.platform_note] : []));
  $('note').hidden = !c?.note;
  $('note').replaceChildren(...(c?.note ? [el('strong', { textContent: c.site === SHARED ? '共用账号备注　' : '站点备注　' }), c.note] : []));
  $('meta').textContent = c?.exists ? `更新 ${c.updated_by} · ${fmt(c.updated_at)}` : '';
  const sh = s === SHARED;
  const ps = sh ? `${pName(platform)} · ${SHARED_LABEL}` : `${pName(platform)} / ${s}`;
  $('status').textContent = !s ? '' : !c ? '查询中…' : c.exists ? `✓ 已收录 ${ps}`
    : sh ? `! ${ps} 还没有设置密码，可在下方新增` : `! ${ps} 尚未收录，可在下方直接新增密码`;
  $('status').classList.toggle('warn', !!c && !c.exists);
  $('clear').hidden = !s || sh;
  $('edit-title').textContent = sh ? `修改 ${pName(platform)} 全平台共用密码`
    : c && !c.exists ? `新增站点 ${pName(platform)} / ${s}` : '修改站点密码';
  $('edit-badge').hidden = !(c && !c.exists);
  $('save').textContent = c && !c.exists ? '新增' : '保存';
  $('del').hidden = !(me?.admin && c?.exists) || sh;
  if (c) { $('xa').value = c.custom.account; $('xu').value = c.custom.url; $('xn').value = c.note; }
  refreshButtons();
}

function refreshButtons() {
  const c = cur && cur.site === siteName() && cur.platform === platform ? cur : null;
  for (const b of document.querySelectorAll('[data-c]')) b.disabled = !c;
  $('eye').disabled = !c?.exists;
  document.querySelector('[data-c=pw]').disabled = !c?.exists;
  $('save').disabled = !c;
  $('gen').disabled = !c;
  $('new').disabled = !c;
  $('new').placeholder = c ? (c.exists ? '输入新密码' : `输入 ${siteLabel(c.site)} 的密码`) : '请先在上方输入站点名称';
  $('edit-hint').hidden = !!c;
}

function lookup() {
  const s = siteName();
  cur = null; hidePw(); render();
  history.replaceState(null, '', s === SHARED ? `#${encodeURIComponent(platform)}/`
    : s ? `#${encodeURIComponent(platform)}/${encodeURIComponent(s)}` : location.pathname);
  clearTimeout(lookupTimer);
  if ($('only').checked) loadLogs(true);
  if (!s || !platform) return;
  const seq = ++lookupSeq;
  lookupTimer = setTimeout(async () => {
    try {
      const r = await api(`site?p=${encodeURIComponent(platform)}&s=${encodeURIComponent(s)}`);
      if (seq !== lookupSeq) return;
      cur = r; render();
    } catch (e) {
      if (seq === lookupSeq) { $('status').textContent = e.message; }
    }
  }, 200);
}

async function fetchPw() {
  if (shownPw) return shownPw;
  const { pw } = await api('reveal', { platform: cur.platform, site: cur.site });
  return pw;
}

// ---------------------------------------------------------------- 记录
const TAG = {
  create: 'NEW', update: 'EDIT', info: 'INFO', delete: 'DEL', view: 'VIEW',
  user_add: 'USER+', user_reset: 'RESET', user_toggle: 'ON/OFF', user_role: 'ROLE',
  platform_add: 'PLAT+', platform_edit: 'PLAT', platform_delete: 'PLAT-',
};
const where = l => `${l.platform_name || l.platform || ''} / ${siteLabel(l.site)}`;
const ACTION = {
  create: l => `新增了 ${where(l)} 的密码`,
  update: l => `修改了 ${where(l)} 的密码`,
  info: l => `修改了 ${where(l)} 的账号／网址／备注`,
  delete: l => `删除了站点 ${where(l)}`,
  view: l => `查看／复制了 ${where(l)} 的密码`,
  platform_add: l => `新增平台 ${l.target}（${l.platform}）`,
  platform_edit: l => `修改了平台 ${l.target}（${l.platform}）的设置`,
  platform_delete: l => `删除了平台 ${l.target}（${l.platform}）`,
  user_add: l => `新增员工账号 ${l.target}`,
  user_reset: l => `重置了 ${l.target} 的登录密码`,
  user_toggle: l => `停用／启用了 ${l.target}`,
  user_role: l => `变更了 ${l.target} 的管理员权限`,
};

async function loadLogs(reset) {
  if (reset) { logCursor = 0; $('log').replaceChildren(); }
  const p = new URLSearchParams();
  const s = siteName();
  if ($('only').checked && s) { p.set('p', platform); p.set('site', s); }
  if (me.admin && logType) p.set('type', logType);
  if (logCursor) p.set('before', logCursor);
  const { logs, more } = await api('logs?' + p);
  $('log').append(...logs.map(l => {
    const kind = /^(user|platform)_/.test(l.action) ? 'user' : l.action;
    const li = el('li', { className: 'log-item' },
      el('div', { className: 'log-top' },
        el('span', { className: `tag tag-${kind}`, textContent: TAG[l.action] || l.action }),
        el('span', { className: 'who', textContent: l.who }),
        el('time', { textContent: fmt(l.at) })),
      el('div', { textContent: (ACTION[l.action] || (() => l.action))(l) }));
    if (l.detail) {
      li.append(el('button', {
        type: 'button', className: 'copy-btn', textContent: '查看前后密码',
        onclick: run(async () => {
          const d = await api('log-detail', { id: l.id });
          await dialog(`${where(l)}：${d.old ? '旧密码 ' + d.old : '（新增）'} → ${d.new ? '新密码 ' + d.new : '（已删除）'}`, { cancel: false });
        }),
      }));
    }
    return li;
  }));
  if (!logs.length && reset) $('log').append(el('li', { className: 'log-empty', textContent: 'NO RECORDS · 目前没有记录' }));
  logCursor = logs.length ? logs[logs.length - 1].id : logCursor;
  $('more').hidden = !more;
}

// ---------------------------------------------------------------- 员工管理
async function loadUsers() {
  const { users } = await api('users');
  $('ucount').textContent = `共 ${users.length} 个账号 · 启用 ${users.filter(u => !u.off).length}`;
  $('users').replaceChildren(...users.map(u => {
    const tags = [
      u.name === me.name && ['你', 'chip-accent'], u.admin && ['管理员', ''], u.off && ['已停用', 'chip-danger'], u.must && ['待改密码', 'chip-ok'],
    ].filter(Boolean).map(([t, c]) => el('span', { className: `chip ${c}`, textContent: t }));
    const btns = el('div', { className: 'user-btns' });
    const row = el('div', { className: 'user-row' + (u.off ? ' off' : '') }, el('div', { className: 'user-name' }, u.name, ...tags), btns);
    if (u.name !== me.name) {
      const btn = (text, cls, fn) => el('button', { type: 'button', className: 'copy-btn ' + cls, textContent: text, onclick: run(fn) });
      btns.append(
        btn('重置密码', '', async () => {
          if (!await dialog(`确定要重置 ${u.name} 的登录密码？对方会被登出。`)) return;
          const r = await api('reset', { name: u.name });
          await dialog(`${u.name} 的临时密码（只会显示这一次）：`, { code: r.temp, cancel: false });
          await loadUsers();
        }),
        btn(u.admin ? '取消管理员' : '设为管理员', '', async () => {
          if (!await dialog(`确定要${u.admin ? '取消' : '给予'} ${u.name} 管理员权限？`)) return;
          await api('role', { name: u.name }); await loadUsers();
        }),
        btn(u.off ? '启用' : '停用', u.off ? '' : 'danger', async () => {
          if (!await dialog(`确定要${u.off ? '启用' : '停用'} ${u.name}？`)) return;
          await api('toggle', { name: u.name }); await loadUsers();
        }),
      );
    } else {
      btns.append(el('span', { className: 't-eyebrow', textContent: 'CURRENT USER' }));
    }
    return row;
  }));
}

// ---------------------------------------------------------------- 平台管理
const EXAMPLE_SITE = 'dsgnb90';
function tplPreview(p) {
  const acc = (p.acc_tpl || '{site}').replaceAll('{site}', EXAMPLE_SITE);
  const url = (p.url_tpl || '').replaceAll('{account}', encodeURIComponent(acc)).replaceAll('{site}', EXAMPLE_SITE);
  return { acc, url };
}

function renderPlatformAdmin() {
  $('pcount').textContent = `共 ${platforms.length} 个平台`;
  renderImportPills();
  $('platform-list').replaceChildren(...platforms.map(x => {
    const btns = el('div', { className: 'user-btns' },
      el('button', { type: 'button', className: 'copy-btn', textContent: '编辑', onclick: () => editPlatform(x) }),
      el('button', {
        type: 'button', className: 'copy-btn danger', textContent: '删除', disabled: !x.shared && x.count > 0,
        title: !x.shared && x.count > 0 ? '平台底下还有站点，不能删除' : '',
        onclick: run(async () => {
          if (!await dialog(x.shared ? `确定要删除平台 ${x.name}（${x.id}）？共用的账号密码也会一起删除。` : `确定要删除平台 ${x.name}（${x.id}）？`)) return;
          await api('platform-delete', { id: x.id });
          say(`已删除平台 ${x.name}`);
          await loadPlatforms(); await loadSites(); lookup();
        }),
      }));
    const ex = tplPreview(x);
    return el('div', { className: 'plat-row' },
      el('div', { className: 'user-name' }, x.name,
        el('span', { className: 'chip', textContent: x.id }),
        x.shared ? el('span', { className: 'chip chip-accent', textContent: SHARED_LABEL })
          : el('span', { className: 'chip chip-ok', textContent: `${x.count} 个站点` })),
      btns,
      el('div', { className: 'plat-meta' },
        x.shared ? el('div', { className: 'hint', textContent: '所有站点共用一组账号密码' + (x.count ? '' : '（尚未设置）') })
          : el('div', {}, el('span', { className: 'label', textContent: '账号格式 ' }), el('code', { textContent: x.acc_tpl })),
        el('div', {}, el('span', { className: 'label', textContent: '网址格式 ' }), el('code', { textContent: x.url_tpl || '（未设置）' })),
        x.shared ? null : el('div', { className: 'hint', textContent: `例：${EXAMPLE_SITE} → 账号 ${ex.acc}` }),
        x.note ? el('div', { className: 'hint', textContent: `备注：${x.note}` }) : null));
  }));
}

function editPlatform(x) {
  editingPlatform = x ? x.id : null;
  $('pf-title').textContent = x ? `编辑平台 ${x.name}` : '新增平台';
  $('pf-id').value = x?.id || ''; $('pf-id').disabled = !!x;
  $('pf-name').value = x?.name || '';
  $('pf-acc').value = x?.acc_tpl || '{site}';
  $('pf-url').value = x?.url_tpl || '';
  $('pf-note').value = x?.note || '';
  $('pf-spw').value = ''; $('pf-sacc').value = '';
  setPfMode(!!x?.shared, !!x?.count);
  if (x?.shared) {
    api(`site?p=${encodeURIComponent(x.id)}&s=${SHARED}`).then(r => { if (editingPlatform === x.id) $('pf-sacc').value = r.custom.account; }).catch(() => {});
  }
  $('pf-cancel').hidden = !x;
  $('pf-save').textContent = x ? '保存修改' : '新增平台';
  updatePlatformPreview();
  if (x) { $('pform').scrollIntoView({ behavior: 'smooth', block: 'start' }); $('pf-name').focus(); }
}

function setPfMode(shared, hasPw) {
  pfShared = shared;
  for (const b of document.querySelectorAll('#pf-mode .pill')) b.classList.toggle('active', (b.dataset.shared === '1') === shared);
  $('pf-acc-box').hidden = shared;
  $('pf-share-box').hidden = !shared;
  $('pf-spw').placeholder = hasPw ? '留空 = 不修改' : '';
  updatePlatformPreview();
}

function updatePlatformPreview() {
  if (pfShared) {
    const acc = $('pf-sacc').value.trim();
    const url = $('pf-url').value.trim().replaceAll('{account}', encodeURIComponent(acc)).replaceAll('{site}', SHARED);
    $('pf-preview').textContent = `预览 → 账号：${acc || '（未填）'}　网址：${url || '（未设置）'}`;
    return;
  }
  const ex = tplPreview({ acc_tpl: $('pf-acc').value.trim(), url_tpl: $('pf-url').value.trim() });
  $('pf-preview').textContent = `预览（站点 ${EXAMPLE_SITE}）→ 账号：${ex.acc}　网址：${ex.url || '（未设置）'}`;
}

// ---------------------------------------------------------------- 批量导入
// 支持两种贴法：
// 一、空白分隔（空白行略过）
//   两行一笔：「账号 站点」换行「密码」
//   一行一笔：「站点 密码」或「账号 站点 密码」
// 二、表格（从 Excel 复制，或用 | 分隔）：栏位依序为 账号 | 站点 | 密码 | 网址 | 备注
//   第一行可以放标题（站点 / 账号 / 密码 / 网址 / 备注，顺序不限）；Excel 储存格里换行的备注也可以
const SITE_RE = /^[\p{L}\p{N}._-]{1,64}$/u;
const COLS = ['account', 'site', 'pw', 'url', 'note'];
const HEAD = [
  [/^(站点|站點|站点名称|站點名稱|环境|環境|site)$/i, 'site'],
  [/^(账号|帳號|登录账号|登入帳號|account|acc)$/i, 'account'],
  [/^(密码|密碼|password|pwd|pw)$/i, 'pw'],
  [/^(网址|網址|后台网址|後台網址|后台|後台|url|link)$/i, 'url'],
  [/^(备注|備註|说明|說明|note|remark)$/i, 'note'],
];
const headOf = c => HEAD.find(([re]) => re.test(c.trim()))?.[1];

// 依分隔符切成表格；Tab 模式支持 Excel 的 "…" 引号（储存格内换行）
function splitTable(text, sep) {
  const rows = []; let row = [], cell = '', q = false, start = 1, line = 1;
  const push = () => { row.push(cell); cell = ''; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else { if (ch === '\n') line++; cell += ch; }
    } else if (ch === '"' && sep === '\t' && cell === '') q = true;
    else if (ch === sep) push();
    else if (ch === '\n') { push(); rows.push({ n: start, c: row }); row = []; line++; start = line; }
    else if (ch !== '\r') cell += ch;
  }
  push(); rows.push({ n: start, c: row });
  return rows.map(r => ({ n: r.n, c: r.c.map(x => x.replace(/\r/g, '').trim()) })).filter(r => r.c.some(Boolean));
}

const cleanPw = v => String(v || '').replace(/^\s*(密码|密碼|password|pwd)\s*[:：]\s*/i, '').replace(/\s/g, '');

function parseTable(text, sep) {
  const table = splitTable(text, sep);
  let cols = COLS;
  const heads = table[0]?.c.map(headOf);
  if (heads && heads.filter(Boolean).length >= 2) { cols = heads; table.shift(); }
  const rows = [], bad = [];
  for (const { n, c } of table) {
    const r = {};
    cols.forEach((k, i) => { if (k && c[i]) r[k] = c[i]; });
    if (cols === COLS && c.length > COLS.length) r.note = c.slice(4).filter(Boolean).join(' ');
    r.site = String(r.site || '').replace(/\s/g, '').toLowerCase();
    r.pw = cleanPw(r.pw);
    if (!r.site) { bad.push({ n, msg: '缺少站点名称' }); continue; }
    if (!SITE_RE.test(r.site)) { bad.push({ n, msg: `站点名称「${r.site}」格式不对（只能用中英文、数字或 . _ -）` }); continue; }
    if (!r.pw) { bad.push({ n, msg: `${r.site}：缺少密码` }); continue; }
    if (r.account && /\n/.test(r.account)) { bad.push({ n, msg: `${r.site}：账号只能有一个，其他账号请写在备注` }); continue; }
    if (r.url && !/^https:\/\//i.test(r.url)) { bad.push({ n, msg: `${r.site}：网址必须以 https:// 开头` }); continue; }
    rows.push({ n, site: r.site, account: r.account, pw: r.pw, url: r.url, note: r.note });
  }
  return { rows, bad };
}

function parseImport(text) {
  const lines = text.split(/\r?\n/);
  // 有任何一行用 | 或 Tab 切出 3 栏以上，就当表格处理
  const sep = lines.some(l => l.split('|').length >= 3) ? '|' : lines.some(l => l.split('\t').length >= 3) ? '\t' : null;
  let res;
  if (sep) res = parseTable(text, sep);
  else {
    const ls = lines.map((l, i) => ({ n: i + 1, t: l.trim().split(/\s+/).filter(Boolean) })).filter(l => l.t.length);
    const rows = [], bad = [];
    for (let i = 0; i < ls.length; i++) {
      const { n, t } = ls[i];
      const next = ls[i + 1];
      let row = null;
      if (t.length === 2 && next && next.t.length === 1) { row = { account: t[0], site: t[1], pw: next.t[0] }; i++; }
      else if (t.length === 3) row = { account: t[0], site: t[1], pw: t[2] };
      else if (t.length === 2) row = { site: t[0], pw: t[1] };
      else { bad.push({ n, msg: t.length === 1 ? '这一行只有一个值，找不到对应的站点' : '栏位太多；要带网址或备注请用表格格式（| 分隔或从 Excel 复制）' }); continue; }
      row.site = row.site.toLowerCase();
      if (!SITE_RE.test(row.site)) { bad.push({ n, msg: `站点名称「${row.site}」格式不对` }); continue; }
      row.n = n;
      rows.push(row);
    }
    res = { rows, bad };
  }
  const seen = new Set();
  for (const r of res.rows) { if (seen.has(r.site)) res.bad.push({ n: r.n, msg: `站点 ${r.site} 重复` }); seen.add(r.site); }
  return res;
}

function renderImportPills() {
  if (!platforms.some(x => x.id === impPlatform && !x.shared)) impPlatform = '';
  $('imp-plist').replaceChildren(...platforms.filter(x => !x.shared).map(x => el('button', {
    type: 'button', className: 'pill' + (x.id === impPlatform ? ' active' : ''), textContent: x.name,
    onclick: () => { impPlatform = x.id; renderImportPills(); updateImport(); },
  })));
  if (!platforms.length) $('imp-plist').replaceChildren(el('span', { className: 'hint', textContent: '请先到「C 平台管理」新增平台' }));
}

let impSites = { p: '', set: new Set() };
async function updateImport() {
  const { rows, bad } = parseImport($('imp-text').value);
  impRows = bad.length ? [] : rows;
  const head = el('div', { className: 'imp-row head' },
    el('span', { textContent: '行' }), el('span', { textContent: '站点' }), el('span', { textContent: '登录账号' }),
    el('span', { textContent: '密码' }), el('span', { textContent: '网址 / 备注' }), el('span', { textContent: '状态' }));
  if (impPlatform && impSites.p !== impPlatform) {
    const p = impPlatform;
    const { sites } = await api('sites?p=' + encodeURIComponent(p));
    if (p !== impPlatform) return;
    impSites = { p, set: new Set(sites.map(x => x.site)) };
  }
  const known = impPlatform ? impSites.set : new Set();
  $('imp-preview').replaceChildren(...(rows.length || bad.length ? [head] : []),
    ...bad.map(b => el('div', { className: 'imp-row bad' }, el('span', { className: 'n', textContent: b.n }), el('span', { textContent: b.msg }))),
    ...rows.map(r => el('div', { className: 'imp-row' },
      el('span', { className: 'n', textContent: r.n }),
      el('span', { textContent: r.site }),
      el('span', { textContent: r.account || '（照格式推算）' }),
      el('span', { textContent: '•'.repeat(Math.min(r.pw.length, 8)) + ` ${r.pw.length}位` }),
      el('span', { className: 'imp-extra', title: [r.url, r.note].filter(Boolean).join('\n') },
        r.url ? el('span', { className: 'imp-url', textContent: r.url }) : '',
        r.note ? el('span', { className: 'chip', textContent: '备注' }) : '',
        !r.url && !r.note ? '—' : ''),
      el('span', { className: known.has(r.site) ? 'chip chip-accent' : 'chip chip-ok', textContent: known.has(r.site) ? '更新' : '新增' }))));
  const nNew = rows.filter(r => !known.has(r.site)).length;
  $('imp-sum').className = 'status' + (bad.length || !impPlatform ? ' warn' : '');
  $('imp-sum').textContent = !rows.length && !bad.length ? ''
    : bad.length ? `有 ${bad.length} 行格式不对，请修正后再导入`
    : !impPlatform ? `解析出 ${rows.length} 笔，请先选择平台`
    : `${pName(impPlatform)}：共 ${rows.length} 笔（新增 ${nNew}、更新 ${rows.length - nNew}）`;
  $('imp-go').disabled = !impPlatform || !impRows.length;
}

// ---------------------------------------------------------------- 事件
$('q').addEventListener('input', () => { $('new').value = ''; say(''); lookup(); });

for (const b of document.querySelectorAll('[data-c]')) {
  b.onclick = run(async () => {
    const what = b.dataset.c;
    await copyText(what === 'pw' ? fetchPw() : $(what).textContent);
    say(what === 'pw' ? '密码已复制' : '已复制');
    b.classList.add('is-done'); b.textContent = '已复制';
    setTimeout(() => { b.classList.remove('is-done'); b.textContent = '复制'; }, 1200);
  });
}

$('eye').onclick = run(async () => {
  if (shownPw) { hidePw(); return; }
  shownPw = await fetchPw();
  $('pw').textContent = shownPw;
  $('pw').classList.add('shown');
  $('eye').textContent = '隐藏';
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hidePw, REVEAL_MS);
});

$('gen').onclick = () => {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const v = crypto.getRandomValues(new Uint32Array(16));
  $('new').value = Array.from(v, x => abc[x % abc.length]).join('');
};

$('edit').onsubmit = run(async () => {
  const s = siteName();
  if (!cur || cur.site !== s) return;
  const pw = $('new').value.replace(/\s/g, '');
  const advOpen = $('adv').open;
  if (!cur.exists && !pw) { say('新增站点请填写密码', true); $('new').focus(); return; }
  if (cur.exists && !pw && !advOpen) { say('请填写新密码', true); $('new').focus(); return; }
  const msg = cur.exists
    ? (pw ? `确定把 ${pName(platform)} / ${s} 的密码改成「${pw}」？` : `确定更新 ${pName(platform)} / ${s} 的高级设置？`)
    : `确定在 ${pName(platform)} 新增站点 ${s}，密码为「${pw}」？`;
  if (!await dialog(msg)) return;
  const body = { platform, site: s };
  if (pw) body.pw = pw;
  if (advOpen) Object.assign(body, { account: $('xa').value, url: $('xu').value, note: $('xn').value });
  const r = await api('save', body);
  $('new').value = '';
  say(r.changed ? `已保存 ${pName(platform)} / ${s}` : '内容没有变更');
  await Promise.all([loadPlatforms(), loadSites(), loadLogs(true)]);
  lookup();
});

$('del').onclick = run(async () => {
  const s = cur.site;
  if (!await dialog(`确定要删除站点 ${pName(platform)} / ${s}？删除后密码只能从记录中由管理员找回。`)) return;
  await api('delete-site', { platform: cur.platform, site: s });
  say(`已删除 ${s}`);
  await Promise.all([loadPlatforms(), loadSites(), loadLogs(true)]);
  lookup();
});

$('login').onsubmit = run(async () => {
  await api('login', { name: $('lu').value.trim().toLowerCase(), pw: $('lp').value });
  $('lp').value = ''; say('');
  await start();
});

$('setup').onsubmit = run(async () => {
  await api('setup', { token: $('st').value, name: $('su').value.trim().toLowerCase(), pw: $('sp').value });
  for (const i of ['st', 'sp']) $(i).value = '';
  await start();
});

$('lo').onclick = run(async () => { await api('logout', {}); me = null; view(); say('已登出'); $('lu').focus(); });
$('cp').onclick = () => {
  if (!me.must) $('pass').hidden = !$('pass').hidden;
  if (!$('pass').hidden) { window.scrollTo({ top: 0, behavior: 'smooth' }); $('po').focus(); }
};

$('pass').onsubmit = run(async () => {
  if ($('pn').value !== $('pn2').value) { say('两次输入的新密码不一样', true); return; }
  await api('password', { old: $('po').value, pw: $('pn').value });
  for (const i of ['po', 'pn', 'pn2']) $(i).value = '';
  $('pass').hidden = true;
  await start();
  say('密码已更新，其他设备已登出');
});

$('addf').onsubmit = run(async () => {
  const name = $('nu').value.trim().toLowerCase();
  const r = await api('add', { name });
  $('nu').value = '';
  await Promise.all([loadUsers(), loadLogs(true)]);
  await dialog(`已新增 ${name}，临时密码（只会显示这一次）：`, { code: r.temp, cancel: false });
});

$('only').onchange = run(() => loadLogs(true));

$('pform').onsubmit = run(async () => {
  const body = {
    id: editingPlatform || $('pf-id').value.trim().toLowerCase(),
    name: $('pf-name').value, acc_tpl: $('pf-acc').value, url_tpl: $('pf-url').value, note: $('pf-note').value,
    create: !editingPlatform, shared: pfShared,
    shared_account: $('pf-sacc').value, shared_pw: $('pf-spw').value,
  };
  await api('platform-save', body);
  say(editingPlatform ? `已保存平台 ${body.name}` : `已新增平台 ${body.name}`);
  editPlatform(null);
  await Promise.all([loadPlatforms(), loadLogs(true)]);
  await loadSites(); lookup();
});
$('pf-cancel').onclick = () => editPlatform(null);
$('imp-text').addEventListener('input', run(updateImport));
$('imp-clear').onclick = run(async () => { $('imp-text').value = ''; await updateImport(); });
$('impf').onsubmit = run(async () => {
  const rows = impRows, p = impPlatform;
  if (!p || !rows.length) return;
  if (!await dialog(`确定把 ${rows.length} 笔站点导入 ${pName(p)}？已存在的站点会更新密码与账号。`)) return;
  const r = await api('import', { platform: p, rows: rows.map(({ site, account, pw, url, note }) => ({ site, account, pw, url, note })) });
  $('imp-text').value = ''; impSites.p = '';
  await Promise.all([loadPlatforms(), loadSites(), loadLogs(true)]);
  await updateImport();
  await dialog(`导入完成：新增 ${r.create} 笔、更新密码 ${r.update} 笔、更新账号 ${r.info} 笔、没有变更 ${r.same} 笔。`, { cancel: false });
});
for (const id of ['pf-acc', 'pf-url', 'pf-sacc']) $(id).addEventListener('input', updatePlatformPreview);
for (const b of document.querySelectorAll('#pf-mode .pill')) b.onclick = () => setPfMode(b.dataset.shared === '1', !!platforms.find(x => x.id === editingPlatform)?.count);
$('go-platforms').onclick = e => { e.preventDefault(); showTab('platforms'); };
for (const b of document.querySelectorAll('#ltype .pill')) {
  b.onclick = run(async () => {
    logType = b.dataset.type;
    for (const x of document.querySelectorAll('#ltype .pill')) x.classList.toggle('active', x === b);
    await loadLogs(true);
  });
}
for (const b of document.querySelectorAll('#tabs [data-tab]')) {
  b.onclick = () => { showTab(b.dataset.tab); if (tab === 'search') $('q').focus(); };
}
$('clear').onclick = () => { $('q').value = ''; lookup(); $('q').focus(); };
$('pass-cancel').onclick = () => { if (me?.must) return; $('pass').hidden = true; };

$('more').onclick = run(() => loadLogs(false));

// 键盘快捷键：/ 聚焦搜索、Esc 清空
document.addEventListener('keydown', e => {
  if ($('app').hidden || $('dlg').open) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (e.key === '/' && !typing) { e.preventDefault(); $('q').focus(); $('q').select(); }
  if (e.key === 'Escape' && document.activeElement === $('q') && $('q').value && !$('q').readOnly) { $('q').value = ''; lookup(); }
});

// 切到后台时遮住密码
document.addEventListener('visibilitychange', () => { if (document.hidden) hidePw(); });

view();
start();
