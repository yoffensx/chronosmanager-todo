# ADR-0002: Консолидация gates/hooks — интеграция choirboy, plan-keeper и zaebal в talos.*

**Дата:** 2026-09-28  
**Статус:** Accepted  
**Задача:** [talos-sync] `20a78519-4904-40ca-9404-4286bfcffffb`  
**Автор:** Byte (Antigravity, Claude Sonnet)

---

## Контекст

После subtree-merge `hephaestus-tools` в `tools/` (коммит `7756d79`) в репозитории сосуществуют:

| Инструмент | Расположение | Состояние |
|---|---|---|
| `agent-guard` | `tools/agent-guard/` | Полноценный модуль (AST-анализ) |
| `plan-keeper` | `tools/plan-keeper/` | Полноценный core + adapters |
| `zaebal` | `tools/zaebal/` | Полноценный core (1547 строк) |
| `choirboy` | `tools/choirboy/` | Adapters/hooks (ruff, mypy) |
| `talos.gates.*` | `apps/talos/src/talos/gates/` | Частично заполнены |
| `talos.hooks.*` | `apps/talos/src/talos/hooks/` | Заглушки |

Проблема: агенты (Antigravity, OpenCode) вызывают разрозненные скрипты напрямую.  
Цель: единый Python-модуль `talos.*` как точка входа, инструменты в `tools/` — источник core-логики.

---

## Решение

### 1. Hexagonal Architecture внутри `apps/talos/src/talos/`

```
talos/
├── gates/
│   ├── ast_guard.py          # уже был (перенесён в предыдущей сессии)
│   ├── invariant_guard.py    # уже был
│   ├── runner.py             # РАСШИРЕН: QualityGate Protocol, RuffAdapter, MypyAdapter,
│   │                         #           ChoirboyGateRunner (choirboy-интеграция)
│   └── security_scanner.py  # уже был
└── hooks/
    ├── antigravity/
    │   └── talos_hook.py     # НАПОЛНЕН: build_active_plan, enforce_focus, format_banner,
    │                         #           resolve_active_plan (импортирует plan_detector из tools/)
    └── zaebal/
        └── loop_breaker.py   # РЕФАКТОРЕН: SessionState, detect_loop_in_state,
                              #             increment_failure_in_state, reset_state,
                              #             should_trigger_reset — pure-функции
                              #             LoopBreaker — I/O-адаптер
```

**Принцип:** core-логика из `tools/*/core/` переиспользуется в `talos.hooks.*` через `sys.path` (fail-open импорт). I/O изолирован в адаптерах. Чистые функции — 100% unit-тестируемы без диска.

### 2. choirboy → gates/runner.py (Protocol-based)

Вместо прямого вызова `choirboy/adapters/ruff.py` через subprocess внутри бизнес-логики:
- Определён `QualityGate` Protocol (`@runtime_checkable`)
- `RuffAdapter` и `MypyAdapter` инкапсулируют subprocess-вызовы
- `ChoirboyGateRunner` — чистый оркестратор без I/O
- Существующий DAG-раннер `GateRunner` (из `talos.yaml`) не изменён

### 3. tools/obsidian-todo-mcp (TS STDIO-прокси)

Создан `tools/obsidian-todo-mcp/` — тонкий Node.js STDIO-прокси над `python -m talos.connectors.mcp.server`. Нужен агентам, конфигурирующим MCP через node-бинари. Регистрируется в `servers.dev.json` с `enabled: false` (не конфликтует с основной Python-записью).

### 4. Makefile: test-tools

`make test-tools` запускает pytest для `tools/plan-keeper/tests`, `tools/zaebal/tests`, `tools/flare/tests`.  
Включён в стандартный `make test` для полного покрытия.

---

## Альтернативы, которые были отклонены

| Альтернатива | Причина отклонения |
|---|---|
| Копировать весь `tools/plan-keeper/core/` в `apps/talos/` | Дублирование — нарушает DRY, два места истины |
| Удалить `tools/*` и сделать Python-пакеты | Инструменты нужны как standalone CLI — нельзя разрушить их автономность |
| Вызывать `choirboy` как subprocess из GateRunner | Нарушает Hexagonal: subprocess = I/O внутри оркестратора |
| Писать новый MCP-сервер на TS вместо прокси | Избыточная дублирование логики VaultFS |

---

## Последствия

- `apps/talos/src/talos/hooks/` теперь содержат реальную логику (не заглушки)
- `gates/runner.py` — единая точка запуска как DAG-гейтов, так и quality-адаптеров
- `tools/obsidian-todo-mcp/` — дополнительная точка входа для TS-агентов
- `make test` покрывает pytest как `apps/talos/tests/`, так и `tools/*/tests/`
- Все новые модули покрыты unit-тестами (46 тестов, 0 упавших)

---

## Связанные ADR

- [ADR-0001](ADR-0001-consolidation-chronos-hephaestus.md) — консолидация репозиториев
