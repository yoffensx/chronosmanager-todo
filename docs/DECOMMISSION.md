# Регламент вывода из эксплуатации (DECOMMISSION.md)

> **Статус:** Консолидация завершена. Репозиторий `talos` (`D:/git/aegis-platform/talos`) является единственным каноническим источником правды.  
> **Дата:** 2026-09-28  
> **Основание:** [ADR-0001: Консолидация Chronosmanager, Hephaestus-Tools и TALOS](adr/ADR-0001-consolidation-chronos-hephaestus.md)

---

## 1. Сводка консолидации

В единый полиглот-монорепозиторий `talos` объединены:

| Старый компонент | Новое расположение в `talos` | Статус истории |
| :--- | :--- | :--- |
| **`talos` (супервизор)** | `apps/talos/` (src-layout) + `talos.yaml` + `specs/` | Сохранена |
| **`chronosmanager-todo`** | `apps/chronos/` (Electron GUI + Node MCP-сервер) | Сохранена (subtree-merge `cbba8ff`) |
| **`hephaestus-tools`** | `tools/`, `packages/`, `services/dev-gateway/`, `evals/`, `tests/` | Сохранена (subtree-merge `7756d79`) |
| **`obsidian-todo-mcp`** | Нативный контракт в `apps/talos` (`talos.connectors.mcp.server`) | Переписан на FastMCP/Python (25 инструментов) |
| **`talos-orchestrator` (дубль)**| Модули слиты в `apps/talos`, каталог удалён | Слит (`6691dd6`) |

---

## 2. Чеклист верификации перед архивацией

Перед физическим удалением старых каталогов обязательно проверить:

- [x] **Гейты качества:** `make check` (ruff, mypy, pytest, pnpm typecheck, pnpm test) проходит без ошибок (100% pass).
- [x] **Нативный MCP-сервер:** `python -m talos.connectors.mcp.server` предоставляет все 25 инструментов `obsidian-todo` и супервизора TALOS.
- [x] **Шим Plan Keeper:** `%USERPROFILE%\.aegis\data\plan-keeper\bin\runner.path` указывает на `D:\git\aegis-platform\talos\tools\plan-keeper\adapters\common\plan_keeper_cli.py`.
- [x] **Клиентские хуки:** Проведена синхронизация хуков через `python tools/plan-keeper/install.py` (ZCode, Claude Code, Antigravity, OpenCode).
- [x] **Dev Gateway (:8791):** Конфиг `services/dev-gateway/config/servers.dev.json` переключен на нативный `obsidian-todo` в `talos`.

---

## 3. Процедура архивации легаси-репозиториев

### 3.1. `hephaestus-tools` (`D:/git/aegis-platform/hephaestus-tools`)

1. В репозитории `hephaestus-tools` создать коммит-заглушку с сообщением:
   ```text
   chore: репозиторий консолидирован в talos (D:/git/aegis-platform/talos)
   ```
2. Обновить `README.md` в корне `hephaestus-tools` с баннером о переносе и ссылкой на `talos`.
3. Отправить финальный коммит на GitHub (`git push origin main`).
4. На GitHub: перевести репозиторий в статус **Archive / Read-Only** (`Settings -> Archive repository`).
5. Локально: переместить каталог в архив либо удалить локальную копию после создания бэкапа:
   ```powershell
   Move-Item -LiteralPath "D:\git\aegis-platform\hephaestus-tools" "D:\git\aegis-platform\_archive\hephaestus-tools"
   ```

### 3.2. `chronosmanager-todo` (`D:/git/aegis-platform/chronosmanager-todo`)

1. В репозитории `chronosmanager-todo` создать коммит-заглушку:
   ```text
   chore: перенесён в talos (apps/chronos)
   ```
2. Обновить `README.md` с указанием на `talos/apps/chronos`.
3. Отправить на GitHub и перевести репозиторий в **Archive / Read-Only**.
4. Локально: переместить в архив:
   ```powershell
   Move-Item -LiteralPath "D:\git\aegis-platform\chronosmanager-todo" "D:\git\aegis-platform\_archive\chronosmanager-todo"
   ```

---

## 4. Откат при возникновении проблем

Если какой-либо агент или скрипт потребует старый путь до завершения миграции хоста:
1. Запустить `python tools/plan-keeper/install.py --status` для проверки актуального пути.
2. При необходимости временного алиаса — использовать симлинк на уровне ОС:
   ```cmd
   mklink /J "D:\git\aegis-platform\hephaestus-tools" "D:\git\aegis-platform\talos"
   ```
