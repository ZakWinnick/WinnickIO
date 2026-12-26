CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL DEFAULT '',
  label TEXT,
  body TEXT NOT NULL DEFAULT '',
  html TEXT NOT NULL DEFAULT '',
  photos TEXT NOT NULL DEFAULT '[]',
  clips TEXT NOT NULL DEFAULT '[]', -- Video and audio
  tags TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'published',
  crosspost TEXT NOT NULL DEFAULT '[]',
  guid TEXT,
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS posts_time ON posts (status, published_at DESC);
CREATE TABLE IF NOT EXISTS external (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  image TEXT,
  summary TEXT NOT NULL DEFAULT '',
  duration INTEGER,
  published_at TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS external_time ON external (hidden, published_at DESC);
CREATE TABLE IF NOT EXISTS crossposts (
  post_id TEXT NOT NULL,
  service TEXT NOT NULL,
  status TEXT NOT NULL,
  url TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  parts TEXT NOT NULL DEFAULT '[]', -- Threads and uploads: what has been sent so far
  PRIMARY KEY (post_id, service)
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, public_key TEXT NOT NULL, host TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tokens (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT);
