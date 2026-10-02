# ADR-0012: Уточнение таксономии корня — ops/, edge=services, ликвидация gui/ и scripts/

- **Статус:** accepted
- **Дата:** 2026-10-02

## Контекст

ADR-0008 зафиксировал таксономию по **форме процесса**: `apps/` — продукты с точкой
входа, `services/` — процессы с портом или фоновым циклом, `packages/` — библиотеки,
`tools/` — DX-утилиты. На практике в корне накопились сущности, не попадающие ни в
одну категорию: `gui/` (остаток lib-утилит доменного происхождения), `scripts/`
(операционные артефакты PG), `supabase/` (смесь Deno-функций, миграций и CLI-конфига).
Запрос «всю серверную логику в одну папку `backend/`» отклонён: он смешивает два
ортогональных измерения — **домен** (chronos/talos/…) и **форму** (app/service/package).
Домен уже выражен префиксами имён (`chronos-*`, `edge-*`), форма — каталогами.

## Решение

1. **Корень репозитория = только категории ADR-0008 + `ops/` + проектные конфиги.**
   Никаких доменных папок на корне. `ops/` — операционные артефакты (DDL, раннеры
   миграций, seeds для внешних контуров): не код бандла, не DX-утилита.
2. **Edge Functions = services.** Supabase Edge Functions — long-running HTTP
   эндпоинты; по форме это `services/`, но деплоятся через Supabase CLI.
   Соглашение об именах: префикс `edge-` (не категория, а маркер способа деплоя):
   `services/edge-agent-api`, `services/edge-ai-breakdown`, `services/edge-cloudflare-d1-proxy`.
   `supabase/config.toml` и миграции — операционные артефакты → `ops/db/supabase/`.
3. **Native-слой приложения не отдельный deliverable.** `apps/desktop/src-tauri/`
   остаётся вложенным в `apps/desktop/` — как `android/` в RN-проектах.
4. **`scripts/` исчезает** → `ops/db/`; **`gui/` исчезает** → распределение по
   `packages/{core,ui,store}`, `packages/features/<фича>/lib/`, `apps/desktop/src/`
   (правила распределения — «потребители определяют уровень», без циклов пакетов).
5. **Запрос «вижу весь бэкенд» решается индексом** — `docs/BACKEND.md`, а не папкой.
6. **Единый реестр миграций**: `packages/db-schema/manifest.json` — version/file/
   description/sha384; потребители (electron, chronos_store, `ops/db/migrate.py`)
   читают его, а не дублируют списки.
7. **Консолидация `tools/` в `ops/tools/` (Вариант 1):** все непродуктовые
   артефакты (операционные и DX) объединены под корнем `ops/`. Корень
   репозитория содержит строго 4 продуктовые/системные категории: `apps/`,
   `services/`, `packages/`, `ops/`.

## Последствия

- Корень после применения: строго `apps/ services/ packages/ ops/ docs/ tests/
  assets/ .github/` + проектные конфиги. Каталоги `gui/`, `scripts/`, `supabase/`,
  `tools/` отсутствуют на корне.
- Edge Functions вне Vite/tsc-бандла: Biome-исключение `services/edge-*`
  (Deno-рантайм), деплой — Supabase CLI по `ops/db/supabase/config.toml`.
- Vite-корень переезжает в `apps/desktop/` (index.html + vite.config) — финальная
  ликвидация корневых артефактов; `tauri.conf.json` frontendDist и packaged-путь
  Electron пересчитываются.
- Ссылки из ADR-0008 остаются в силе; этот ADR — уточнение границ, не отмена.

## Таблица переносов

| Было | Стало | Основание |
|---|---|---|
| `supabase/functions/agent-api` | `services/edge-agent-api` | long-running HTTP = services |
| `supabase/functions/ai-breakdown` | `services/edge-ai-breakdown` | то же |
| `supabase/functions/cloudflare-d1-proxy` | `services/edge-cloudflare-d1-proxy` | то же |
| `supabase/migrations`, `config.toml` | `ops/db/supabase/` | операционные артефакты |
| `scripts/aegis_postgres_deploy.sql` | `ops/db/aegis_postgres.sql` | операционка |
| `scripts/deploy_postgres.py` | `ops/db/deploy_postgres.py` | операционка |
| `tools/db-migrate.py` | `ops/db/migrate.py` | операционка (не DX) |
| `tools/` | `ops/tools/` | консолидация непродуктового кода |
| `gui/shared/lib/*` | `packages/{core,ui,store}`, `packages/features/settings/lib`, `apps/desktop/src` | потребители определяют уровень |
| — | `packages/db-schema/manifest.json` | единый реестр миграций |
| — | `packages/db-schema/sql-whitelist.json` | манифест разрешённых SQL-таблиц |
| — | `docs/BACKEND.md` | индекс серверного кода |

## Связи

- [ADR-0008](0008-monorepo-taxonomy-db-schema-ssot.md) — базовая таксономия (этот ADR уточняет корень);
  [ADR-0011](https://github.com/yoffensx/aegis-platform/blob/main/docs/adr/adr-0011-chronosmanager-ops-integration.md) — платформенный контур.
