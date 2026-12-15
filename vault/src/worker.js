/**
 * GJ 密码库 · Cloudflare Worker 后端
 *
 * - 登录在服务器端验证；登录密码用 PBKDF2-SHA256 加盐哈希保存
 * - 后台的账号 / 密码 / 备注用 AES-GCM 加密后存进 D1，金钥只在 VAULT_KEY 机密设定里
 * - 每次新增 / 修改 / 删除 / 还原都写进 changes，Owner 可以挑任一笔还原到修改前
 */

const SESSION_COOKIE = 'gjv_session';
const SESSION_TTL = 8 * 3600;          // 登录有效 8 小时
const PBKDF2_ITER = 100000;            // Workers 允许的上限
const LOCK_USER = { fails: 5, secs: 15 * 60 };
const LOCK_IP = { fails: 20, secs: 15 * 60 };
const FIELDS = ['platform', 'url', 'site', 'account', 'password', 'notes'];
const FIELD_LIMIT = { platform: 100, url: 500, site: 100, account: 200, password: 500, notes: 2000 };

const te = new TextEncoder();
const td = new TextDecoder();
const now = () => Math.floor(Date.now() / 1000);

// ---------------------------------------------------------------- 工具函数

function b64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
function unb64(s) {
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}
function safeEqual(a, b) {
  const x = te.encode(a), y = te.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}
async function sha256(s) {
  return b64(await crypto.subtle.digest('SHA-256', te.encode(s)));
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

// ---------------------------------------------------------------- 密码哈希

async function hashPassword(password, saltB64) {
  const salt = saltB64 ? unb64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITER }, key, 256);
  return { hash: b64(bits), salt: b64(salt) };
}

// ---------------------------------------------------------------- 加密

let cachedKey = null, cachedKeyRaw = null;
async function aesKey(env) {
  if (!env.VAULT_KEY) throw new HttpError(500, '服务器尚未设定 VAULT_KEY');
  if (cachedKey && cachedKeyRaw === env.VAULT_KEY) return cachedKey;
  const raw = unb64(env.VAULT_KEY);
  if (raw.length !== 32) throw new HttpError(500, 'VAULT_KEY 必须是 32 字节的 base64');
  cachedKey = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  cachedKeyRaw = env.VAULT_KEY;
  return cachedKey;
}
async function encrypt(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), te.encode(text ?? ''));
  return b64(iv) + '.' + b64(ct);
}
async function decrypt(env, blob) {
  if (!blob) return '';
  const [iv, ct] = blob.split('.');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await aesKey(env), unb64(ct));
  return td.decode(pt);
}

// ---------------------------------------------------------------- 登录与会话

function getCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}
function sessionCookie(token, maxAge) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

