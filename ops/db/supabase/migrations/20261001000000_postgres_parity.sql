-- 20261001000000_postgres_parity.sql
-- Полный паритет схемы PostgreSQL со SQLite и TypeScript-моделью Chronosmanager + Realtime + Triggers

-- 1. Колонки: добавление kind (роли kanban-жизненного цикла) и wip_limit
ALTER TABLE columns ADD COLUMN IF NOT EXISTS kind TEXT;
ALTER TABLE columns ADD COLUMN IF NOT EXISTS wip_limit INTEGER DEFAULT 0;

-- Бэкфилл kind по именам колонок
UPDATE columns SET kind = 'todo'
WHERE kind IS NULL AND name IN (
  'To Do', 'Todo', 'Triage', 'Ready',
  'К выполнению', 'Por hacer', 'Zu erledigen', 'À faire', 'Do zrobienia'
);

UPDATE columns SET kind = 'in_progress'
WHERE kind IS NULL AND name IN (
  'In Progress', 'Doing', 'Review',
  'В работе', 'En curso', 'In Arbeit', 'En cours', 'W trakcie'
);

UPDATE columns SET kind = 'blocked'
WHERE kind IS NULL AND name IN (
  'Blocked', 'Заблокировано', 'Bloqueado', 'Blockiert', 'Bloqué', 'Zablokowane'
);

UPDATE columns SET kind = 'done'
WHERE kind IS NULL AND name IN (
  'Done', 'Готово', 'Hecho', 'Erledigt', 'Terminé', 'Zrobione'
);

-- Инференс done для колонок с завершёнными задачами
UPDATE columns SET kind = 'done'
WHERE kind IS NULL AND id IN (
  SELECT DISTINCT column_id FROM tasks WHERE completed_at IS NOT NULL
);

-- 2. Задачи: добавление dependency_ids (DAG зависимостей задач)
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS dependency_ids JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 3. Подзадачи: синхронизация полей done и completed (двусторонний триггер)
ALTER TABLE subtasks ADD COLUMN IF NOT EXISTS completed BOOLEAN DEFAULT false;
UPDATE subtasks SET completed = done WHERE completed IS NULL OR completed <> done;

CREATE OR REPLACE FUNCTION sync_subtask_completed()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.completed IS NOT NULL AND (OLD IS NULL OR OLD.completed IS NULL OR NEW.completed <> OLD.completed) THEN
    NEW.done = NEW.completed;
  ELSIF NEW.done IS NOT NULL AND (OLD IS NULL OR OLD.done IS NULL OR NEW.done <> OLD.done) THEN
    NEW.completed = NEW.done;
  ELSIF NEW.completed IS NOT NULL AND NEW.done IS NULL THEN
    NEW.done = NEW.completed;
  ELSIF NEW.done IS NOT NULL AND NEW.completed IS NULL THEN
    NEW.completed = NEW.done;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sync_subtask_completed ON subtasks;
CREATE TRIGGER trg_sync_subtask_completed
BEFORE INSERT OR UPDATE ON subtasks
FOR EACH ROW EXECUTE FUNCTION sync_subtask_completed();

-- 4. Календари и события (миграция из локального aux store в PostgreSQL)
CREATE TABLE IF NOT EXISTS calendars (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  name               TEXT NOT NULL,
  color              TEXT NOT NULL DEFAULT '#6366f1',
  source             TEXT NOT NULL DEFAULT 'ics-url',
  url                TEXT,
  google_calendar_id TEXT,
  last_synced_at     TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS calendar_events (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  calendar_id UUID REFERENCES calendars(id) ON DELETE CASCADE,
  uid         TEXT NOT NULL,
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  start       TIMESTAMPTZ NOT NULL,
  "end"       TIMESTAMPTZ,
  all_day     BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Индексы календарей
CREATE INDEX IF NOT EXISTS idx_calendars_user ON calendars(user_id);
CREATE INDEX IF NOT EXISTS idx_calendar_events_user ON calendar_events(user_id);
CREATE INDEX IF NOT EXISTS idx_calendar_events_cal ON calendar_events(calendar_id);
CREATE INDEX IF NOT EXISTS idx_calendar_events_start ON calendar_events(start);

-- RLS для календарей и событий
ALTER TABLE calendars ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own calendars" ON calendars FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can insert own calendars" ON calendars FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update own calendars" ON calendars FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can delete own calendars" ON calendars FOR DELETE USING (auth.uid() = user_id);

CREATE POLICY "Users can view own calendar_events" ON calendar_events FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can insert own calendar_events" ON calendar_events FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update own calendar_events" ON calendar_events FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can delete own calendar_events" ON calendar_events FOR DELETE USING (auth.uid() = user_id);

-- Триггеры updated_at
CREATE TRIGGER set_calendars_updated_at BEFORE UPDATE ON calendars FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER set_calendar_events_updated_at BEFORE UPDATE ON calendar_events FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 5. Расширение публикации Realtime для всех таблиц
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE calendars, calendar_events, labels, task_labels, templates;
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END IF;
END $$;
