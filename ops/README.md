# ops/ — операционные артефакты (ADR-0012)

Не код бандла и не DX-утилита: ручной/пайплайн-прогон оператором.

## Standalone PostgreSQL (Aegis Platform)

- `aegis_postgres.sql` — идемпотентная PG-схема (auth-шим, RLS, NOTIFY-триггеры,
  publication supabase_realtime):
  `psql "$DATABASE_URL" -f ops/db/aegis_postgres.sql`
- `deploy_postgres.py` — CLI-раннер накатки (psycopg/psql):
  `python ops/db/deploy_postgres.py --url postgresql://...`

## Миграции Chronos (SQLite/PG-контур)

- `migrate.py` — status / verify / apply против `todo.db` (sqlx-совместимые
  SHA-384-чексуммы); SSOT миграций и реестр — `packages/db-schema/`
  (`migrations/` + `manifest.json`).

## DX и сверка схемы (ops/tools)

- `ops/tools/schema-check.py` — кросс-раннерный паритет SSOT (Rust / Node / Python), входит в `pnpm test`.
- `ops/tools/generate-sql-whitelist.py` — кодогенерация и валидация (`--check`) SQL-whitelist манифеста для D1 / Guard, входит в `pnpm test`.

## Supabase (managed-вариант)

- `supabase/migrations/` — миграции облачной схемы; `supabase/config.toml` —
  конфиг проекта с entrypoint'ами на `services/edge-*` (ADR-0012).
  Деплой — Supabase CLI (`supabase db push`, `supabase functions deploy`).

## Бэкапы локальной SQLite

- `backup/backup.py` — JSON-снапшот + копия `todo.db` в `<repo>/backups/`.