async function currentUser(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.username, u.role, u.disabled, u.must_change, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?`
  ).bind(await sha256(token)).first();
  if (!row || row.disabled || row.expires_at < now()) return null;
  return row;
}

async function createSession(env, userId) {
  const token = b64(crypto.getRandomValues(new Uint8Array(32))).replace(/[+/=]/g, c => ({ '+': '-', '/': '_', '=': '' }[c]));
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()),
    env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256(token), userId, now() + SESSION_TTL),
    env.DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(now(), userId),
  ]);
  return token;
}

async function checkLock(env, key) {
  const row = await env.DB.prepare('SELECT locked_until FROM login_attempts WHERE key = ?').bind(key).first();
  return row && row.locked_until > now() ? row.locked_until : 0;
}
async function recordFail(env, key, rule) {
  const row = await env.DB.prepare('SELECT fails, updated_at FROM login_attempts WHERE key = ?').bind(key).first();
  // 超过锁定时间没有再失败，就重新计数
  const fails = row && row.updated_at > now() - rule.secs ? row.fails + 1 : 1;
  const lockedUntil = fails >= rule.fails ? now() + rule.secs : 0;
  await env.DB.prepare(
    `INSERT INTO login_attempts (key, fails, locked_until, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET fails = excluded.fails, locked_until = excluded.locked_until, updated_at = excluded.updated_at`
  ).bind(key, lockedUntil ? 0 : fails, lockedUntil, now()).run();
}
async function clearFails(env, key) {
  await env.DB.prepare('DELETE FROM login_attempts WHERE key = ?').bind(key).run();
}

async function login(request, env) {
  const body = await readJson(request);
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  if (!username || !password) throw new HttpError(400, '请输入账号和密码');

  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const uKey = 'u:' + username.toLowerCase(), ipKey = 'ip:' + ip;
  const locked = Math.max(await checkLock(env, uKey), await checkLock(env, ipKey));
  if (locked) {
    throw new HttpError(429, `尝试次数过多，请 ${Math.ceil((locked - now()) / 60)} 分钟后再试`);
  }

  let user = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();

  // 第一次使用：数据库还没有任何账号时，用 OWNER_INIT_PASSWORD 建立初始 Owner
  if (!user) {
    const count = (await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first()).n;
    const ownerName = env.OWNER_USERNAME || 'DSGadmin';
    if (count === 0 && env.OWNER_INIT_PASSWORD && username.toLowerCase() === ownerName.toLowerCase()
        && safeEqual(password, env.OWNER_INIT_PASSWORD)) {
      const { hash, salt } = await hashPassword(password);
      await env.DB.prepare(
        `INSERT INTO users (username, pw_hash, pw_salt, role, must_change, created_at, created_by)
         VALUES (?, ?, ?, 'owner', 1, ?, 'system')`
      ).bind(ownerName, hash, salt, now()).run();
      user = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(ownerName).first();
    }
  }

  let ok = false;
  if (user) {
    const { hash } = await hashPassword(password, user.pw_salt);
    ok = safeEqual(hash, user.pw_hash);
  } else {
    await hashPassword(password); // 账号不存在也花同样时间，避免被猜出哪些账号存在
  }
  if (!ok || user.disabled) {
    await recordFail(env, uKey, LOCK_USER);
    await recordFail(env, ipKey, LOCK_IP);
    throw new HttpError(401, user && user.disabled && ok ? '此账号已停用' : '账号或密码错误');
  }

  await clearFails(env, uKey);
  const token = await createSession(env, user.id);
  return json(
    { username: user.username, role: user.role, mustChange: !!user.must_change },
    200,
    { 'Set-Cookie': sessionCookie(token, SESSION_TTL) }
  );
}

async function logout(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) });
}

function checkNewPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw new HttpError(400, '登录密码至少 8 个字符');
  if (pw.length > 200) throw new HttpError(400, '登录密码太长');
}

async function changeOwnPassword(request, env, me) {
  const body = await readJson(request);
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(me.id).first();
  const { hash } = await hashPassword(String(body.oldPassword || ''), user.pw_salt);
  if (!safeEqual(hash, user.pw_hash)) throw new HttpError(400, '原密码不正确');
  checkNewPassword(body.newPassword);
  if (body.newPassword === body.oldPassword) throw new HttpError(400, '新密码不能和原密码相同');
  const next = await hashPassword(body.newPassword);
  const token = getCookie(request, SESSION_COOKIE);
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET pw_hash = ?, pw_salt = ?, must_change = 0 WHERE id = ?').bind(next.hash, next.salt, me.id),
    // 其他装置上的登录全部登出，只保留当前这一个
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').bind(me.id, await sha256(token)),
  ]);
  return json({ ok: true });
}

// ---------------------------------------------------------------- 密码记录

function cleanEntry(body, { partial = false } = {}) {
  const out = {};
  for (const f of FIELDS) {
    if (body[f] === undefined) {
      if (!partial) out[f] = '';
      continue;
    }
    const v = String(body[f]);
    const val = f === 'password' ? v : v.trim();
    if (val.length > FIELD_LIMIT[f]) throw new HttpError(400, `「${FIELD_LABEL[f]}」太长`);
    out[f] = val;
  }
  if (!partial || out.platform !== undefined) {
    if (!out.platform) throw new HttpError(400, '「平台」不能为空');
  }
  if (out.url && !/^https?:\/\//i.test(out.url)) throw new HttpError(400, '「后台网址」需以 http:// 或 https:// 开头');
  return out;
}
const FIELD_LABEL = { platform: '平台', url: '后台网址', site: '站点', account: '账号', password: '密码', notes: '备注' };

async function snapshot(env, row) {
  return {
    platform: row.platform,
    url: row.url,
    site: row.site,
    account: await decrypt(env, row.account_enc),
    password: await decrypt(env, row.password_enc),
    notes: await decrypt(env, row.notes_enc),
  };
}
const label = e => [e.platform, e.site].filter(Boolean).join(' / ');
const diffFields = (a, b) => FIELDS.filter(f => (a ? a[f] : '') !== (b ? b[f] : ''));

async function getEntryRow(env, id) {
  const row = await env.DB.prepare('SELECT * FROM entries WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, '找不到这笔记录');
  return row;
}

async function listEntries(env) {
  const { results } = await env.DB.prepare(
    'SELECT * FROM entries WHERE deleted = 0 ORDER BY platform COLLATE NOCASE, site COLLATE NOCASE, id'
  ).all();
  const list = [];
  for (const r of results) {
    list.push({
      id: r.id, platform: r.platform, url: r.url, site: r.site,
      account: await decrypt(env, r.account_enc),
      notes: await decrypt(env, r.notes_enc),
      hasPassword: !!(await decrypt(env, r.password_enc)),
      createdBy: r.created_by, createdAt: r.created_at,
      updatedBy: r.updated_by, updatedAt: r.updated_at,
      pwUpdatedBy: r.pw_updated_by, pwUpdatedAt: r.pw_updated_at,
    });
  }
  return json({ entries: list });
}

async function getPassword(env, id) {
  const row = await getEntryRow(env, id);
  if (row.deleted) throw new HttpError(404, '这笔记录已被删除');
  return json({ password: await decrypt(env, row.password_enc) });
}

async function writeChange(env, { entryId, action, actor, before, after, restoredFrom = null }) {
  return env.DB.prepare(
    `INSERT INTO changes (entry_id, action, actor, at, label, fields, before_enc, after_enc, restored_from)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    entryId, action, actor, now(),
    label(after || before),
    diffFields(before, after).join(','),
    before ? await encrypt(env, JSON.stringify(before)) : null,
    after ? await encrypt(env, JSON.stringify(after)) : null,
    restoredFrom
  );
}

