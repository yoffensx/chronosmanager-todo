-- Архив и группы досок (таб АКТИВ/АРХИВ, кластеризация в сайдбаре Chronos).
-- Аддитивные nullable-колонки: NULL = активная доска без группы.
-- GUI (supabase-sync.ts) читает их толерантно: отсутствие колонок в старых
-- инсталляциях даёт null, а не падение load().

ALTER TABLE boards ADD COLUMN IF NOT EXISTS group_name TEXT;
ALTER TABLE boards ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_boards_user_position ON boards(user_id, position);
