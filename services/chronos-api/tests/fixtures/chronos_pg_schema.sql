-- Test fixture: snapshot of ops-meta/config/db/schemas/16_chronos.sql
-- (chronos schema, ADR-0011). CI applies it to a disposable PostgreSQL service;
-- keep in sync when the source schema changes.

-- Test-only stubs: roles and the audit contour referenced by the source schema.
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'chronos_app') THEN
    CREATE ROLE chronos_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'viewer') THEN
    CREATE ROLE viewer NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'grafana_app') THEN
    CREATE ROLE grafana_app NOLOGIN;
  END IF;
END
$roles$;

CREATE SCHEMA IF NOT EXISTS maintenance;
CREATE OR REPLACE FUNCTION maintenance.fn_track_row_history() RETURNS trigger AS $audit$
BEGIN
  RETURN NEW;
END;
$audit$ LANGUAGE plpgsql;
-- ┌────────────────────────────────────────────────────────────────────────────┐
-- │  16_chronos.sql — chronosmanager: канбан-задачи платформы (ADR-0011)       │
-- │                                                                            │
-- │  Единый SSOT задач Aegis: доски/колонки/карточки для людей и агентов.      │
-- │  Схема — PG-паритет SQLite-канона chronosmanager                          │
-- │  (packages/db-schema/migrations, ADR-0008 chronosmanager).                 │
-- │                                                                            │
-- │  Zero-Trust: роль-владелец chronos_app (\getenv CHRONOS_DB_PASSWORD,       │
-- │  DDL 00_roles); read-only — viewer. Аудит — maintenance.fn_track_row_history│
-- │  (actor из app.actor GUC). Публикация событий в шину — НЕ отсюда:          │
-- │  chronos-api пишет в public.outbox_events (13_outbox.sql);                 │
-- │  supabase-вариант (RLS/auth-шим/realtime) живёт в репо chronosmanager      │
-- │  (scripts/aegis_postgres_deploy.sql) и сюда не сливается.                  │
-- └────────────────────────────────────────────────────────────────────────────┘

CREATE SCHEMA IF NOT EXISTS chronos;

