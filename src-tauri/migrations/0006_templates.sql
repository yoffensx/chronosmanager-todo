-- Reusable templates for tasks and boards. Payload is a JSON snapshot.
CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('task', 'board')),
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);
