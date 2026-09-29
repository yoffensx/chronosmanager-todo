-- 0007_columns_kind_ready.sql — домен: kind 'ready' — очередь диспетчера (ADR-0006,
-- модель Hermes todo→ready→running→done). To Do — ожидание родителей (fan-in),
-- Ready — готово к запуску: диспетчер атомарно забирает задачи именно отсюда.
-- Расстановка задач (факты dependency_ids) в SQL не выражается — её выполняет
-- ChronosTaskStore при открытии БД (_normalize_lifecycle_placement).

-- Сеем Ready сразу после To Do в каждой доске, где его ещё нет: всё, что стоит
-- правее To Do, сдвигается на +1, Ready занимает освободившуюся позицию To Do + 1.
UPDATE columns SET position = position + 1
WHERE NOT EXISTS (
    SELECT 1 FROM columns r WHERE r.board_id = columns.board_id AND r.kind = 'ready'
  )
  AND position > COALESCE(
    (SELECT MIN(c.position) FROM columns c
     WHERE c.board_id = columns.board_id AND c.kind = 'todo'), -1
  );

INSERT INTO columns (id, board_id, name, position, kind)
SELECT lower(hex(randomblob(16))), b.id, 'Ready',
       COALESCE(
         (SELECT MIN(c.position) + 1 FROM columns c WHERE c.board_id = b.id AND c.kind = 'todo'),
         (SELECT COALESCE(MAX(c2.position), -1) + 1 FROM columns c2 WHERE c2.board_id = b.id),
         0
       ),
       'ready'
FROM boards b
WHERE NOT EXISTS (
    SELECT 1 FROM columns c WHERE c.board_id = b.id AND c.kind = 'ready'
  );
