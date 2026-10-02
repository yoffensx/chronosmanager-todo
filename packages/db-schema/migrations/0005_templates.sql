-- 0005: переиспользуемые шаблоны задач и досок. Payload — JSON-снимок.

CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('task', 'board')),
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT, WITHOUT ROWID;

-- Update trigger to automatically update `updated_at` column
CREATE TRIGGER IF NOT EXISTS templates_updated_at AFTER UPDATE ON templates
BEGIN
  UPDATE templates SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;
