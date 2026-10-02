# ADR-0012 — ликвидация корневых дыр: edge→services, ops/, gui→0, vite-корень в apps/desktop

**Принцип (фиксируем в ADR):** корень репо = только категории ADR-0008 (apps/services/packages/tools) + `ops/` + проектные конфиги. Доменных папок на корне нет. `supabase/functions` — единственное реальное нарушение (long-running HTTP = services); native-слой остаётся внутри `apps/<name>/`. Решение «вижу весь бэкенд» — `docs/BACKEND.md`, не папка.

## Фаза 0 — ADR-0012 + индексы
1. `docs/adr/0012-root-taxonomy-ops-and-edge.md`: правила (корень, edge=services, native внутри apps, ops/ для операционки), таблица переносов, ссылка на ADR-0008.
2. `docs/BACKEND.md`: MCP stdio → `apps/chronos-mcp`; HTTP-фасад → `services/chronos-api`; Edge Functions → `services/edge-*`; native → `apps/desktop/src-tauri`; сторы → `packages/chronos-store` (py) / `packages/storage` (ts); миграции SSOT → `packages/db-schema`; операционка → `ops/`.
3. AGENTS.md §2 — целевое дерево; CHANGELOG [Unreleased] — строка о рестракчеринге.

## Фаза 1 — supabase/ → services/edge-* + ops/db/supabase
1. `git mv supabase/functions/agent-api services/edge-agent-api` (index.ts + manifest.ts едут вместе), `ai-breakdown → services/edge-ai-breakdown`, `cloudflare-d1-proxy → services/edge-cloudflare-d1-proxy`.
2. `git mv supabase/migrations ops/db/supabase/migrations`; `git mv supabase/config.toml ops/db/supabase/config.toml` — дописать `[functions.<name>] entrypoint = "../../services/edge-<name>/index.ts"` (пути от нового места конфига); `git rm supabase/biome.json`, каталог supabase/ исчезает.
3. Biome-исключение Deno-кода: корневой `biome.json` + `"files": {"includes": ["**", "!**/services/edge-*/**"]}` — хук `lint_file.py` сам скиппит («path excluded»), механика подтверждена разведкой (строки 104–107). Проверка: stage edge-файла → хук печатает skip.
4. Доки: `docs/STORAGE.md` (каталог supabase/ → services/edge-*), README (если упоминает), CHANGELOG-строки об облаке (исторические — не трогаем).
5. Гейты: `pnpm typecheck && pnpm test` (vite-билд edge не трогает — вне бандла). Коммит `edge: supabase functions → services/edge-*; ops/db/supabase (ADR-0012)`.

## Фаза 2 — scripts/ → ops/db/
1. `git mv scripts/aegis_postgres_deploy.sql ops/db/aegis_postgres.sql`; `git mv scripts/deploy_postgres.py ops/db/deploy_postgres.py`; rmdir scripts/.
2. `ops/db/README.md` — операторская точка входа: накат standalone PG, migrate, supabase-миграции.
3. `docs/POSTGRESQL.md` — пути на `ops/db/...` (2 строки). Коммит.

## Фаза 3 — tools/db-migrate → ops/db/migrate + manifest.json SSOT (Фаза 5 плана)
1. Сгенерировать `packages/db-schema/manifest.json`: `[{version, file, description, sha384}]` — описания из electron/main.ts (синхронны db.rs), хеши — sqlx-SHA-384 (как в db-migrate).
2. `git mv tools/db-migrate.py ops/db/migrate.py` — пути (REPO = parents[2]), описания/верификация из manifest.json; `tools/` остаётся DX-only: `schema-check.py`.
3. `tools/schema-check.py` — новый чек: manifest ↔ файлы (описания, хеши, нумерация); `packages/chronos-store/chronos_store/chronos_sqlite.py` — кортеж MIGRATIONS читает manifest.json (zero-dep JSON; резолвер уже ходит в db-schema).
4. Доки: AGENTS.md:60 (tools/ = schema-check; ops/db/migrate), ROADMAP:53. Гейты + `TEST_PG_DSN`-прогон pg-тестов. Коммит.

