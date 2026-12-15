/* GJ 密码库 · 前端 */
(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const FIELDS = ['platform', 'site', 'url', 'account', 'password', 'notes'];
  const LABEL = { platform: '平台', url: '后台网址', site: '站点', account: '账号', password: '密码', notes: '备注' };
  const ACTION = { create: '新增', update: '修改', delete: '删除', restore: '还原' };

  const state = {
    me: null,
    entries: [],
    q: '',
    platform: '',
    group: 'platform',
    tab: 'vault',
    changeEntry: null,
    revealed: new Map(),   // id -> 明文密码（暂时显示）
  };

  // ------------------------------------------------------------ 工具

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const fmt = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  });
  function time(sec) {
    if (!sec) return '—';
    const p = Object.fromEntries(fmt.formatToParts(new Date(sec * 1000)).map(x => [x.type, x.value]));
    return `${p.year}/${p.month}/${p.day} ${p.hour}:${p.minute}`;
  }
  function hi(text) {
    const t = esc(text);
    if (!state.q) return t;
    const q = esc(state.q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return t.replace(new RegExp(q, 'gi'), m => `<mark>${m}</mark>`);
  }

  let toastTimer;
  function toast(msg, err = false) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.toggle('err', err);
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), err ? 3200 : 1600);
  }

  async function api(path, { method = 'GET', body } = {}) {
    const res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { 'X-GJV': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch { /* 空回应 */ }
    if (res.status === 401 && path !== '/api/login') { showLogin(); throw new Error(data.error || '请重新登录'); }
    if (!res.ok) throw Object.assign(new Error(data.error || `请求失败（${res.status}）`), { status: res.status });
    return data;
  }

  // ------------------------------------------------------------ 弹窗

  let modalLocked = false;
  function openModal({ title, body, actions = [], wide = false, locked = false }) {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = '';
    if (typeof body === 'string') $('modalBody').innerHTML = body; else $('modalBody').appendChild(body);
    const foot = $('modalFoot');
    foot.innerHTML = '';
    actions.forEach(a => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn ' + (a.cls || '');
      b.textContent = a.label;
      b.addEventListener('click', async () => {
        if (!a.onClick) return closeModal(true);
        b.disabled = true;
        try { await a.onClick(b); } finally { b.disabled = false; }
      });
      foot.appendChild(b);
    });
    document.querySelector('.modal').classList.toggle('wide', wide);
    modalLocked = locked;
    $('modalX').hidden = locked;
    $('modalBack').hidden = false;
    const first = $('modalBody').querySelector('input, textarea, select');
    if (first) setTimeout(() => first.focus(), 30);
  }
  function closeModal(force) {
    if (modalLocked && !force) return;
    modalLocked = false;
    $('modalBack').hidden = true;
  }
  $('modalX').addEventListener('click', () => closeModal());
  $('modalBack').addEventListener('mousedown', e => { if (e.target === $('modalBack')) closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('modalBack').hidden) closeModal(); });

  function confirmBox({ title, html, okLabel = '确认', danger = false }) {
    return new Promise(resolve => {
      openModal({
        title,
        body: html,
        actions: [
          { label: '取消', cls: 'btn-ghost', onClick: () => { closeModal(true); resolve(false); } },
          { label: okLabel, cls: danger ? 'btn-danger' : 'btn-primary', onClick: () => { closeModal(true); resolve(true); } },
        ],
      });
    });
  }

  // ------------------------------------------------------------ 登录

  function showLogin() {
    state.me = null;
    $('appView').hidden = true;
    $('loginView').hidden = false;
    closeModal(true);
    setTimeout(() => $('loginUser').focus(), 30);
  }

  $('loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('loginError');
    err.hidden = true;
    $('loginBtn').disabled = true;
    try {
      const me = await api('/api/login', { method: 'POST', body: { username: $('loginUser').value, password: $('loginPass').value } });
      $('loginPass').value = '';
      await enter(me);
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    } finally {
      $('loginBtn').disabled = false;
    }
  });

  async function enter(me) {
    state.me = me;
    $('loginView').hidden = true;
    $('appView').hidden = false;
    $('meName').textContent = me.username;
    $('meRole').textContent = me.role === 'owner' ? 'Owner' : '成员';
    $('meRole').className = 'me-role ' + me.role;
    document.querySelectorAll('[data-owner]').forEach(n => { n.hidden = me.role !== 'owner'; });
    if (me.mustChange) return changePasswordDialog(true);
    route();
  }

  $('logoutBtn').addEventListener('click', async () => {
    try { await api('/api/logout', { method: 'POST' }); } catch { /* 忽略 */ }
    state.revealed.clear();
    showLogin();
  });

  function changePasswordDialog(forced = false) {
    const form = document.createElement('div');
    form.innerHTML = `
      ${forced ? '<div class="callout">第一次登录或密码已被重设，请先设定你自己的登录密码。</div>' : ''}
      <label class="field"><span class="t-eyebrow">原密码</span><input type="password" id="cpOld" autocomplete="current-password"></label>
      <label class="field"><span class="t-eyebrow">新密码（至少 8 个字符）</span><input type="password" id="cpNew" autocomplete="new-password"></label>
      <label class="field"><span class="t-eyebrow">再输入一次新密码</span><input type="password" id="cpNew2" autocomplete="new-password"></label>
      <div class="form-error" id="cpErr" hidden></div>`;
    const actions = [];
    if (!forced) actions.push({ label: '取消', cls: 'btn-ghost', onClick: () => closeModal(true) });
    actions.push({
      label: '确认修改', cls: 'btn-primary',
      onClick: async () => {
        const err = $('cpErr');
        err.hidden = true;
        if ($('cpNew').value !== $('cpNew2').value) { err.textContent = '两次输入的新密码不一样'; err.hidden = false; return; }
        try {
          await api('/api/me/password', { method: 'POST', body: { oldPassword: $('cpOld').value, newPassword: $('cpNew').value } });
          closeModal(true);
          toast('> 登录密码已更新');
          if (forced) { state.me.mustChange = false; route(); }
        } catch (ex) { err.textContent = ex.message; err.hidden = false; }
      },
    });
    openModal({ title: forced ? '设定登录密码' : '修改登录密码', body: form, actions, locked: forced });
  }
  $('pwBtn').addEventListener('click', () => changePasswordDialog(false));

  // ------------------------------------------------------------ 分页

  function route() {
    let tab = location.hash.slice(1) || 'vault';
    if (tab === 'users' && state.me.role !== 'owner') tab = 'vault';
    if (!['vault', 'changes', 'users'].includes(tab)) tab = 'vault';
    state.tab = tab;
    document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
    document.querySelectorAll('.tab').forEach(s => { s.hidden = s.id !== 'tab-' + tab; });
    if (tab === 'vault') loadEntries();
    if (tab === 'changes') loadChanges();
    if (tab === 'users') loadUsers();
  }
  window.addEventListener('hashchange', () => { if (state.me && !state.me.mustChange) route(); });

  // ------------------------------------------------------------ 01 密码库

  async function loadEntries() {
    try {
      const { entries } = await api('/api/entries');
      state.entries = entries;
      renderPlatformFilter();
      renderEntries();
    } catch (ex) { toast(ex.message, true); }
  }

  function renderPlatformFilter() {
    const list = [...new Set(state.entries.map(e => e.platform))].sort((a, b) => a.localeCompare(b, 'zh'));
    if (state.platform && !list.includes(state.platform)) state.platform = '';
    $('platformFilter').innerHTML = `<option value="">全部平台（${list.length}）</option>` +
      list.map(p => `<option value="${esc(p)}"${p === state.platform ? ' selected' : ''}>${esc(p)}</option>`).join('');
  }

  function filteredEntries() {
    const q = state.q.toLowerCase();
    return state.entries.filter(e =>
      (!state.platform || e.platform === state.platform) &&
      (!q || [e.platform, e.site, e.account, e.url, e.notes].some(v => String(v).toLowerCase().includes(q)))
    );
  }

  function renderEntries() {
    const list = filteredEntries();
    const key = state.group;
    list.sort((a, b) =>
      String(a[key]).localeCompare(String(b[key]), 'zh') ||
      String(a[key === 'platform' ? 'site' : 'platform']).localeCompare(String(b[key === 'platform' ? 'site' : 'platform']), 'zh'));

    $('vaultCount').innerHTML = `显示 <b>${list.length}</b> / ${state.entries.length}`;

    if (!list.length) {
      $('vaultRows').innerHTML = `<tr><td colspan="8" class="empty">${state.entries.length ? '没有符合条件的记录' : '还没有任何记录，点右上角「新增记录」开始。'}</td></tr>`;
      return;
    }

    let html = '', last = null;
    for (const e of list) {
      const g = e[key] || '（未填' + (key === 'site' ? '站点' : '平台') + '）';
      if (g !== last) {
        const n = list.filter(x => (x[key] || '（未填' + (key === 'site' ? '站点' : '平台') + '）') === g).length;
        html += `<tr class="group"><td colspan="8">${hi(g)}<span class="c">${n} 笔</span></td></tr>`;
        last = g;
      }
      const shown = state.revealed.get(e.id);
      const tip = `上次修改密码：${e.pwUpdatedBy} · ${time(e.pwUpdatedAt)}`;
      html += `<tr data-id="${e.id}">
        <td class="strong nowrap">${hi(e.platform)}</td>
        <td class="nowrap">${e.site ? hi(e.site) : '<span class="na">—</span>'}</td>
        <td class="mono nowrap">${e.account ? `<span class="copy" data-copy="${esc(e.account)}">${hi(e.account)}</span>` : '<span class="na">—</span>'}</td>
        <td>
          <span class="pw" data-tip="${esc(tip)}">
            <span class="pw-val ${shown === undefined ? 'masked' : ''}">${e.hasPassword ? (shown === undefined ? '••••••••' : esc(shown)) : '<span class="na">（空）</span>'}</span>
            ${e.hasPassword ? `<button class="mini" data-act="reveal">${shown === undefined ? '显示' : '隐藏'}</button><button class="mini" data-act="copypw">复制</button>` : ''}
          </span>
        </td>
        <td>${e.url ? `<a class="url" href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">${hi(e.url)}</a>` : '<span class="na">—</span>'}</td>
        <td><div class="notes">${e.notes ? hi(e.notes) : '<span class="na">—</span>'}</div></td>
        <td class="dim nowrap" title="最后修改">${esc(e.updatedBy)}<br>${time(e.updatedAt)}</td>
        <td class="actions">
          <button class="mini" data-act="edit">编辑</button>
          <button class="mini" data-act="history">记录</button>
          <button class="mini danger" data-act="delete">删除</button>
        </td>
      </tr>`;
    }
    $('vaultRows').innerHTML = html;
  }

  async function fetchPassword(id) {
    const { password } = await api(`/api/entries/${id}/password`);
    return password;
  }

  const hideTimers = new Map();
  $('vaultRows').addEventListener('click', async e => {
    const copy = e.target.closest('.copy');
    if (copy) {
      navigator.clipboard.writeText(copy.dataset.copy).then(() => toast('> 已复制账号'));
      return;
    }
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = Number(btn.closest('tr').dataset.id);
    const entry = state.entries.find(x => x.id === id);
    try {
      switch (btn.dataset.act) {
        case 'reveal':
          if (state.revealed.has(id)) state.revealed.delete(id);
          else {
            state.revealed.set(id, await fetchPassword(id));
            clearTimeout(hideTimers.get(id));
            // 20 秒后自动隐藏
            hideTimers.set(id, setTimeout(() => { state.revealed.delete(id); renderEntries(); }, 20000));
          }
          renderEntries();
          break;
        case 'copypw':
          await navigator.clipboard.writeText(state.revealed.get(id) ?? await fetchPassword(id));
          toast('> 已复制密码');
          break;
        case 'edit': editDialog(entry); break;
        case 'delete': deleteDialog(entry); break;
        case 'history':
          state.changeEntry = { id, label: [entry.platform, entry.site].filter(Boolean).join(' / ') };
          location.hash = 'changes';
          break;
      }
    } catch (ex) { toast(ex.message, true); }
  });

  $('q').addEventListener('input', e => { state.q = e.target.value.trim(); renderEntries(); });
  $('platformFilter').addEventListener('change', e => { state.platform = e.target.value; renderEntries(); });
  $('groupSeg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    state.group = b.dataset.group;
    $('groupSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    renderEntries();
  });
  document.addEventListener('keydown', e => {
    if (e.key === '/' && state.tab === 'vault' && $('modalBack').hidden && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
      e.preventDefault(); $('q').focus();
    }
  });

  // ---------- 新增 / 编辑 ----------

  function genPassword() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*';
    const buf = crypto.getRandomValues(new Uint32Array(16));
    return Array.from(buf, n => chars[n % chars.length]).join('');
  }

  function entryForm(v) {
    const platforms = [...new Set(state.entries.map(e => e.platform))];
    const sites = [...new Set(state.entries.map(e => e.site).filter(Boolean))];
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div class="form-grid">
        <label class="field"><span class="t-eyebrow">平台 <span class="req">*</span></span><input id="fPlatform" list="dlPlatform" value="${esc(v.platform)}" maxlength="100"></label>
        <label class="field"><span class="t-eyebrow">站点</span><input id="fSite" list="dlSite" value="${esc(v.site)}" maxlength="100"></label>
        <label class="field full"><span class="t-eyebrow">后台网址</span><input id="fUrl" value="${esc(v.url)}" placeholder="https://" maxlength="500"></label>
        <label class="field"><span class="t-eyebrow">账号</span><input id="fAccount" value="${esc(v.account)}" maxlength="200" autocomplete="off"></label>
        <label class="field"><span class="t-eyebrow">密码</span>
          <span class="pw-input">
            <input id="fPassword" type="password" value="${esc(v.password)}" maxlength="500" autocomplete="new-password">
            <button type="button" class="mini" id="fShow">显示</button>
            <button type="button" class="mini" id="fGen" title="产生 16 位随机密码">随机</button>
          </span>
        </label>
        <label class="field full"><span class="t-eyebrow">备注</span><textarea id="fNotes" maxlength="2000">${esc(v.notes)}</textarea></label>
      </div>
      <datalist id="dlPlatform">${platforms.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
      <datalist id="dlSite">${sites.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
      <div class="form-error" id="fErr" hidden></div>`;
    wrap.querySelector('#fShow').addEventListener('click', ev => {
      const i = wrap.querySelector('#fPassword');
      i.type = i.type === 'password' ? 'text' : 'password';
      ev.target.textContent = i.type === 'password' ? '显示' : '隐藏';
    });
    wrap.querySelector('#fGen').addEventListener('click', () => {
      const i = wrap.querySelector('#fPassword');
      i.value = genPassword(); i.type = 'text';
      wrap.querySelector('#fShow').textContent = '隐藏';
    });
    return wrap;
  }

  function readForm() {
    return {
      platform: $('fPlatform').value.trim(), site: $('fSite').value.trim(), url: $('fUrl').value.trim(),
      account: $('fAccount').value.trim(), password: $('fPassword').value, notes: $('fNotes').value.trim(),
    };
  }
  function formError(msg) { const e = $('fErr'); e.textContent = msg; e.hidden = !msg; }
  function validate(v) {
    if (!v.platform) return '「平台」不能为空';
    if (v.url && !/^https?:\/\//i.test(v.url)) return '「后台网址」需以 http:// 或 https:// 开头';
    return '';
  }

  function diffTable(before, after, fields) {
    const show = (f, val) => f === 'password' ? (val ? '••••••••' : '（空）') : (val ? esc(val) : '<span class="na">（空）</span>');
    return `<table class="diff"><thead><tr><th>字段</th><th>修改前</th><th>修改后</th></tr></thead><tbody>${
      fields.map(f => `<tr class="changed"><th>${LABEL[f]}</th><td class="old">${show(f, before[f])}</td><td>${show(f, after[f])}${f === 'password' ? ' <span class="chip pw-chip">已修改</span>' : ''}</td></tr>`).join('')
    }</tbody></table>`;
  }

  // 编辑表单 → 「保存」→ 确认弹窗列出所有变动 → 「确认修改」才真正写入
  function editDialog(entry) {
    const isNew = !entry;
    const run = async (original, current = original) => {
      openModal({
        title: isNew ? '新增记录' : `编辑：${[entry.platform, entry.site].filter(Boolean).join(' / ')}`,
        body: entryForm(current),
        actions: [
          { label: '取消', cls: 'btn-ghost', onClick: () => closeModal(true) },
          {
            label: '保存…', cls: 'btn-primary',
            onClick: async () => {
              const v = readForm();
              const err = validate(v);
              if (err) return formError(err);
              const changed = FIELDS.filter(f => (original[f] || '') !== v[f]);
              if (!changed.length) return formError('没有任何修改');
              const ok = await confirmBox({
                title: isNew ? '确认新增？' : '确认修改？',
                html: `<div class="callout">${isNew ? '将新增以下记录' : '以下字段将被修改，确认后立即生效，并记入修改记录'}：</div>${diffTable(original, v, changed)}`,
                okLabel: isNew ? '确认新增' : '确认修改',
              });
              if (!ok) return run(original, v); // 取消确认 → 回到编辑画面，保留刚才输入的内容
              try {
                if (isNew) {
                  await api('/api/entries', { method: 'POST', body: v });
                  toast('> 已新增记录');
                } else {
                  const patch = Object.fromEntries(changed.map(f => [f, v[f]]));
                  await api(`/api/entries/${entry.id}`, { method: 'PUT', body: { ...patch, expectedUpdatedAt: entry.updatedAt } });
                  state.revealed.delete(entry.id);
                  toast('> 修改已保存');
                }
                loadEntries();
              } catch (ex) {
                toast(ex.message, true);
                if (ex.status === 409) loadEntries(); else run(original, v);
              }
            },
          },
        ],
      });
    };

    if (isNew) return run({ platform: state.platform || '', site: '', url: '', account: '', password: '', notes: '' });
    fetchPassword(entry.id)
      .then(password => run({ platform: entry.platform, site: entry.site, url: entry.url, account: entry.account, password, notes: entry.notes }))
      .catch(ex => toast(ex.message, true));
  }
  $('addBtn').addEventListener('click', () => editDialog(null));

  async function deleteDialog(entry) {
    const ok = await confirmBox({
      title: '确认删除？',
      html: `<div class="callout danger">将删除「<b>${esc([entry.platform, entry.site].filter(Boolean).join(' / '))}</b>」${entry.account ? `（账号 <span class="mono">${esc(entry.account)}</span>）` : ''}。<br>删除会记入修改记录，Owner 之后可以还原。</div>`,
      okLabel: '确认删除', danger: true,
    });
    if (!ok) return;
    try {
      await api(`/api/entries/${entry.id}`, { method: 'DELETE' });
      toast('> 已删除');
      loadEntries();
    } catch (ex) { toast(ex.message, true); }
  }

  // ------------------------------------------------------------ 02 修改记录

  async function loadChanges() {
    const f = state.changeEntry;
    $('changesHint').textContent = f ? `只显示「${f.label}」的修改记录。` : '所有新增、修改、删除、还原都会记录在这里。';
    $('clearEntryFilter').hidden = !f;
    try {
      const { changes } = await api('/api/changes' + (f ? `?entry=${f.id}` : ''));
      const owner = state.me.role === 'owner';
      $('changeRows').innerHTML = changes.length ? changes.map(c => `
        <tr data-id="${c.id}">
          <td class="mono dim">#${c.id}</td>
          <td class="mono nowrap">${time(c.at)}</td>
          <td class="mono strong">${esc(c.actor)}</td>
          <td><span class="act ${c.action}">${ACTION[c.action] || c.action}</span>${c.restoredFrom ? ` <span class="dim">← #${c.restoredFrom}</span>` : ''}</td>
          <td class="strong">${esc(c.label)}</td>
          <td>${c.fields.map(f => `<span class="chip${f === 'password' ? ' pw-chip' : ''}">${LABEL[f] || f}</span>`).join('') || '<span class="na">—</span>'}</td>
          <td class="actions">${owner ? `<button class="mini" data-act="detail">详情</button><button class="mini" data-act="restore">还原到此修改前</button>` : ''}</td>
        </tr>`).join('')
        : `<tr><td colspan="7" class="empty">还没有修改记录</td></tr>`;
    } catch (ex) { toast(ex.message, true); }
  }
  $('clearEntryFilter').addEventListener('click', () => { state.changeEntry = null; loadChanges(); });

  function detailTable(d, { revealPw = false } = {}) {
    const fields = ['platform', 'site', 'url', 'account', 'password', 'notes'];
    const val = (obj, f) => {
      if (!obj) return '<span class="na">（不存在）</span>';
      const v = obj[f];
      if (!v) return '<span class="na">（空）</span>';
      if (f === 'password') return `<span class="mono">${revealPw ? esc(v) : '••••••••'}</span>`;
      return esc(v);
    };
    return `<table class="diff"><thead><tr><th>字段</th><th>修改前</th><th>修改后</th></tr></thead><tbody>${
      fields.map(f => `<tr class="${d.fields.includes(f) ? 'changed' : ''}"><th>${LABEL[f]}</th><td>${val(d.before, f)}</td><td>${val(d.after, f)}</td></tr>`).join('')
    }</tbody></table>`;
  }

  async function detailDialog(id) {
    const d = await api(`/api/changes/${id}`);
    let reveal = false;
    const body = document.createElement('div');
    const draw = () => {
      body.innerHTML = `
        <div class="dim">#${d.id} · ${time(d.at)} · <b>${esc(d.actor)}</b> ${ACTION[d.action]}了「${esc(d.label)}」。底色标示的是有变动的字段。</div>
        ${detailTable(d, { revealPw: reveal })}`;
    };
    draw();
    openModal({
      title: `修改记录 #${d.id}`, body, wide: true,
      actions: [
        { label: '显示 / 隐藏密码', cls: 'btn-ghost', onClick: () => { reveal = !reveal; draw(); } },
        { label: '还原到此修改前', cls: 'btn-primary', onClick: () => restoreDialog(d) },
        { label: '关闭', cls: 'btn-ghost', onClick: () => closeModal(true) },
      ],
    });
  }

  async function restoreDialog(d) {
    const what = d.before
      ? `把「<b>${esc(d.label)}</b>」的内容还原成 #${d.id} 这笔修改<b>之前</b>的样子。`
      : `#${d.id} 是新增记录，还原会把「<b>${esc(d.label)}</b>」<b>删除</b>。`;
    const ok = await confirmBox({
      title: '确认还原？',
      html: `<div class="callout">${what}<br>还原本身也会记入修改记录，之后仍可再还原回来。</div>
             ${d.before ? detailTable({ ...d, after: d.before, before: d.after, fields: d.fields }).replace('<th>修改前</th><th>修改后</th>', '<th>此修改后</th><th>还原成</th>') : ''}`,
      okLabel: '确认还原',
    });
    if (!ok) return;
    try {
      await api(`/api/changes/${d.id}/restore`, { method: 'POST' });
      toast('> 已还原');
      loadChanges();
    } catch (ex) { toast(ex.message, true); }
  }

  $('changeRows').addEventListener('click', async e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = Number(btn.closest('tr').dataset.id);
    try {
      if (btn.dataset.act === 'detail') await detailDialog(id);
      if (btn.dataset.act === 'restore') await restoreDialog(await api(`/api/changes/${id}`));
    } catch (ex) { toast(ex.message, true); }
  });

  // ------------------------------------------------------------ 03 成员管理

  async function loadUsers() {
    try {
      const { users } = await api('/api/users');
      $('userRows').innerHTML = users.map(u => `
        <tr data-id="${u.id}" data-name="${esc(u.username)}" data-role="${u.role}" data-disabled="${u.disabled ? 1 : 0}">
          <td class="mono strong">${esc(u.username)}${u.username === state.me.username ? ' <span class="dim">（你）</span>' : ''}</td>
          <td><span class="role ${u.role}">${u.role === 'owner' ? 'OWNER' : '成员'}</span></td>
          <td>${u.disabled ? '<span class="state-off">已停用</span>' : '<span class="state-on">启用</span>'}${u.mustChange ? ' <span class="dim">· 待改密码</span>' : ''}</td>
          <td class="dim nowrap">${time(u.createdAt)}<br>${esc(u.createdBy || '')}</td>
          <td class="dim nowrap">${time(u.lastLoginAt)}</td>
          <td class="actions">
            <button class="mini" data-act="reset">重设密码</button>
            <button class="mini" data-act="role">${u.role === 'owner' ? '改为成员' : '设为 Owner'}</button>
            <button class="mini ${u.disabled ? '' : 'danger'}" data-act="toggle">${u.disabled ? '启用' : '停用'}</button>
          </td>
        </tr>`).join('');
    } catch (ex) { toast(ex.message, true); }
  }

  $('addUserForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    const body = { username: f.username.value.trim(), password: f.password.value, role: f.role.value };
    const ok = await confirmBox({
      title: '确认新增成员？',
      html: `<div class="callout">新增账号 <b class="mono">${esc(body.username)}</b>（${body.role === 'owner' ? 'Owner' : '成员'}）。<br>请把初始密码私下交给对方，对方第一次登录时必须自己改密码。</div>`,
      okLabel: '确认新增',
    });
    if (!ok) return;
    try {
      await api('/api/users', { method: 'POST', body });
      f.reset();
      toast('> 已新增成员');
      loadUsers();
    } catch (ex) { toast(ex.message, true); }
  });

  $('userRows').addEventListener('click', async e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const tr = btn.closest('tr');
    const id = Number(tr.dataset.id), name = tr.dataset.name;
    try {
      if (btn.dataset.act === 'reset') {
        const body = document.createElement('div');
        body.innerHTML = `<div class="callout">重设 <b class="mono">${esc(name)}</b> 的登录密码。对方会被立即登出，下次登录须自己再改一次密码。</div>
          <label class="field"><span class="t-eyebrow">新的初始密码（至少 8 个字符）</span><input id="rpNew" type="text" autocomplete="off"></label>
          <div class="form-error" id="rpErr" hidden></div>`;
        openModal({
          title: '重设密码', body,
          actions: [
            { label: '取消', cls: 'btn-ghost', onClick: () => closeModal(true) },
            { label: '确认重设', cls: 'btn-primary', onClick: async () => {
              try {
                await api(`/api/users/${id}`, { method: 'PATCH', body: { password: $('rpNew').value } });
                closeModal(true); toast('> 已重设密码'); loadUsers();
              } catch (ex) { $('rpErr').textContent = ex.message; $('rpErr').hidden = false; }
            } },
          ],
        });
      }
      if (btn.dataset.act === 'role') {
        const toOwner = tr.dataset.role !== 'owner';
        if (!await confirmBox({ title: '确认修改权限？', html: `<div class="callout">把 <b class="mono">${esc(name)}</b> ${toOwner ? '设为 <b>Owner</b>（可还原修改、管理成员）' : '改为<b>成员</b>'}。</div>` })) return;
        await api(`/api/users/${id}`, { method: 'PATCH', body: { role: toOwner ? 'owner' : 'member' } });
        toast('> 权限已更新'); loadUsers();
      }
      if (btn.dataset.act === 'toggle') {
        const disable = tr.dataset.disabled !== '1';
        if (!await confirmBox({
          title: disable ? '确认停用？' : '确认启用？',
          html: `<div class="callout ${disable ? 'danger' : ''}">${disable ? '停用' : '启用'}账号 <b class="mono">${esc(name)}</b>。${disable ? '对方会被立即登出，无法再登录。' : ''}</div>`,
          okLabel: disable ? '确认停用' : '确认启用', danger: disable,
        })) return;
        await api(`/api/users/${id}`, { method: 'PATCH', body: { disabled: disable } });
        toast(disable ? '> 已停用' : '> 已启用'); loadUsers();
      }
    } catch (ex) { toast(ex.message, true); }
  });

  // ------------------------------------------------------------ 启动

  api('/api/me').then(enter).catch(() => showLogin());
})();
