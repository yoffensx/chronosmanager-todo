-- D1 mirror schema (mirror of Supabase `public` tables).
-- SQLite types: TEXT for uuid/timestamp/text, INTEGER for int/bool.
-- This database is a READ-ONLY backup mirror; the app always writes to Supabase.

CREATE TABLE IF NOT EXISTS boards (
  id         TEXT PRIMARY KEY,
  name       TEXT,
  color      TEXT,
  position   INTEGER,
  user_id    TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS columns (
  id       TEXT PRIMARY KEY,
  name     TEXT,
  board_id TEXT,
  position INTEGER,
  user_id  TEXT
);

CREATE TABLE IF NOT EXISTS labels (
  id       TEXT PRIMARY KEY,
  name     TEXT,
  color    TEXT,
  board_id TEXT,
  user_id  TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
  id            TEXT PRIMARY KEY,
  title         TEXT,
  description   TEXT,
  column_id     TEXT,
  board_id      TEXT,
  user_id       TEXT,
  due_date      TEXT,
  due_end       TEXT,
  has_due_time  INTEGER,
  priority      TEXT,
  position      INTEGER,
  recurrence    TEXT,
  focus_seconds INTEGER,
  completed_at  TEXT,
  deleted_at    TEXT,
  archived_at   TEXT,
  created_at    TEXT,
  updated_at    TEXT
);

CREATE TABLE IF NOT EXISTS subtasks (
  id        TEXT PRIMARY KEY,
  title     TEXT,
  task_id   TEXT,
  position  INTEGER,
  completed INTEGER,
  user_id   TEXT
);

CREATE TABLE IF NOT EXISTS task_labels (
  task_id  TEXT,
  label_id TEXT,
  PRIMARY KEY (task_id, label_id)
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id           TEXT PRIMARY KEY,
  user_id      TEXT,
  token_prefix TEXT,
  token_hash   TEXT,
  name         TEXT,
  last_used_at TEXT,
  created_at   TEXT
);

-- Bookkeeping: records each mirror run.
CREATE TABLE IF NOT EXISTS mirror_meta (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  last_run_at   TEXT,
  last_status   TEXT,
  rows_by_table TEXT
);

-- Helpful indexes for reading the mirror.
CREATE INDEX IF NOT EXISTS idx_tasks_user   ON tasks (user_id);
CREATE INDEX IF NOT EXISTS idx_tasks_board  ON tasks (board_id);
CREATE INDEX IF NOT EXISTS idx_tasks_column ON tasks (column_id);
CREATE INDEX IF NOT EXISTS idx_columns_board ON columns (board_id);
CREATE INDEX IF NOT EXISTS idx_subtasks_task ON subtasks (task_id);
