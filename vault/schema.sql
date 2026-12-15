-- GJ 密码库 · D1 数据表
-- 账号、密码、备注在写入前已用 AES-GCM 加密；平台 / 站点 / 网址为明文，便于列表显示。

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  pw_hash       TEXT    NOT NULL,
  pw_salt       TEXT    NOT NULL,
  role          TEXT    NOT NULL DEFAULT 'member',   -- owner | member
  disabled      INTEGER NOT NULL DEFAULT 0,
  must_change   INTEGER NOT NULL DEFAULT 1,          -- 首次登录须修改密码
  created_at    INTEGER NOT NULL,
  created_by    TEXT,
  last_login_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  key          TEXT    PRIMARY KEY,   -- u:<账号> 或 ip:<IP>
  fails        INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  updated_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS entries (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  platform       TEXT    NOT NULL,
  url            TEXT    NOT NULL DEFAULT '',
  site           TEXT    NOT NULL DEFAULT '',
  account_enc    TEXT    NOT NULL,
  password_enc   TEXT    NOT NULL,
  notes_enc      TEXT    NOT NULL,
  created_by     TEXT    NOT NULL,
  created_at     INTEGER NOT NULL,
  updated_by     TEXT    NOT NULL,
  updated_at     INTEGER NOT NULL,
  pw_updated_by  TEXT    NOT NULL,
  pw_updated_at  INTEGER NOT NULL,
  deleted        INTEGER NOT NULL DEFAULT 0
);

-- 每一次新增 / 修改 / 删除 / 还原都记一笔；before / after 为加密后的完整快照
CREATE TABLE IF NOT EXISTS changes (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id       INTEGER NOT NULL,
  action         TEXT    NOT NULL,   -- create | update | delete | restore
  actor          TEXT    NOT NULL,
  at             INTEGER NOT NULL,
  label          TEXT    NOT NULL,   -- 显示用：平台 / 站点
  fields         TEXT    NOT NULL DEFAULT '',   -- 有变动的字段，逗号分隔
  before_enc     TEXT,
  after_enc      TEXT,
  restored_from  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_changes_entry ON changes(entry_id);
