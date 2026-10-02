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
- Паритет раннеров (Rust/Node/Python) — `tools/schema-check.py` (DX, в `pnpm test`).

## Supabase (managed-вариант)

- `supabase/migrations/` — миграции облачной схемы; `supabase/config.toml` —
  конфиг проекта с entrypoint'ами на `services/edge-*` (ADR-0012).
  Деплой — Supabase CLI (`supabase db push`, `supabase functions deploy`).

## Бэкапы локальной SQLite

- `../backup/backup.py` — JSON-снапшот + копия `todo.db` в `<repo>/backups/`.
