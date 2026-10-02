-- 0003: чеклисты задач — subtasks.

CREATE TABLE IF NOT EXISTS subtasks (
  id       TEXT PRIMARY KEY,
  task_id  TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  title    TEXT NOT NULL,
  done     INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  position INTEGER NOT NULL,
  due_date TEXT
) STRICT, WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_subtasks_task ON subtasks(task_id);
