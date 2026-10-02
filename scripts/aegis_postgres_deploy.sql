-- ==============================================================================
-- Chronosmanager PostgreSQL SSOT Schema for Aegis Platform
-- Compatibility: Vanilla PostgreSQL 14+, PostgreSQL 17 (argus-postgres), Supabase
-- Features:
--   1. Full Schema Parity (boards, columns, tasks, labels, subtasks, calendars, templates)
--   2. Native PostgreSQL LISTEN/NOTIFY Realtime Channel ('chronos_events')
--   3. Supabase Realtime Publication ('supabase_realtime')
--   4. Bidirectional Subtask sync ('done' <-> 'completed')
--   5. Standalone Auth Shim for raw PostgreSQL instances without Supabase Auth
-- ==============================================================================

-- 0. Расширения
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Слой совместимости с auth для чистого PostgreSQL (если не под Supabase)
CREATE SCHEMA IF NOT EXISTS auth;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables 
    WHERE table_schema = 'auth' AND table_name = 'users'
  ) THEN
    CREATE TABLE auth.users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email TEXT UNIQUE,
      created_at TIMESTAMPTZ DEFAULT now()
    );
    -- Дефолтный сервисный пользователь платформы Aegis
    INSERT INTO auth.users (id, email)
    VALUES ('00000000-0000-0000-0000-000000000001', 'aegis-platform@system.local')
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;

-- Функция auth.uid() для чистого PostgreSQL (возвращает app.current_user_id или сервисный UUID)
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS UUID AS $$
BEGIN
  RETURN COALESCE(
    NULLIF(current_setting('app.current_user_id', true), '')::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid
  );
EXCEPTION WHEN OTHERS THEN
  RETURN '00000000-0000-0000-0000-000000000001'::uuid;
END;
$$ LANGUAGE plpgsql STABLE;

-- 2. Таблицы ядра

