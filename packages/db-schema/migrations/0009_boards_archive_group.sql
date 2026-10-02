-- 0009: архив и группы досок — таб АКТИВ/АРХИВ и кластеризация в сайдбаре.
-- Обе колонки nullable: NULL = активная доска без группы.
-- Аддитивные ALTER: на fresh-БД 0001 создаёт boards без них, здесь дополняем;
-- на legacy-БД (до миграций) sql-common.ensureAdditiveColumns сойдётся на
-- duplicate column и тихо пропустит — см. комментарий там.

ALTER TABLE boards ADD COLUMN archived_at TEXT;
ALTER TABLE boards ADD COLUMN group_name TEXT;
