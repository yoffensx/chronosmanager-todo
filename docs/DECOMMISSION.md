# Регламент вывода из эксплуатации (DECOMMISSION.md)

> **Статус:** ✅ Консолидация и вывод из эксплуатации завершены.  
> Репозиторий `talos` (`D:/git/aegis-platform/talos`) — единственный SSOT.  
> **Дата завершения:** 2026-09-28  
> **Основание:** [ADR-0001](adr/ADR-0001-consolidation-chronos-hephaestus.md), [ADR-0002](adr/ADR-0002-gates-hooks-consolidation.md)

---

## 1. Сводка консолидации

| Старый компонент | Новое расположение в `talos` | Статус |
| :--- | :--- | :--- |
| **`talos` (супервизор)** | `apps/talos/` (src-layout) + `talos.yaml` + `specs/` | ✅ Перенесён |
| **`chronosmanager-todo`** | История в git (subtree-merge `cbba8ff`). `apps/chronos/` **удалён** — GUI заморожен, MCP заменён нативным. | ✅ Выведен |
| **`hephaestus-tools`** | `tools/`, `packages/`, `services/dev-gateway/` (subtree-merge `7756d79`) | ✅ Перенесён |
| **`obsidian-todo-mcp`** | Нативный контракт `talos.connectors.mcp.server` (25 инструментов, VaultFS) | ✅ Переписан |
| **`talos-orchestrator` (дубль)** | Слит в `apps/talos` | ✅ Удалён (`6691dd6`) |

---

## 2. Финальный чеклист верификации (всё выполнено)

- [x] **Гейты качества:** `make check` — ruff ✅ mypy ✅ pytest 80/80 ✅
- [x] **Нативный MCP-сервер:** `python -m talos.connectors.mcp.server` — 25 инструментов.
- [x] **apps/chronos/ удалён:** 189 файлов выведены (2026-09-28), история сохранена в git.
- [x] **Шим plan-keeper:** `runner.path` → `talos/tools/plan-keeper/adapters/common/plan_keeper_cli.py` ✅
- [x] **Шим zaebal:** `runner.path` → `talos/tools/zaebal/adapters/antigravity/zaebal_hook.py` ✅
- [x] **Шим zaebal-core:** `runner.path` → `talos/tools/zaebal/core/zaebal.py` ✅
- [x] **Шим choirboy:** `runner.path` → `talos/tools/choirboy/adapters/antigravity/choirboy_hook.py` ✅
- [x] **Шим flare:** `daemon.path` → `talos/tools/flare/flare_daemon.py` ✅
- [x] **Нет ни одного шима на `hephaestus-tools`:** проверено 2026-09-28.
- [x] **Dev Gateway:** `servers.dev.json` — нативный `obsidian-todo` (Python), `obsidian-todo-mcp` (TS прокси).

---

## 3. Финальная архивация внешних репозиториев (ручная)

### 3.1. `hephaestus-tools` (`D:/git/aegis-platform/hephaestus-tools`)

```powershell
# Архивный коммит в hephaestus-tools
cd D:\git\aegis-platform\hephaestus-tools
git commit --allow-empty -m "chore: репозиторий консолидирован в talos (D:/git/aegis-platform/talos)"
git push origin main
# GitHub: Settings → Archive repository
Move-Item -LiteralPath "D:\git\aegis-platform\hephaestus-tools" "D:\git\aegis-platform\_archive\hephaestus-tools"
```

### 3.2. `chronosmanager-todo` (`D:/git/aegis-platform/chronosmanager-todo`)

```powershell
# Архивный коммит в chronosmanager-todo
cd D:\git\aegis-platform\chronosmanager-todo
git commit --allow-empty -m "chore: перенесён в talos — apps/chronos (subtree cbba8ff), затем выведен 2026-09-28"
git push origin main
# GitHub: Settings → Archive repository
Move-Item -LiteralPath "D:\git\aegis-platform\chronosmanager-todo" "D:\git\aegis-platform\_archive\chronosmanager-todo"
```

---

## 4. Откат при проблемах

```cmd
# Проверка актуального шима plan-keeper
python tools/plan-keeper/install.py --status

# Временный алиас если что-то ещё смотрит на hephaestus-tools
mklink /J "D:\git\aegis-platform\hephaestus-tools" "D:\git\aegis-platform\talos"
```
