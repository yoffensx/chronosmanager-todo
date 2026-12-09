-- 0015: одно живое имя доски = одна доска.
-- Дубли среди НЕархивных досок ломали резолв по имени (MCP выбирал доску
-- без ORDER BY, см. SqliteBoardOperations.resolve_board_id), из-за чего
-- задачи могли уйти не на ту доску.
-- Дубли не удаляются: они архивируются (обратимо, задачи остаются на месте).
-- Приоритет выживания: активная доска, затем доска с большим числом задач,
-- затем более старая (created_at, id) — детерминированно.
UPDATE boards
SET archived_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE archived_at IS NULL
  AND id NOT IN (
    SELECT id FROM (
      SELECT b.id,
             ROW_NUMBER() OVER (
               PARTITION BY b.name
               ORDER BY b.is_active DESC,
                        (SELECT COUNT(*) FROM tasks t WHERE t.board_id = b.id) DESC,
                        b.created_at ASC,
                        b.id ASC
             ) AS rn
      FROM boards b
      WHERE b.archived_at IS NULL
    ) ranked
    WHERE ranked.rn = 1
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_boards_name_live
  ON boards(name) WHERE archived_at IS NULL;
