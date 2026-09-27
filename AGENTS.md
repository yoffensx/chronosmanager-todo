# AGENTS.md — TALOS (`talos`)

> **СТАТУС: SINGLE SOURCE OF TRUTH (SSOT) ДЛЯ AI-АГЕНТОВ ВНУТРИ `talos`**
> Документ регламентирует поведение, ограничения и правила разработки для всех AI-агентов
> (Antigravity, ZCode, Claude Code, OpenCode, Zed, Hermes) в репозитории `talos`.
> Workspace-правила: [`../AGENTS.md`](../../AGENTS.md) (aegis-platform).

---

## 1. 🗺️ Структура монорепозитория

Полиглот-монорепо по таксономии платформы (`apps/` / `services/` / `packages/` / `tools/`):

```text
talos/
├── apps/
│   ├── talos/                  # Python-супервизор (главное приложение)
│   │   ├── pyproject.toml      # hatchling; консольная точка входа: talos = "talos.cli:main"
│   │   ├── src/talos/          # cli/, core/, storage/, gates/, connectors/, hooks/
│   │   └── tests/              # pytest
│   └── chronos/                # Chronosmanager: Electron/Tauri GUI + MCP-сервер задач (pnpm)
├── services/
│   └── dev-gateway/            # Dual MCP Gateway :8791 (TS, builtin-skills)
├── packages/
│   ├── mcp-core/               # Общее ядро MCP-гейтвеев (TS)
│   └── host-control/           # Host Control Engine: branch-guard, quality-gate (TS)
├── tools/
│   ├── zaebal/                 # Z.A.E.B.A.L. — протокол самоаудита агентов (Python stdlib)
│   ├── plan-keeper/            # Sticky-план энфорсер, интеграция с Obsidian Vault (Python stdlib)
│   ├── agent-guard/            # AST-контроль опасных вызовов (TS)
│   ├── choirboy/               # Детерминированный линтер/форматтер + хуки (TS + Python)
│   ├── flare/                  # Графовый анализатор кодовой базы, blast radius (TS)
│   └── client-setup/           # Установка конфигов клиентов агентов (TS)
├── evals/                      # Repo-level evals: инварианты платформы (Python harness)
├── tests/                      # Repo-level TS-тесты (node --test через tsx)
├── specs/                      # Канбан-стор супервизора (7 колонок, Markdown-карточки)
├── talos.yaml                  # Манифест DAG/гейтов супервизора
└── docs/                       # adr/, ARCHITECTURE.md, MIGRATION_HEPHAESTUS.md, DECOMMISSION.md
```

Тип компонента определяется по [`docs/architecture/services-vs-packages.md`](../../docs/architecture/services-vs-packages.md)
workspace'а: сервис — процесс с портом/фоновым циклом; пакет — библиотека; инструмент — CLI; приложение — пользовательский продукт.

## 2. 🛡️ Критические инварианты

1. **Язык общения:** все ответы, пояснения и документация — **строго на русском языке**; ответ завершается `✅`.
2. **Обязательное планирование (PLAN)** перед любой правкой кода; чеклист — в карточке задачи Obsidian, не в чате.
3. **Управление задачами:** Obsidian Vault `D:/STORAGEKIR/Projects`, проект `talos-orchestrator`, префикс `[talos]`.
   Жизненный цикл: `To Do` → `In Progress` → `Done` (`completed_at` через `finalize_task`).
4. **Принцип детерминизма (Zero Hallucination Tolerance):** запрещено подменять программные проверки текстом в чате.
   Упавший тест — повод чинить код, а не удалять тест. Переходы фаз проверяются гейтами (`apps/talos/src/talos/gates/`).
5. **Границы репозиториев:** сквозные относительные импорты `../../<соседнее-репо>` запрещены.
   Взаимодействие с `athena-brain` (Hermes) — строго через сетевые адаптеры (`apps/talos/src/talos/connectors/hermes/`, NATS/HTTP).
6. **Гексагональность внутри `apps/talos`:** `core/` и доменные слои — без хостового I/O (fs, subprocess, sqlite, http);
   I/O концентрируется в адаптерах (`storage/`, `connectors/`, adapters). Проверяется архитектурным тестом.
7. **Секреты — никогда в git:** только `bitwarden://` через vault-sync; runtime-данные — вне репозитория.
8. **GUI-инвариант:** веб-консоли и дашборды под запретом без прямого распоряжения пользователя (workspace-инвариант №9).

## 3. 🚦 Гейты перед сдачей

```bash
make check     # ruff + mypy (apps/talos) + pnpm -w typecheck
make test      # pytest (apps/talos) + TS-тесты (tests/, tools) + evals
```

Хуки агентов (`tools/zaebal`, `tools/plan-keeper`) обязаны завершаться с кодом 0 (fail-open).

## 4. 📐 Правила коммитов

- Переименование/перенос — отдельным коммитом, без изменения поведения.
- Формат: `type(scope): суть [task: <id-карточки>]`.
- Деструктивные операции над легаси (архивация `hephaestus-tools`, `chronosmanager-todo`) — только по
  [`docs/DECOMMISSION.md`](docs/DECOMMISSION.md) и после зелёных гейтов.