-- ── 1. Доски ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS chronos.boards (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  color       TEXT,
  position    INTEGER NOT NULL DEFAULT 0,
  group_name  TEXT,
  is_active   BOOLEAN NOT NULL DEFAULT FALSE,
  archived_at TIMESTAMPTZ,
  created_by  TEXT NOT NULL DEFAULT 'system',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── 2. Колонки (kind-роли — канон ADR-0006 chronosmanager) ──────────────────
CREATE TABLE IF NOT EXISTS chronos.columns (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id   UUID NOT NULL REFERENCES chronos.boards(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  kind       TEXT CHECK (kind IN ('todo','ready','in_progress','blocked','done')),
  wip_limit  INTEGER NOT NULL DEFAULT 0,
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_columns_board ON chronos.columns(board_id, position);
-- Soft-delete parity with the SQLite store (boards/columns): store filters deleted_at.
ALTER TABLE chronos.boards  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE chronos.boards  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE chronos.columns ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

-- ── 3. Карточки (задачи) ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS chronos.cards (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id       UUID NOT NULL REFERENCES chronos.boards(id),
  column_id      UUID NOT NULL REFERENCES chronos.columns(id),
  title          TEXT NOT NULL,
  description    TEXT,
  priority       TEXT NOT NULL DEFAULT 'medium'
                 CHECK (priority IN ('low','medium','high','urgent')),
  due_at         TIMESTAMPTZ,
  position       INTEGER NOT NULL DEFAULT 0,
  -- Интеграция с платформой: ссылка на EventEnvelope.aggregate_id
  -- (recon:target:<id>, attack:vuln:<id>, bot:run:<id>, git:sha, ...)
  aggregate_ref  TEXT,
  -- SLA-контур (chronos.sla_breached.v1, cron-проверка chronos-api)
  sla_due_at     TIMESTAMPTZ,
  snooze_until   TIMESTAMPTZ,
  focus_seconds  INTEGER NOT NULL DEFAULT 0,
  recurrence     TEXT,
  dependency_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- Тип изменения и структурная спецификация карточки (ADR-0037): type
  -- объявляет профиль квоты TALOS diff_budget (feat/refactor/migration/...).
  spec           JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by     TEXT NOT NULL DEFAULT 'system',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at   TIMESTAMPTZ,
  archived_at    TIMESTAMPTZ,
  deleted_at     TIMESTAMPTZ
);
-- Идемпотентная миграция для уже существующих баз: spec добавлен в ADR-0037,
-- а схема применяется повторно при каждом bootstrap.
ALTER TABLE chronos.cards ADD COLUMN IF NOT EXISTS spec JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_cards_board_column ON chronos.cards(board_id, column_id, position);
CREATE INDEX IF NOT EXISTS idx_cards_aggregate    ON chronos.cards(aggregate_ref);
CREATE INDEX IF NOT EXISTS idx_cards_sla_due      ON chronos.cards(sla_due_at) WHERE sla_due_at IS NOT NULL AND completed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_cards_deleted_at   ON chronos.cards(deleted_at, position);

-- ── 4. Метки и связь M2M ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS chronos.labels (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  color      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chronos.card_labels (
  card_id  UUID NOT NULL REFERENCES chronos.cards(id) ON DELETE CASCADE,
  label_id UUID NOT NULL REFERENCES chronos.labels(id) ON DELETE CASCADE,
  PRIMARY KEY (card_id, label_id)
);

-- ── 5. Чек-листы (подзадачи) ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS chronos.subtasks (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id    UUID NOT NULL REFERENCES chronos.cards(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  done       BOOLEAN NOT NULL DEFAULT FALSE,
  due_at     TIMESTAMPTZ,
  position   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_subtasks_card ON chronos.subtasks(card_id, position);

-- ── 6. Календари и события ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS chronos.calendars (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'local',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chronos.calendar_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  calendar_id  UUID NOT NULL REFERENCES chronos.calendars(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  starts_at    TIMESTAMPTZ NOT NULL,
  ends_at      TIMESTAMPTZ,
  all_day      BOOLEAN NOT NULL DEFAULT FALSE,
  external_ref TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_calendar_events_window ON chronos.calendar_events(calendar_id, starts_at);

-- ── 7. Шаблоны карточек ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS chronos.templates (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  payload    JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── 8. updated_at: SQL-триггер (PG-стор сам держит бамп) ────────────────────
CREATE OR REPLACE FUNCTION chronos.fn_touch_row() RETURNS trigger AS $TOUCH$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$TOUCH$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_chronos_boards_touch   ON chronos.boards;
CREATE TRIGGER trg_chronos_boards_touch   BEFORE UPDATE ON chronos.boards   FOR EACH ROW EXECUTE FUNCTION chronos.fn_touch_row();
DROP TRIGGER IF EXISTS trg_chronos_columns_touch  ON chronos.columns;
CREATE TRIGGER trg_chronos_columns_touch  BEFORE UPDATE ON chronos.columns  FOR EACH ROW EXECUTE FUNCTION chronos.fn_touch_row();
DROP TRIGGER IF EXISTS trg_chronos_cards_touch    ON chronos.cards;
CREATE TRIGGER trg_chronos_cards_touch    BEFORE UPDATE ON chronos.cards    FOR EACH ROW EXECUTE FUNCTION chronos.fn_touch_row();
DROP TRIGGER IF EXISTS trg_chronos_labels_touch   ON chronos.labels;
CREATE TRIGGER trg_chronos_labels_touch   BEFORE UPDATE ON chronos.labels   FOR EACH ROW EXECUTE FUNCTION chronos.fn_touch_row();
DROP TRIGGER IF EXISTS trg_chronos_calendars_touch ON chronos.calendars;
CREATE TRIGGER trg_chronos_calendars_touch BEFORE UPDATE ON chronos.calendars FOR EACH ROW EXECUTE FUNCTION chronos.fn_touch_row();
DROP TRIGGER IF EXISTS trg_chronos_calendar_events_touch ON chronos.calendar_events;
CREATE TRIGGER trg_chronos_calendar_events_touch BEFORE UPDATE ON chronos.calendar_events FOR EACH ROW EXECUTE FUNCTION chronos.fn_touch_row();
DROP TRIGGER IF EXISTS trg_chronos_templates_touch ON chronos.templates;
CREATE TRIGGER trg_chronos_templates_touch BEFORE UPDATE ON chronos.templates FOR EACH ROW EXECUTE FUNCTION chronos.fn_touch_row();

-- ── 9. Аудит: time-travel через maintenance.fn_track_row_history ────────────
DROP TRIGGER IF EXISTS trg_audit_chronos_boards   ON chronos.boards;
CREATE TRIGGER trg_audit_chronos_boards   AFTER INSERT OR UPDATE OR DELETE ON chronos.boards   FOR EACH ROW EXECUTE FUNCTION maintenance.fn_track_row_history();
DROP TRIGGER IF EXISTS trg_audit_chronos_columns  ON chronos.columns;
CREATE TRIGGER trg_audit_chronos_columns  AFTER INSERT OR UPDATE OR DELETE ON chronos.columns  FOR EACH ROW EXECUTE FUNCTION maintenance.fn_track_row_history();
DROP TRIGGER IF EXISTS trg_audit_chronos_cards    ON chronos.cards;
CREATE TRIGGER trg_audit_chronos_cards    AFTER INSERT OR UPDATE OR DELETE ON chronos.cards    FOR EACH ROW EXECUTE FUNCTION maintenance.fn_track_row_history();
DROP TRIGGER IF EXISTS trg_audit_chronos_labels   ON chronos.labels;
CREATE TRIGGER trg_audit_chronos_labels   AFTER INSERT OR UPDATE OR DELETE ON chronos.labels   FOR EACH ROW EXECUTE FUNCTION maintenance.fn_track_row_history();
DROP TRIGGER IF EXISTS trg_audit_chronos_subtasks ON chronos.subtasks;
CREATE TRIGGER trg_audit_chronos_subtasks AFTER INSERT OR UPDATE OR DELETE ON chronos.subtasks FOR EACH ROW EXECUTE FUNCTION maintenance.fn_track_row_history();

-- ── 10. Zero-Trust: права ────────────────────────────────────────────────────
-- chronos_app — владелец домена (роль создаётся в 00_roles_and_extensions.sql);
-- viewer — read-only (дашборды/аудит); grafana — метрики SQL-дашбордов.
GRANT USAGE ON SCHEMA chronos TO chronos_app, viewer, grafana_app;
GRANT CREATE ON SCHEMA chronos TO chronos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA chronos TO chronos_app;
GRANT SELECT ON ALL TABLES IN SCHEMA chronos TO viewer, grafana_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA chronos GRANT ALL ON TABLES TO chronos_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA chronos GRANT SELECT ON TABLES TO viewer, grafana_app;



