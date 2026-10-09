# 🏛️ Реестр архитектурных решений (ADR Index)

Архитектурные решения (Architecture Decision Records) фиксируют ключевые технические выборы, их контекст, аргументацию и последствия для проекта Chronosmanager.

| Номер | Документ | Решение | Статус | Дата |
| :---: | :--- | :--- | :---: | :---: |
| **0000** | [0000-template.md](0000-template.md) | Базовый шаблон оформления архитектурных решений | — | — |
| **0001** | [0001-tauri-runtime.md](0001-tauri-runtime.md) | Tauri 2 — единственный прод-рантайм десктопного приложения | ✅ accepted | 2026-09-30 |
| **0002** | [0002-sqlite-ssot.md](0002-sqlite-ssot.md) | SQLite `todo.db` — единый источник правды (SSOT) задач | ✅ accepted | 2026-09-30 |
| **0003** | [0003-migrations.md](0003-migrations.md) | Версионированные SQL-миграции и паритет двух раннеров | ✅ accepted | 2026-09-30 |
| **0004** | [0004-storage-adapters.md](0004-storage-adapters.md) | Слой абстракции хранилища (Tauri → Supabase → D1 → LocalStorage) | ✅ accepted | 2026-09-30 |
| **0005** | [0005-csp.md](0005-csp.md) | Content Security Policy в двух синхронизированных точках | ✅ accepted | 2026-09-30 |
| **0006** | [0006-kanban-lifecycle.md](0006-kanban-lifecycle.md) | Канонические роли колонок (`kind`) и жизненный цикл задач | ✅ accepted | 2026-09-30 |
| **0007** | [0007-github-releases-and-distribution.md](0007-github-releases-and-distribution.md) | GitHub Releases, дистрибуция инсталляторов и стабилизация репозитория | ✅ accepted | 2026-10-01 |
| **0008** | [0008-monorepo-taxonomy-db-schema-ssot.md](0008-monorepo-taxonomy-db-schema-ssot.md) | Монорепо-таксономия (apps/services/packages/tools) и единый SSOT схемы в packages/db-schema | ✅ accepted | 2026-10-02 |
| **0009** | [0009-reserved-aegis-taxonomy-sync.md](0009-reserved-aegis-taxonomy-sync.md) | Зарезервировано / синхронизация таксономии Aegis | ℹ️ reserved | 2026-10-02 |
| **0010** | [0010-reserved-talos-supervisor-integration.md](0010-reserved-talos-supervisor-integration.md) | Зарезервировано / интеграция Talos Supervisor | ℹ️ reserved | 2026-10-02 |
| **0011** | [0011-reserved-meta-repo-transfer.md](0011-reserved-meta-repo-transfer.md) | ChronosPgTaskStore и REST API для платформы | ✅ accepted | 2026-10-02 |
| **0012** | [0012-root-taxonomy-ops-and-edge.md](0012-root-taxonomy-ops-and-edge.md) | Уточнение корня: ops/, edge=services, ликвидация gui//scripts//supabase/ | ✅ accepted | 2026-10-02 |
| **0013** | [0013-task-leases-fencing-and-durable-orchestration.md](0013-task-leases-fencing-and-durable-orchestration.md) | Zero-Trust Task Leases, Fencing Tokens и интеграция с Durable Orchestrator (Temporal) | ✅ accepted | 2026-10-09 |
