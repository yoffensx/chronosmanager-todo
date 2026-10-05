-- 0012: маркер активной рабочей доски (is_active) для авто-роутинга задач и фокуса агентов.
-- 0 = обычная доска, 1 = активная доска (максимум одна активная доска в системе).

ALTER TABLE boards ADD COLUMN is_active INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS idx_boards_single_active ON boards(is_active) WHERE is_active = 1;
