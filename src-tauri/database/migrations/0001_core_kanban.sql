-- 0001: ядро kanban — boards, columns, tasks.
-- STRICT-таблицы без rowid; FK включается на соединении:
-- sqlx-пул — `foreign_keys = ON` по умолчанию, Electron — db.pragma() в main.ts.
-- IF NOT EXISTS осознанно: Electron-раннер сойдётся на уже существующей БД (см. database/README.md).

CREATE TABLE IF NOT EXISTS boards (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  color      TEXT NOT NULL,
  position   INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS columns (
  id       TEXT PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  name     TEXT NOT NULL,
  position INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS tasks (
  id                  TEXT PRIMARY KEY,
  column_id           TEXT NOT NULL REFERENCES columns(id) ON DELETE CASCADE,
  board_id            TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  title               TEXT NOT NULL,
  description         TEXT NOT NULL DEFAULT '',
  priority            TEXT NOT NULL DEFAULT 'medium',
  due_date            TEXT,
  position            INTEGER NOT NULL,
  created_at          TEXT NOT NULL,
  completed_at        TEXT,
  has_due_time        INTEGER NOT NULL DEFAULT 0 CHECK (has_due_time IN (0, 1)),
  recurrence          TEXT NOT NULL DEFAULT 'none',
  archived_at         TEXT,
  deleted_at          TEXT,
  focus_seconds       INTEGER NOT NULL DEFAULT 0,
  due_end             TEXT,
  recurrence_days     TEXT NOT NULL DEFAULT '[]',
  recurrence_interval INTEGER NOT NULL DEFAULT 1,
  recurrence_end      TEXT,
  recurrence_count    INTEGER,
  updated_at          TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT, WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_columns_board ON columns(board_id);
CREATE INDEX IF NOT EXISTS idx_tasks_column ON tasks(column_id);
CREATE INDEX IF NOT EXISTS idx_tasks_board ON tasks(board_id);

-- Update triggers to automatically update `updated_at` column
CREATE TRIGGER IF NOT EXISTS boards_updated_at AFTER UPDATE ON boards
BEGIN
  UPDATE boards SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS tasks_updated_at AFTER UPDATE ON tasks
BEGIN
  UPDATE tasks SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;
