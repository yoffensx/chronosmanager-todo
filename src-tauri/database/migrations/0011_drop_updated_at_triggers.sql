-- 0011: демонтаж триггеров tasks_updated_at/boards_updated_at (миграция 0001).
-- Триггер AFTER UPDATE порождал второй UPDATE на каждую запись: позиционный
-- перенос при drag-and-drop (saveTaskPositions на K карточек) писал 2K строк,
-- а массовые батчи теряли половину выигрыша транзакции. Обязанность триггера —
-- бампать updated_at — перенесена в сами UPDATE-стейтменты (sql-common.ts,
-- electron/main.ts), где каждый UPDATE tasks/boards теперь пишет
-- updated_at = CURRENT_TIMESTAMP явно.
-- Триггеры холодных таблиц (calendars/templates, миграции 0004/0005)
-- сохранены: их UPDATE-поверхность мала, и там семантика «любая запись
-- бампает updated_at» остаётся автоматической.

DROP TRIGGER IF EXISTS tasks_updated_at;
DROP TRIGGER IF EXISTS boards_updated_at;
