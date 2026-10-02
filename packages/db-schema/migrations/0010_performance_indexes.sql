-- 0010: индексы под горячие запросы полного снапшота (gui/shared/storage/sql-common.ts,
-- LOAD_QUERIES) и каскадов FK. До этой миграции ORDER BY position на boards/columns/
-- tasks/subtasks шёл через temp-B-tree, а DELETE FROM labels (каскад) сканировал
-- task_labels целиком. Составной (deleted_at, position) покрывает и живой срез
-- (WHERE deleted_at IS NULL ORDER BY position), и корзину (deleted_at IS NOT NULL).
-- IF NOT EXISTS — см. правило 4 в database/README.md.

CREATE INDEX IF NOT EXISTS idx_tasks_deleted_position ON tasks(deleted_at, position);
CREATE INDEX IF NOT EXISTS idx_boards_position ON boards(position);
CREATE INDEX IF NOT EXISTS idx_columns_position ON columns(position);
CREATE INDEX IF NOT EXISTS idx_subtasks_position ON subtasks(position);
CREATE INDEX IF NOT EXISTS idx_task_labels_label_id ON task_labels(label_id);
