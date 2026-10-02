# BACKEND.md — индекс серверного и платформенного кода

Навигационный индекс: где живёт каждая часть серверной логики Chronosmanager.
Таксономия — [ADR-0008](adr/0008-monorepo-taxonomy-db-schema-ssot.md),
правила корня — [ADR-0012](adr/0012-root-taxonomy-ops-and-edge.md).

| Слой | Каталог | Форма / транспорт |
| :--- | :--- | :--- |
| MCP (агентский контракт `chronos__*`) | `apps/chronos-mcp` | app: stdio + streamable-HTTP (через chronos-api) |
| HTTP-фасад домена (REST `/api/*`, `/mcp`, `/metrics`) | `services/chronos-api` | service: FastAPI, long-running |
| Потребитель шины (`Materializer`) + издатель outbox | `services/chronos-api/src/chronos_api/{bus,pg_store}` внутри chronos-api | JetStream + transactional outbox |
| Edge Functions (Supabase) | `services/edge-agent-api`, `services/edge-ai-breakdown`, `services/edge-cloudflare-d1-proxy` | Deno, деплой Supabase CLI |
| Desktop native-слой (Tauri/Rust) | `apps/desktop/src-tauri` | embedded в приложение |
| Desktop Electron-раннер (контракт миграций) | `apps/desktop/electron` | второй раннер, вне прод-сборки |
| SSOT-стор (Python: SQLite + PG) | `packages/chronos-store` | библиотека (`chronos-store[pg]` — extra) |
| SSOT-стор (TypeScript) | `packages/storage` | библиотека |
| SSOT миграций и правил схемы | `packages/db-schema` (+ `manifest.json`) | данные, потребители — Rust/Node/Python |
| Операционные артефакты (DDL, раннер миграций, supabase) | `ops/db/` | ручной/пайплайн-прогон |
| Облачный бэкенд (managed-вариант) | Edge Functions + `ops/db/supabase/` | Supabase |

Правило навигации: **домен ищется по префиксу имени** (`chronos-*`, `edge-*`),
**форма — по каталогу**. Если новая сущность не ложится ровно в один слот
ADR-0008 — её форма неправильная (ADR-0012 §3).