async function saveEntryState(env, row, state, actor, { deleted = 0 } = {}) {
  const pwChanged = !row || (await decrypt(env, row.password_enc)) !== state.password;
  return env.DB.prepare(
    `UPDATE entries SET platform = ?, url = ?, site = ?, account_enc = ?, password_enc = ?, notes_enc = ?,
            updated_by = ?, updated_at = ?,
            pw_updated_by = CASE WHEN ? THEN ? ELSE pw_updated_by END,
            pw_updated_at = CASE WHEN ? THEN ? ELSE pw_updated_at END,
            deleted = ?
      WHERE id = ?`
  ).bind(
    state.platform, state.url, state.site,
    await encrypt(env, state.account), await encrypt(env, state.password), await encrypt(env, state.notes),
    actor, now(),
    pwChanged ? 1 : 0, actor, pwChanged ? 1 : 0, now(),
    deleted, row.id
  );
}

async function createEntry(request, env, me) {
  const e = cleanEntry(await readJson(request));
  const t = now();
  const res = await env.DB.prepare(
    `INSERT INTO entries (platform, url, site, account_enc, password_enc, notes_enc,
                          created_by, created_at, updated_by, updated_at, pw_updated_by, pw_updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    e.platform, e.url, e.site,
    await encrypt(env, e.account), await encrypt(env, e.password), await encrypt(env, e.notes),
    me.username, t, me.username, t, me.username, t
  ).run();
  const id = res.meta.last_row_id;
  await (await writeChange(env, { entryId: id, action: 'create', actor: me.username, before: null, after: e })).run();
  return json({ id }, 201);
}

async function updateEntry(request, env, me, id) {
  const body = await readJson(request);
  const row = await getEntryRow(env, id);
  if (row.deleted) throw new HttpError(404, '这笔记录已被删除');
  // 打开编辑后，如果别人先改了，就拒绝，避免覆盖别人的修改
  if (body.expectedUpdatedAt && Number(body.expectedUpdatedAt) !== row.updated_at) {
    throw new HttpError(409, `这笔记录刚被 ${row.updated_by} 修改过，请重新整理后再编辑`);
  }
  const before = await snapshot(env, row);
  const patch = cleanEntry(body, { partial: true });
  const after = { ...before, ...patch };
  if (!diffFields(before, after).length) return json({ ok: true, unchanged: true });
  await env.DB.batch([
    await saveEntryState(env, row, after, me.username),
    await writeChange(env, { entryId: id, action: 'update', actor: me.username, before, after }),
  ]);
  return json({ ok: true });
}

async function deleteEntry(env, me, id) {
  const row = await getEntryRow(env, id);
  if (row.deleted) throw new HttpError(404, '这笔记录已被删除');
  const before = await snapshot(env, row);
  await env.DB.batch([
    env.DB.prepare('UPDATE entries SET deleted = 1, updated_by = ?, updated_at = ? WHERE id = ?').bind(me.username, now(), id),
    await writeChange(env, { entryId: id, action: 'delete', actor: me.username, before, after: null }),
  ]);
  return json({ ok: true });
}

// ---------------------------------------------------------------- 修改记录与还原

async function listChanges(env, url) {
  const entryId = url.searchParams.get('entry');
  const limit = Math.min(Number(url.searchParams.get('limit')) || 300, 1000);
  const stmt = entryId
    ? env.DB.prepare('SELECT id, entry_id, action, actor, at, label, fields, restored_from FROM changes WHERE entry_id = ? ORDER BY id DESC LIMIT ?').bind(Number(entryId), limit)
    : env.DB.prepare('SELECT id, entry_id, action, actor, at, label, fields, restored_from FROM changes ORDER BY id DESC LIMIT ?').bind(limit);
  const { results } = await stmt.all();
  return json({
    changes: results.map(c => ({
      id: c.id, entryId: c.entry_id, action: c.action, actor: c.actor, at: c.at,
      label: c.label, fields: c.fields ? c.fields.split(',') : [], restoredFrom: c.restored_from,
    })),
  });
}

async function changeDetail(env, id) {
  const c = await env.DB.prepare('SELECT * FROM changes WHERE id = ?').bind(id).first();
  if (!c) throw new HttpError(404, '找不到这笔修改记录');
  return json({
    id: c.id, entryId: c.entry_id, action: c.action, actor: c.actor, at: c.at, label: c.label,
    fields: c.fields ? c.fields.split(',') : [],
    before: c.before_enc ? JSON.parse(await decrypt(env, c.before_enc)) : null,
    after: c.after_enc ? JSON.parse(await decrypt(env, c.after_enc)) : null,
  });
}

// 还原成「这笔修改发生之前」的样子
async function restoreChange(env, me, id) {
  const c = await env.DB.prepare('SELECT * FROM changes WHERE id = ?').bind(id).first();
  if (!c) throw new HttpError(404, '找不到这笔修改记录');
  const row = await getEntryRow(env, c.entry_id);
  const current = row.deleted ? null : await snapshot(env, row);
  const target = c.before_enc ? JSON.parse(await decrypt(env, c.before_enc)) : null; // null = 新增前，即不存在

  if (!current && !target) throw new HttpError(400, '这笔记录目前已经是删除状态，不需要还原');
  if (current && target && !diffFields(current, target).length) {
    throw new HttpError(400, '目前内容已经和修改前一样，不需要还原');
  }

  const stmts = [];
  if (target) {
    stmts.push(await saveEntryState(env, row, target, me.username, { deleted: 0 }));
  } else {
    stmts.push(env.DB.prepare('UPDATE entries SET deleted = 1, updated_by = ?, updated_at = ? WHERE id = ?').bind(me.username, now(), row.id));
  }
  stmts.push(await writeChange(env, { entryId: row.id, action: 'restore', actor: me.username, before: current, after: target, restoredFrom: c.id }));
  await env.DB.batch(stmts);
  return json({ ok: true });
}

// ---------------------------------------------------------------- 成员管理（Owner）

async function listUsers(env) {
  const { results } = await env.DB.prepare(
    'SELECT id, username, role, disabled, must_change, created_at, created_by, last_login_at FROM users ORDER BY role DESC, username COLLATE NOCASE'
  ).all();
  return json({
    users: results.map(u => ({
      id: u.id, username: u.username, role: u.role, disabled: !!u.disabled, mustChange: !!u.must_change,
      createdAt: u.created_at, createdBy: u.created_by, lastLoginAt: u.last_login_at,
    })),
  });
}

async function createUser(request, env, me) {
  const body = await readJson(request);
  const username = String(body.username || '').trim();
  if (!/^[A-Za-z0-9_.\-]{3,32}$/.test(username)) throw new HttpError(400, '账号只能用英文、数字、_ . -，长度 3–32');
  checkNewPassword(body.password);
  const role = body.role === 'owner' ? 'owner' : 'member';
  const exists = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first();
  if (exists) throw new HttpError(400, '这个账号已经存在');
  const { hash, salt } = await hashPassword(body.password);
  await env.DB.prepare(
    `INSERT INTO users (username, pw_hash, pw_salt, role, must_change, created_at, created_by) VALUES (?, ?, ?, ?, 1, ?, ?)`
  ).bind(username, hash, salt, role, now(), me.username).run();
  return json({ ok: true }, 201);
}

async function updateUser(request, env, me, id) {
  const body = await readJson(request);
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!user) throw new HttpError(404, '找不到这个账号');

  const ownersLeft = async () =>
    (await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND disabled = 0 AND id != ?").bind(id).first()).n;

  const stmts = [];
  if (body.disabled !== undefined) {
    const disabled = body.disabled ? 1 : 0;
    if (disabled && user.id === me.id) throw new HttpError(400, '不能停用自己的账号');
    if (disabled && user.role === 'owner' && (await ownersLeft()) === 0) throw new HttpError(400, '至少要保留一个启用中的 Owner');
    stmts.push(env.DB.prepare('UPDATE users SET disabled = ? WHERE id = ?').bind(disabled, id));
    if (disabled) stmts.push(env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id));
  }
  if (body.role !== undefined) {
    const role = body.role === 'owner' ? 'owner' : 'member';
    if (role === 'member' && user.role === 'owner') {
      if (user.id === me.id) throw new HttpError(400, '不能取消自己的 Owner 权限');
      if ((await ownersLeft()) === 0) throw new HttpError(400, '至少要保留一个启用中的 Owner');
    }
    stmts.push(env.DB.prepare('UPDATE users SET role = ? WHERE id = ?').bind(role, id));
  }
  if (body.password !== undefined) {
    checkNewPassword(body.password);
    const { hash, salt } = await hashPassword(body.password);
    // 重设后对方下次登录须自己再改一次密码，并踢掉对方现有的登录
    stmts.push(env.DB.prepare('UPDATE users SET pw_hash = ?, pw_salt = ?, must_change = 1 WHERE id = ?').bind(hash, salt, id));
    stmts.push(env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id));
  }
  if (!stmts.length) throw new HttpError(400, '没有要修改的内容');
  await env.DB.batch(stmts);
  return json({ ok: true });
}

// ---------------------------------------------------------------- 路由

async function readJson(request) {
  try { return await request.json(); } catch { throw new HttpError(400, '请求格式错误'); }
}

async function handleApi(request, env, url) {
  const { pathname } = url;
  const method = request.method;

  // 防跨站请求：所有修改类请求都必须带自订标头，且来源必须是本站
  if (method !== 'GET') {
    if (request.headers.get('X-GJV') !== '1') throw new HttpError(403, '请求被拒绝');
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) throw new HttpError(403, '请求来源不正确');
  }

  if (pathname === '/api/login' && method === 'POST') return login(request, env);
  if (pathname === '/api/logout' && method === 'POST') return logout(request, env);

  const me = await currentUser(request, env);
  if (!me) throw new HttpError(401, '请先登录');

  if (pathname === '/api/me' && method === 'GET') {
    return json({ username: me.username, role: me.role, mustChange: !!me.must_change });
  }
  if (pathname === '/api/me/password' && method === 'POST') return changeOwnPassword(request, env, me);

  // 首次登录须先改密码，其他功能一律不开放
  if (me.must_change) throw new HttpError(403, '请先修改登录密码');

  let m;
  if (pathname === '/api/entries' && method === 'GET') return listEntries(env);
  if (pathname === '/api/entries' && method === 'POST') return createEntry(request, env, me);
  if ((m = pathname.match(/^\/api\/entries\/(\d+)\/password$/)) && method === 'GET') return getPassword(env, Number(m[1]));
  if ((m = pathname.match(/^\/api\/entries\/(\d+)$/))) {
    if (method === 'PUT') return updateEntry(request, env, me, Number(m[1]));
    if (method === 'DELETE') return deleteEntry(env, me, Number(m[1]));
  }
  if (pathname === '/api/changes' && method === 'GET') return listChanges(env, url);

  // 以下仅 Owner
  const ownerOnly = () => { if (me.role !== 'owner') throw new HttpError(403, '只有 Owner 可以执行此操作'); };
  if ((m = pathname.match(/^\/api\/changes\/(\d+)$/)) && method === 'GET') { ownerOnly(); return changeDetail(env, Number(m[1])); }
  if ((m = pathname.match(/^\/api\/changes\/(\d+)\/restore$/)) && method === 'POST') { ownerOnly(); return restoreChange(env, me, Number(m[1])); }
  if (pathname === '/api/users' && method === 'GET') { ownerOnly(); return listUsers(env); }
  if (pathname === '/api/users' && method === 'POST') { ownerOnly(); return createUser(request, env, me); }
  if ((m = pathname.match(/^\/api\/users\/(\d+)$/)) && method === 'PATCH') { ownerOnly(); return updateUser(request, env, me, Number(m[1])); }

  throw new HttpError(404, '找不到这个接口');
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let res;
    if (url.pathname.startsWith('/api/')) {
      try {
        res = await handleApi(request, env, url);
      } catch (err) {
        if (err instanceof HttpError) res = json({ error: err.message }, err.status);
        else {
          console.error(err);
          res = json({ error: '服务器错误，请稍后再试' }, 500);
        }
      }
    } else {
      res = new Response('Not Found', { status: 404 });
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
    return out;
  },
};
