# 🔄 План миграции инструментов из `hephaestus-tools` в `talos`

Репозиторий `hephaestus-tools` содержал набор разрозненных скриптов и утилит.
В **TALOS** они объединяются в стройную модульную систему супервизора:

| Утилита в hephaestus-tools | Целевой модуль в TALOS | Назначение в новой архитектуре |
| :--- | :--- | :--- |
| **`tools/plan-keeper`** | `talos/hooks/antigravity/` & `talos/core/state_store.py` | Входной сессионный хук, инвариант SSOT текущего шага и синхронизация задач. |
| **`tools/agent-guard`** | `talos/gates/ast_guard.py` & `talos/gates/security_scanner.py` | Детерминированный AST-контроль, запрет опасных системных вызовов и утечек учетных данных. |
| **`tools/zaebal`** | `talos/hooks/zaebal/loop_breaker.py` | Детектор зацикливания и сброса галлюцинаций при повторных падениях гейтов. |
| **`tools/choirboy`** | `talos/gates/linter_gate.py` | Детерминированный линтер и форматировщик кода перед прохождением гейта. |
| **`tools/obsidian-todo-mcp`** | `talos/storage/markdown_vault.py` & `talos/connectors/mcp/` | Хранилище Markdown-карточек и MCP-фасад, изолирующий агента от прямого доступа к FS. |
| **`tools/flare`** | `talos/core/dag.py` | Анализ графа зависимостей и вычисление blast radius изменений. |

---

## Порядок переноса:
1. **Фаза 1 (Выполнено):** Создан каркас TALOS, DAG-раннер, Windowed Context Projector, Anti-Cheat Test Tamper Guard и базовая интеграция с Hermes.
2. **Фаза 2:** Перенос AST-правил из `agent-guard` в `talos/gates/ast_guard.py`.
3. **Фаза 3:** Перенос хуков и инсталлятора `plan-keeper` в `talos/hooks/`.
4. **Фаза 4:** Интеграция расширенных эвристик `zaebal` в `talos/hooks/zaebal/`.
5. **Фаза 5:** Замена `hephaestus-tools` на единый пакет `talos` во всех конфигурациях агентов.
