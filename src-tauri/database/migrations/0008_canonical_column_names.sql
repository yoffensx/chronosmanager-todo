-- 0008_canonical_column_names.sql — домен: канонические английские имена дефолтных
-- kind-колонок (ADR-0006). Семантика колонки закреплена в kind; отображаемое имя
-- дефолтной колонки приводится к английскому канону независимо от локали, создавшей
-- доску. Переименовываются только известные localized-дефолты (словари миграции 0006
-- и GUI-локалей); пользовательские кастомные имена не трогаются.

UPDATE columns SET name = 'To Do'
WHERE kind = 'todo' AND name IN (
  'Todo', 'Triage', 'Ready',
  'К выполнению', 'Por hacer', 'Zu erledigen', 'À faire', 'Do zrobienia'
);

UPDATE columns SET name = 'Ready'
WHERE kind = 'ready' AND name IN (
  'К запуску', 'Listo', 'Bereit', 'Prêt', 'Gotowe'
);

UPDATE columns SET name = 'In Progress'
WHERE kind = 'in_progress' AND name IN (
  'Doing', 'Review',
  'В работе', 'En curso', 'In Arbeit', 'En cours', 'W trakcie'
);

UPDATE columns SET name = 'Blocked'
WHERE kind = 'blocked' AND name IN (
  'Заблокировано', 'Bloqueado', 'Blockiert', 'Bloqué', 'Zablokowane'
);

UPDATE columns SET name = 'Done'
WHERE kind = 'done' AND name IN (
  'Готово', 'Hecho', 'Erledigt', 'Terminé', 'Zrobione'
);