-- Доски (boards)
CREATE TABLE IF NOT EXISTS boards (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  name        TEXT NOT NULL,
  color       TEXT NOT NULL DEFAULT '#4f46e5',
  position    INTEGER NOT NULL DEFAULT 0,
  group_name  TEXT,
  archived_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Колонки (columns)
CREATE TABLE IF NOT EXISTS columns (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  board_id   UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  position   INTEGER NOT NULL DEFAULT 0,
  wip_limit  INTEGER DEFAULT 0,
  kind       TEXT
);

-- Задачи (tasks)
CREATE TABLE IF NOT EXISTS tasks (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  board_id            UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  column_id           UUID NOT NULL REFERENCES columns(id) ON DELETE CASCADE,
  title               TEXT NOT NULL,
  description         TEXT NOT NULL DEFAULT '',
  priority            TEXT NOT NULL DEFAULT 'medium',
  due_date            TIMESTAMPTZ,
  due_end             TIMESTAMPTZ,
  has_due_time        BOOLEAN NOT NULL DEFAULT false,
  position            INTEGER NOT NULL DEFAULT 0,
  focus_seconds       INTEGER NOT NULL DEFAULT 0,
  recurrence          TEXT NOT NULL DEFAULT 'none',
  recurrence_days     JSONB NOT NULL DEFAULT '[]'::jsonb,
  recurrence_interval INTEGER NOT NULL DEFAULT 1,
  recurrence_end      TIMESTAMPTZ,
  recurrence_count    INTEGER,
  dependency_ids      JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at        TIMESTAMPTZ,
  archived_at         TIMESTAMPTZ,
  deleted_at          TIMESTAMPTZ,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Метки (labels)
CREATE TABLE IF NOT EXISTS labels (
  id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id  UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  board_id TEXT NOT NULL DEFAULT 'global',
  name     TEXT NOT NULL,
  color    TEXT NOT NULL
);

-- M2M связи задач и меток (task_labels)
CREATE TABLE IF NOT EXISTS task_labels (
  task_id  UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  label_id UUID NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, label_id)
);

-- Подзадачи (subtasks)
CREATE TABLE IF NOT EXISTS subtasks (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id   UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  task_id   UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  title     TEXT NOT NULL,
  done      BOOLEAN NOT NULL DEFAULT false,
  completed BOOLEAN NOT NULL DEFAULT false,
  position  INTEGER NOT NULL DEFAULT 0,
  due_date  TIMESTAMPTZ
);

-- Календари (calendars)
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

-- События календарей (calendar_events)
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

-- Шаблоны (templates)
CREATE TABLE IF NOT EXISTS templates (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('task', 'board')),
  payload    JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Индексы
CREATE INDEX IF NOT EXISTS idx_columns_board ON columns(board_id);
CREATE INDEX IF NOT EXISTS idx_tasks_board ON tasks(board_id);
CREATE INDEX IF NOT EXISTS idx_tasks_column ON tasks(column_id);
CREATE INDEX IF NOT EXISTS idx_tasks_deleted ON tasks(deleted_at);
CREATE INDEX IF NOT EXISTS idx_subtasks_task ON subtasks(task_id);
CREATE INDEX IF NOT EXISTS idx_calendars_user ON calendars(user_id);
CREATE INDEX IF NOT EXISTS idx_calendar_events_cal ON calendar_events(calendar_id);
CREATE INDEX IF NOT EXISTS idx_calendar_events_start ON calendar_events(start);

-- 4. Триггеры обновления updated_at
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_boards_updated_at ON boards;
CREATE TRIGGER set_boards_updated_at BEFORE UPDATE ON boards FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS set_tasks_updated_at ON tasks;
CREATE TRIGGER set_tasks_updated_at BEFORE UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS set_calendars_updated_at ON calendars;
CREATE TRIGGER set_calendars_updated_at BEFORE UPDATE ON calendars FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS set_calendar_events_updated_at ON calendar_events;
CREATE TRIGGER set_calendar_events_updated_at BEFORE UPDATE ON calendar_events FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 5. Двусторонний триггер синхронизации subtasks (done <-> completed)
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

-- 6. RPC для атомарной связки меток
CREATE OR REPLACE FUNCTION sync_task_labels(p_task_id UUID, p_label_ids UUID[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tasks WHERE id = p_task_id AND user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Not authorized to modify this task';
  END IF;

  DELETE FROM task_labels WHERE task_id = p_task_id;
  
  IF array_length(p_label_ids, 1) > 0 THEN
    INSERT INTO task_labels (task_id, label_id)
    SELECT p_task_id, unnest(p_label_ids);
  END IF;
END;
$$;

-- 7. Нативный Realtime Pub/Sub через LISTEN/NOTIFY для Linux-демонов Aegis
CREATE OR REPLACE FUNCTION chronos_notify_trigger()
RETURNS TRIGGER AS $$
DECLARE
  payload JSONB;
  rec_id UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    rec_id := OLD.id;
    payload := jsonb_build_object(
      'table', TG_TABLE_NAME,
      'action', TG_OP,
      'id', rec_id,
      'old', to_jsonb(OLD)
    );
  ELSE
    rec_id := NEW.id;
    payload := jsonb_build_object(
      'table', TG_TABLE_NAME,
      'action', TG_OP,
      'id', rec_id,
      'record', to_jsonb(NEW)
    );
  END IF;

  PERFORM pg_notify('chronos_events', payload::text);
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_chronos_notify_boards ON boards;
CREATE TRIGGER trg_chronos_notify_boards
AFTER INSERT OR UPDATE OR DELETE ON boards
FOR EACH ROW EXECUTE FUNCTION chronos_notify_trigger();

DROP TRIGGER IF EXISTS trg_chronos_notify_columns ON columns;
CREATE TRIGGER trg_chronos_notify_columns
AFTER INSERT OR UPDATE OR DELETE ON columns
FOR EACH ROW EXECUTE FUNCTION chronos_notify_trigger();

DROP TRIGGER IF EXISTS trg_chronos_notify_tasks ON tasks;
CREATE TRIGGER trg_chronos_notify_tasks
AFTER INSERT OR UPDATE OR DELETE ON tasks
FOR EACH ROW EXECUTE FUNCTION chronos_notify_trigger();

DROP TRIGGER IF EXISTS trg_chronos_notify_subtasks ON subtasks;
CREATE TRIGGER trg_chronos_notify_subtasks
AFTER INSERT OR UPDATE OR DELETE ON subtasks
FOR EACH ROW EXECUTE FUNCTION chronos_notify_trigger();

-- 8. Row Level Security (RLS)
ALTER TABLE boards ENABLE ROW LEVEL SECURITY;
ALTER TABLE columns ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE subtasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendars ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE templates ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  DROP POLICY IF EXISTS "rls_boards_all" ON boards;
  CREATE POLICY "rls_boards_all" ON boards FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

  DROP POLICY IF EXISTS "rls_columns_all" ON columns;
  CREATE POLICY "rls_columns_all" ON columns FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

  DROP POLICY IF EXISTS "rls_tasks_all" ON tasks;
  CREATE POLICY "rls_tasks_all" ON tasks FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

  DROP POLICY IF EXISTS "rls_labels_all" ON labels;
  CREATE POLICY "rls_labels_all" ON labels FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

  DROP POLICY IF EXISTS "rls_task_labels_all" ON task_labels;
  CREATE POLICY "rls_task_labels_all" ON task_labels FOR ALL USING (
    task_id IN (SELECT id FROM tasks WHERE user_id = auth.uid())
  );

  DROP POLICY IF EXISTS "rls_subtasks_all" ON subtasks;
  CREATE POLICY "rls_subtasks_all" ON subtasks FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

  DROP POLICY IF EXISTS "rls_calendars_all" ON calendars;
  CREATE POLICY "rls_calendars_all" ON calendars FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

  DROP POLICY IF EXISTS "rls_calendar_events_all" ON calendar_events;
  CREATE POLICY "rls_calendar_events_all" ON calendar_events FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

  DROP POLICY IF EXISTS "rls_templates_all" ON templates;
  CREATE POLICY "rls_templates_all" ON templates FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
END $$;

-- 9. Регистрация в Supabase Realtime (если поддерживается сервером)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      CREATE PUBLICATION supabase_realtime;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE boards, columns, tasks, subtasks, calendars, calendar_events, labels, task_labels, templates;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
END $$;
