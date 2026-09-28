-- 0006_columns_kind_blocked.sql — домен: kind-роли колонок + Blocked в составе досок (ADR-0006).
-- Семантика колонки закрепляется полем kind (todo | in_progress | blocked | done,
-- NULL — custom-колонка пользователя); имя остаётся отображаемым и локализуемым.
-- Все контракты агентов резолвят колонку по kind, fallback — по имени.

ALTER TABLE columns ADD COLUMN kind TEXT;

-- Бэкфилл по дефолтным именам GUI (6 локалей, i18n colTodo/colDoing/colDone)
-- и историческим именам agent-слоя / старого markdown-канбана TALOS.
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

-- Инференс done: колонка, в которой есть завершённая задача (детерминированный факт).
UPDATE columns SET kind = 'done'
WHERE kind IS NULL AND id IN (
  SELECT DISTINCT column_id FROM tasks WHERE completed_at IS NOT NULL
);

-- Сеем Blocked перед Done в каждой доске, где его ещё нет: Done сдвигается на +1,
-- Blocked занимает его прежнюю позицию (после сдвига это MIN(done) - 1).
UPDATE columns SET position = position + 1
WHERE kind = 'done'
  AND NOT EXISTS (
    SELECT 1 FROM columns b
    WHERE b.board_id = columns.board_id AND b.kind = 'blocked'
  );

INSERT INTO columns (id, board_id, name, position, kind)
SELECT lower(hex(randomblob(16))), b.id, 'Blocked',
       COALESCE(
         (SELECT MIN(c.position) - 1 FROM columns c
          WHERE c.board_id = b.id AND c.kind = 'done'),
         (SELECT COALESCE(MAX(c2.position), -1) + 1 FROM columns c2
          WHERE c2.board_id = b.id),
         0
       ),
       'blocked'
FROM boards b
WHERE NOT EXISTS (
  SELECT 1 FROM columns c3 WHERE c3.board_id = b.id AND c3.kind = 'blocked'
)
AND NOT EXISTS (
  SELECT 1 FROM columns c4 WHERE c4.board_id = b.id AND lower(c4.name) = 'blocked'
);