## Фаза 4 — ликвидация gui/ (распределение без нового пакета, разведка циклов учтена)
Куда едут 15 файлов (финально, по потребителям и без циклов):
- **packages/core**: `snapshot-diff.ts`, `dates.ts` (date-fns — pure), `theme-prefs.ts` (pure-часть theme: `getStoredLocale`, `LocaleKey`, `getStoredTrashRetentionDays`), `uid.ts` (из utils).
- **packages/store** (их ест стор; в ui был бы цикл): `src/lib/errors.ts`, `src/lib/undo-history.ts`, `src/lib/undo-actions.ts` (импорт `@/shared/store/undo-wrap` станет внутренним), `src/lib/google.ts`, `src/lib/ics.ts`, `src/lib/secure-store.ts`.
- **packages/ui**: `src/hooks/hotkeys.tsx`, `src/hooks/use-is-touch.ts`, `src/components/undo.tsx`, `src/components/notifications.ts` (dynamic tauri-импорты сохраняются), `src/theme.tsx` (react-часть theme: SettingsProvider/useSettings — тянет theme-prefs из core), `src/lib/utils.ts` (`cn` + re-export `uid` из core).
- **packages/features/settings/lib/api-tokens.ts** (единственный потребитель settings; импорт auth — settings→auth легален).
- **apps/desktop/src/electron.d.ts** (ambient-тип; tsconfig include → `["apps","packages","tests","vite-env.d.ts"]`).
Механика: `git mv` каждого файла; перезапись импортов `@/shared/lib/<x>` → package-пути (sed по таблице; ~46 файлов на utils, ~15 на theme/undo); `i18n.ts` отвязать от react-части theme (оставить pure-import из core); алиасы `@/shared/lib/*` и `@` удалить из vite/vitest/tsconfig; удалить gui/ целиком; `tests/ui/helpers.tsx` + 4 теста — правки импортов. Гейты: typecheck, node 5+45, vitest 73, `pnpm build`. Коммит `gui: ликвидация — распределение по core/ui/store/features (ADR-0012)`.

## Фаза 5 — vite-корень → apps/desktop (утверждено включить)
1. `git mv index.html apps/desktop/index.html` (entry → `/src/main.tsx`); `git mv vite.config.ts apps/desktop/vite.config.ts` — `__dirname` теперь apps/desktop: алиасы `../../packages/...`, `publicDir: "../../assets/public"`, `outDir: "dist"` (= apps/desktop/dist), copyDatabaseMigrations src `../../packages/db-schema/migrations` → `dist/database`.
2. `package.json`: `dev:vite: "vite apps/desktop --port 3000 --host"`, `build/preview` аналогично (root как позиционный аргумент).
3. `apps/desktop/src-tauri/tauri.conf.json`: `frontendDist: "../../apps/desktop/dist"`; `apps/desktop/electron/main.ts` packaged-кандидат миграций → `../../dist/database/migrations` (dist переехал).
4. `vitest.config.ts` остаётся в корне (алиасы уже только на packages); `tsconfig.json` — без изменений путей (include уже apps).
5. Гейты: `pnpm build` (новый корень), schema-contract, полный `pnpm test`, typecheck. Коммит `desktop: vite-корень в apps/desktop (ADR-0012)`. Ограничение честности: `tauri build`/runtime-проверку Tauri не гоняю — пометить в CHANGELOG для первого релизного прогона.

## Финал
- Пуш chronosmanager (origin + github); карточка на доске chronosmanager-todo — через живой контур `aegis task add` (маркер ✅ — после Done).
- Порядок фаз = риск-возрастающий: 0→1→2→3→4→5, каждая фаза — зелёный коммит; откат — git revert пофазно.
- Ограничение: `ops/db/migrate.py` и `aegis_postgres.sql` — переименования без изменения поведения; supabase-деплой-пайплайн вне репо (если есть) — проверить владельцем пути config.toml.