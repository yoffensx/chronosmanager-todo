# 📜 Changelog — hephaestus-tools

> **Модуль / Подсистема:** `hephaestus-tools`  
> **Всего завершено задач:** 55  
> **Период:** с 2026-09-06 по 2026-09-27  
> **Последнее обновление:** `2026-09-27T21:28:50.388Z`  
> **Источник:** Obsidian Task Tracker (`obsidian-todo-mcp`)

---

## ⚡ Недавние действия (Recent Actions)

### 🔹 `[hephaestus]` [hephaestus] athena-brain деплой-компоуз llm-gateway и mcp-gateway в фасад
- **Дата:** `2026-09-27` | **Приоритет:** `[normal]`

Добавить в ops-meta/deploy/compose/ llm-gateway.yaml (отдельная БД, внутр. порт 8788) и mcp-gateway.yaml (:8790), включить в фасад athena-brain.yaml; сверить hermes.yaml (api+worker :8080) и bitwarden.yaml (:3003); сети platform-net/gateway-net; env через шаблоны + secret_ref (bitwarden://); пиннинг образов без :latest. Smoke: /health четырёх сервисов + сквозной сценарий (dev, uv run aegis). Этап 5 плана миграции athena-brain.
---
**Дополнение 2026-09-27 (вечер) — сверка фактов + smoke (частично зелёный):**

### 🔹 `[hephaestus]` [hephaestus] Plan Keeper — скоуп-изоляция активной задачи по workspace сессии
- **Дата:** `2026-09-27` | **Приоритет:** `[high]`

Plan Keeper: скоуп-изоляция активной задачи по workspace сессии. Причина инцидента 2026-09-27: cwd корня aegis-platform не матчится ни одним фрагментом PROJECT_ROUTES (ключа «aegis-platform» не было), project=None → load_active_task фолбэкался на ВСЕ проекты vault → sticky-баннер сессии в aegis возглавляла карточка [metis-notes-keeper] (репозиторий вне workspace). Реализована изоляция: (1) core/plan_detector.py — чистая filter_in_scope(candidates, scope); (2) adapters/common/vault.py — resolve_workspace_scope_root(cwd) (внешний предок cwd с маркерами workspace: AGENTS.md+docs/adr | .DATA-AEGIS | ADR-0001; репо внутри зонтика → скоуп всего зонтика, standalone-репо → сам на себя, без маркеров → сам cwd — изоляция по умолчанию) + in_scope_projects(scope_root, routes) (имя корня + репо-каталоги + цели маршрутизации); (3) load_active_task(..., scope=None) — fallback ограничен скоупом; (4) plan_keeper_cli.run_hook вычисляет scope из payload.cwd и передаёт во все ветки клиентов (zcode/claude/codex/antigravity/kimi/plain); утилитный режим (--format) без скоупа — прежнее поведение. Эффект: сессия в D:/git/aegis-platform видит только задачи проектов зонтика (metis отфильтрован), сессия в metis-notes-keeper — только metis; при отсутствии In Progress-задач в скоупе баннер пустой (sticky-давление отсутствует). Установленный shim (runner.path → файл в репо) подхватывает правки без переустановки. Тесты: 43/43 OK (было 30, добавлено 6 скоуп-тестов: чистый фильтр, внешний предок зонтик/standalone, состав скоупа, fallback в скоупе, E2E хука на двух workspace, изоляция вне workspace); фикстура make_fake_vault размечена маркерами workspace + каталогом DemoProject, zcode/antigravity E2E получают явный cwd в stdin. E2E-смоук на реальном vault: cwd=aegis → баннер aegis-карточки, метис отсутствует; cwd=metis → баннер metis-карточки, aegis отсутствует. Гейт: ruff чисто. Коммит 6c408af [task: 466f8bc2].

### 🔹 `[llm-gateway]` [llm-gateway] zcode-rotator декомпозиция god-файла switcher client-switcher.ts (CX 154)
- **Дата:** `2026-09-27` | **Приоритет:** `[high]`

Декомпозиция client-switcher.ts (CX 154, 518 строк) верифицирована и закрыта. Сама декомпозиция выполнена коммитом 917a67a в сабмодуле zcode-rotator: god-файл сокращён до 214 строк-оркестратора ClientSwitcher (getActiveClientInfo / hasZCodeCompatibleSession / preserveCurrentClientLogin / switchToAccount), логика разнесена по сфокусированным модулям без дублирования: zcode-paths.ts (пути состояния/бинаря), client-process.ts (запущен/kill/launch), identity-ids.ts (виртуальные deviceMid/armsUid), state-files.ts (атомарная запись JSON + бэкап), credentials-builder.ts (синтез credentials.json/config.json), anti-fraud.ts (спуфинг телеметрии, plan-cache, arms, setting.json), client-state.ts (чтение логина, сопоставление с пулом, снапшот текущего логина); публичный реэкспорт killZCode сохранён для 4 импортеров (cli/commands.ts, proxy/server.ts, rotator/client-auto-switcher.ts, tui/tui-app.ts). Инвариант «текущий логин снапшотится в пул до перезаписи» сохранён. Definition of Done: (1) typecheck всего rotator зелёный — npx tsc --noEmit exit 0; попутно устранён до-декомпозиционный tsc-баг в tests/captcha-happy-core.test.ts (Record<string,any> → Record<PropertyKey,any> для symbol-индексации PropertySymbol.evaluateScript), файл исторически не входил в npm test; (2) тесты зелёные — npm test 41/41, exit 0; (3) дублирования логики нет, один адресат ответственности на модуль. Коммиты: zcode-rotator 94869a7 (fix test-typing) + push origin/main; athena-brain 3b8136a (bump указателя сабмодуля) + push origin/main.

### 🔹 `[llm-gateway]` [llm-gateway] P3 llm-gateway — дедуп запросов, usage-отчёты, TPM pre-check
- **Дата:** `2026-09-26` | **Приоритет:** `[normal]`

<!-- Заполняется при закрытии задачи через finalize_task -->

### 🔹 `[llm-gateway]` [llm-gateway] Динамические пулы и группы моделей (Model Groups & Provider Pools)
- **Дата:** `2026-09-26` | **Приоритет:** `[high]`

Реализована система динамических групп и пулов моделей (Model Groups) в LLM Gateway:
1. Доменные контракты ModelGroupStrategy (round-robin, priority, failover, weighted, random), ModelGroupMember, ModelGroupDefinition, GroupResolveResult в `src/server/domain/groups/model-group-types.ts`.
2. Репозиторий и селектор ModelGroupStore в `src/server/domain/groups/model-group-store.ts` с поддержкой стратегий, изоляции round-robin счетчиков и персистентности в `$LLM_GATEWAY_DATA_DIR/model-groups.json`.

### 🔹 `[aegis-platform]` [hephaestus-tools] Добавление обновления changelog в obsidian-todo-mcp и генерация недавних действий в docs модулей
- **Дата:** `2026-09-26` | **Приоритет:** `[high]`

Реализована полноценная подсистема автоматического обновления changelog в `obsidian-todo-mcp`:
1. Разработан модуль `src/adapters/changelog.ts` с генерацией `_changelog.md` в корне Obsidian Vault и `docs/CHANGELOG.md` во всех модулях и репозиториях платформы (`argus-bot`, `athena-brain`, `behemoth-pentest`, `mirage-spoofing-system`, `netfp`, `ops-meta`, `sybil-recon`, `hephaestus-tools`, корневой `aegis-platform`).
2. В `docs/CHANGELOG.md` каждого модуля автоматически формируются секция «Недавние действия (Recent Actions)» с описаниями, приоритетами, датами и полная хронология задач.

### 🔹 `[hephaestus]` [hephaestus] MCP-команда инициализации проекта (интервью → docs/ → AGENTS.md)
- **Дата:** `2026-09-24` | **Приоритет:** `[normal]`

Реализован builtin MCP-инструмент `gateway__project_init` (`packages/mcp-core/src/domain/tools/builtin/project-init/`: spec — нормализация и naming-валидация, generator+templates — чистое ядро без I/O, writer — единственный FS-адаптер с защитой от перезаписи) и builtin skill `project-init` (сценарий интервью агента) в `services/dev-gateway/builtin-skills/`. Инструмент зарегистрирован в `INTERNAL_TOOLS` (доступен в dev-gateway :8791 и stdio-входе автоматически). Генерирует AGENTS.md, README, docs/architecture, docs/adr (TEMPLATE + ADR-0001), docs/engineering.md, гейты формы (`tools/arch/component-layout.py`) и контрактов (`tests/test_architecture_contracts.py`), скелет кода по стеку (TS/Python/Go), Containerfile/migrations/manifest.yaml.
Верификация: `pnpm typecheck` всего workspace чистый; корневой `pnpm test` EXIT=0 (smoke 18/18, mcp-core 188/188 включая py_compile-тест сгенерированных python-гейтов, python-наборы 12/12). Живая проверка: вызов через реальный диспетчер `InternalToolRegistry` (тот же слой исполнения, что tools/call) с записью аудита; сгенерированы 3 проекта (python service, TS service, go tool) — их собственные гейты зелёные: python (uv pytest 4 passed, ruff, mypy, layout OK), TS (pnpm install/typecheck/test, layout OK), go (build/vet/gofmt/test, layout OK). По итогам живой проверки в шаблоны добавлены `pnpm-workspace.yaml` (allowBuilds: esbuild — политика pnpm v11) и tsconfig без rootDir.
Экспозиция в runtime-gateway для Hermes — НЕ выполнялась, вынесена в карточку `93055e3b-1ad7-4b6b-930e-7abcebd649b0`. В коммит 84c370a параллельно попали несвязанные правки plan-keeper — см. git history.

### 🔹 `[hephaestus]` [hephaestus] Antigravity-хуки zaebal/choirboy/plan-keeper падают: битое экранирование cmd.exe — ремонт hooks.json + шаблон установщика
- **Дата:** `2026-09-24` | **Приоритет:** `[high]`

Antigravity-агент заблокирован: каждый PreToolUse-хук падает `jsonhook__zaebal_PreToolUse_0_0 failed: '\"cmd.exe\"' is not recognized as an internal or external command` → блокируются write/replace/run_command.
`C:\Users\yoffens1\.gemini\config\hooks.json` (mtime 2026-09-25 00:44) — все группы (choirboy-filter-guard, zaebal, plan-keeper) вызывают .cmd-шим в форме `"cmd.exe" /d /s /c "%USERPROFILE%\...". ` Спавнер Antigravity ре-экранирует кавычки → cmd получает токен `\"cmd.exe\"` → exit 1 → PreToolUse блокирует инструмент. Воспроизведено локально тем же паттерном.
Прямой вызов раннеров python-ом работает (exit 0, zaebal вернул `{"decision":"allow"}`):

### 🔹 `[hephaestus]` [hephaestus] zaebal: ZCode-хост (JSON-вывод additionalContext) + регистрация в ZCode
- **Дата:** `2026-09-24` | **Приоритет:** `[normal]`

zaebal.py --host claude при UserPromptSubmit выводит plain-text (не hookSpecificOutput JSON). ZCode парсит stdout хука строго как JSON — plain-text будет отбраковываться («hook failed», эффект потерян). Живая проверка: вывод пуст (срабатывает по триггерам: streak/audit levels/профанити).
Добавить в zaebal ZCode-хост: выход в формате {"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"..."}} для ZCode (по конвенции Claude Code), регистрацию в ~/.zcode/cli/config.json через shim (zaebal-core лаунчер на core/zaebal.py),matcher-free UserPromptSubmit. Верифицировать живым прогоном с payload {"prompt": "...", "cwd": workspace}.
Shim-паттерн готов (tools/zaebal/scripts/hook_shim.py), конфиг-реестр ZCode совместим с Claude-конвенцией.

### 🔹 `[hephaestus]` [hephaestus] Персистентность todo-листа: сохранение/восстановление через Plan Keeper
- **Дата:** `2026-09-24` | **Приоритет:** `[high]`

1. **sticky_banner** (formats): строка «📋 Dual-Tracking: дублируй чеклист в todowrite; после компакции или сброса восстанови todo-лист первым делом» — баннер ре-инъецируется каждый виток, после компакции модель получает прямую команду восстановить список.
2. **Персистентный todo-стейт** (journal.save_last_todos): PostToolUse с tool_name=TodoWrite детерминированно сохраняет массив todos из payload в $AEGIS_DATA/plan-keeper/state/last-todos.json (ground truth «последнего известного списка», без участия модели).
3. **Восстановление** (journal.load_last_todos + formats.todos_restore_block): SessionStart инъецирует «🗒 Todo-лист прошлой сессии — восстанови через todowrite» (фильтр по проекту, свежесть 24ч, статусы completed/in_progress/pending → x///пробел).

### 🔹 `[hephaestus]` [hephaestus] Context/Memory Keeper: журнал сессий, SessionState, drift-guard, nudge, zaebal в ZCode
- **Дата:** `2026-09-24` | **Приоритет:** `[high]`

**Матрица событий Plan Keeper (для zcode/claude/codex):**
- SessionStart: план + 🧭 SessionState (ветка/последний коммит/грязные файлы — детерминированно из git, adapters/common/session_state.py) + 🧠 журнал прошлых сессий проекта.
- UserPromptSubmit: план + однострочник ground-truth + потребление отложенного напоминания.

### 🔹 `[hephaestus]` [hephaestus] Фикс-пак: баг update_subtask, /plan, автостарт Flare, тесты flare, shim для zaebal/choirboy, коммиты
- **Дата:** `2026-09-24` | **Приоритет:** `[high]`

1. **Баг update_subtask/delete_subtask (obsidian-todo-mcp):** диспетчер сервера — комбинация taskId+id теперь идёт в scoped-ветку (чеклист-подзадачи имеют последовательные id "1..N", коллизящие между карточками); в vault-fs delete/rename вычищает строку чекбокса из тела (removeCheckboxLine в text-utils) — иначе bidirectional-sync воскрешал удалённую подзадачу; улучшено сообщение об ошибке. 3 регресс-теста + 12 существующих зелёные, dist пересобран (вступит в силу со следующего старта MCP-сервера).
2. **Тесты flare_daemon:** 11 тестов (env FLARE_PORT/FLARE_HOST, state-dir, flare_pids CSV-парсер, probe JSON/SSE/ошибка, get_status shape) — подключены в pnpm test.
3. **Команды /plan:** ~/.zcode/commands/plan.md и ~/.config/opencode/command/plan.md — вызов shim (--format plain), без хардкода репо.

### 🔹 `[hephaestus]` [hephaestus] Универсализация Plan Keeper + Flare: shim-регистрации, декларативный реестр, внешние маршруты, env-параметры
- **Дата:** `2026-09-24` | **Приоритет:** `[high]`

Аудит универсальности Plan Keeper v2 + Flare выявил: регистрации хуков прибиты к Python314 и пути репо (ломаются при апгрейде Python/переезде), OpenCode-плагин зовёт "python" из PATH, битая регистрация mcp-gateway в ZCode, PROJECT_ROUTES дублируют SSOT, маркер workspace хрупкий, Flare без env-параметров и с state-фолбэком внутри исходников.
**P1 — хрупкость регистраций:**
1. Shim-стабилизатор: `<$AEGIS_DATA>/plan-keeper/bin/plan-keeper-hook.cmd/.sh` — родовой контент без единого абсолютного пути; интерпретатор и раннер резолвятся из соседних python.path/runner.path, перезаписываемых установщиком. Все JSON/TOML-регистрации идут через shim (Windows: cmd.exe /d /s /c, POSIX: sh); деградация к прямым регистрациям при недоступном $AEGIS_DATA; миграция легаси по маркерам (SHIM_MARKER + CLI_MARKER + HOOK_MARKER).

### 🔹 `[hephaestus]` [hephaestus] Flare MCP-only: полное подавление GUI-окон Flare.exe (headless-демон)
- **Дата:** `2026-09-24` | **Приоритет:** `[high]`

Flare.exe (Electron, %LOCALAPPDATA%/Programs/Flare) держит MCP-эндпоинт http://127.0.0.1:7345/mcp/aegis-platform, но при запуске открывает видимое GUI-окно ("aegis-platform - Flare"). Флаги CREATE_NO_WINDOW/DETACHED_PROCESS в flare_daemon.py скрывают только консоль. Инвариант №9: GUI заморожен, управление — CLI/FastAPI/MCP.
Flare работает ТОЛЬКО как MCP-сервер: процесс жив, эндпоинт отвечает, но ни одного видимого GUI-окна — ни при старте демоном, ни для уже запущенного вручную экземпляра.
**Проблема:** Flare.exe (Electron) держал MCP-эндпоинт :7345, но открывал видимое GUI-окно; флаги DETACHED_PROCESS/CREATE_NO_WINDOW в flare_daemon.py скрывали только консоль.

### 🔹 `[hephaestus]` [hephaestus] Plan Keeper v2: универсальные хуки для всех AI-агентов (ZCode/Claude/Codex/OpenCode/Antigravity/Kimi) с авто-поиском путей
- **Дата:** `2026-09-24` | **Приоритет:** `[high]`

Plan Keeper v1 работает только в OpenCode (плагин), Antigravity (PreInvocation) и частично Zed (MCP stickyPlan). В ZCode хуков нет, Codex/Claude/Kimi не покрыты. Пути захардкожены (`D:\STORAGEKIR\Projects` в core и адаптерах).
Единый универсальный Plan Keeper: чистое ядро + адаптеры для всех AI-агентов, автоматический поиск vault и конфигов клиентов, кросс-платформенный установщик.
**Архитектура (hexagonal):**

---

## 📋 Полная хронология задач (55)

- **[hephaestus] athena-brain деплой-компоуз llm-gateway и mcp-gateway в фасад** (`2026-09-27`)
- **[hephaestus] Plan Keeper — скоуп-изоляция активной задачи по workspace сессии** (`2026-09-27`)
- **[llm-gateway] zcode-rotator декомпозиция god-файла switcher client-switcher.ts (CX 154)** (`2026-09-27`)
- **[llm-gateway] P3 llm-gateway — дедуп запросов, usage-отчёты, TPM pre-check** (`2026-09-26`)
- **[llm-gateway] Динамические пулы и группы моделей (Model Groups & Provider Pools)** (`2026-09-26`)
- **[hephaestus-tools] Добавление обновления changelog в obsidian-todo-mcp и генерация недавних действий в docs модулей** (`2026-09-26`)
- **[hephaestus] MCP-команда инициализации проекта (интервью → docs/ → AGENTS.md)** (`2026-09-24`)
- **[hephaestus] Antigravity-хуки zaebal/choirboy/plan-keeper падают: битое экранирование cmd.exe — ремонт hooks.json + шаблон установщика** (`2026-09-24`)
- **[hephaestus] zaebal: ZCode-хост (JSON-вывод additionalContext) + регистрация в ZCode** (`2026-09-24`)
- **[hephaestus] Персистентность todo-листа: сохранение/восстановление через Plan Keeper** (`2026-09-24`)
- **[hephaestus] Context/Memory Keeper: журнал сессий, SessionState, drift-guard, nudge, zaebal в ZCode** (`2026-09-24`)
- **[hephaestus] Фикс-пак: баг update_subtask, /plan, автостарт Flare, тесты flare, shim для zaebal/choirboy, коммиты** (`2026-09-24`)
- **[hephaestus] Универсализация Plan Keeper + Flare: shim-регистрации, декларативный реестр, внешние маршруты, env-параметры** (`2026-09-24`)
- **[hephaestus] Flare MCP-only: полное подавление GUI-окон Flare.exe (headless-демон)** (`2026-09-24`)
- **[hephaestus] Plan Keeper v2: универсальные хуки для всех AI-агентов (ZCode/Claude/Codex/OpenCode/Antigravity/Kimi) с авто-поиском путей** (`2026-09-24`)
- **[ops] Реализация 5 улучшений obsidian-todo-mcp: внешний конфиг, дедупликация, git-traceability, дашборд и двусторонние чекбоксы** (`2026-09-24`)
- **[ops] Улучшение obsidian-todo-mcp: роутинг проектов, алиасы сабмодулей и устранение чеклист-спама** (`2026-09-24`)
- **[hephaestus-tools] Полный переход AI-агентов на obsidian-todo-mcp и вывод chronosmanager из конфигураций** (`2026-09-23`)
- **[llm-gateway] Рефакторинг больших файлов и структуризация по подпапкам в llm-api-gateway** (`2026-09-23`)
- **[llm-gateway] Запуск ZCode Rotator (GUI & Server)** (`2026-09-23`)
- **[llm-gateway] Сброс авторизации ZCode десктоп-клиента (deauth + очистка состояния)** (`2026-09-22`)
- **[llm-gateway] Единый доступ к LLM-шлюзу режим без ключей (zero-auth) для внутренней сети platform-net** (`2026-09-22`)
- **[hephaestus] Настройка TUI в ops-meta и тест инференса llm-api-gateway (big-pickle)** (`2026-09-21`)
- **[llm-gateway] zcode-rotator заменить vanilla Playwright на mirage-spoofing-system (ADR-0001)** (`2026-09-20`)
- **[llm-gateway] [Flare Risk 97] Декомпозиция сетевого интерцептора captcha-happy interceptor.ts** (`2026-09-20`)
- **[llm-gateway] Декомпозиция opencode sidecar server.mjs (Flare Hotspot 100, cx 394)** (`2026-09-20`)
- **[llm-gateway] Тесты zcode-rotator captcha-happy + switcher (Flare P0)** (`2026-09-20`)
- **[llm-gateway] Декомпозиция zcode-rotator captcha-happy.ts (Flare risk 100, cx 516)** (`2026-09-20`)
- **[llm-gateway] настоящее разведение схем gateway vs public (ADR + миграция данных)** (`2026-09-19`)
- **[llm-gateway] валидация ключей моделей, честный v1 models, выдача клиентских ключей (OpenCode onboarding)** (`2026-09-19`)
- **[llm-gateway] P0 llm-gateway — рассинхрон ключей TPM-счётчиков** (`2026-09-19`)
- **[llm-gateway] tg-bridge память диалога (контекст в LLM-вызовах)** (`2026-09-18`)
- **[llm-gateway] Мультиаккаунтный ZCode-пул с защитой от concurrency busy, изоляцией NetFP и интеграцией с OpenCode** (`2026-09-18`)
- **[llm-gateway] пост-миграционная чистка (TUI, pg→postgres v3, platform-proxy)** (`2026-09-18`)
- **[llm-gateway] Добавить в opencode XKIRO Qwen3.8 Omni Flash и Max Free** (`2026-09-18`)
- **[llm-gateway] Замена API ключа xkiro в opencode** (`2026-09-16`)
- **[llm-gateway] Унификация хранения аккаунтов ротатора в БД, исключение ad-hoc JSON скриптов и внедрение ADR-0003** (`2026-09-16`)
- **[llm-gateway] Добавить провайдера xkiro (OpenAI-compatible) в opencode.json** (`2026-09-15`)
- **[llm-gateway] [zcode-rotator] Замена Electron Web GUI на интерактивный TUI** (`2026-09-15`)
- **[llm-gateway] Запуск ZCode Rotator (5ce22a)** (`2026-09-13`)
- **[llm-gateway] TUI 4-я вкладка управления эндпоинтами и разрешенными провайдерами** (`2026-09-12`)
- **[llm-gateway] Реализация TUI для LLM API Gateway с экраном настроек приватности** (`2026-09-12`)
- **[llm-gateway] Запуск ZCode Rotator GUI** (`2026-09-11`)
- **[llm-gateway] LLM Gateway Rotator пул и ротация автозарегистрированных аккаунтов и ключей** (`2026-09-08`)
- **[llm-gateway] Запуск ZCode Rotator** (`2026-09-08`)
- **[llm-gateway] Запуск сервиса ZCode Rotator (74634e)** (`2026-09-07`)
- **[llm-gateway] Запуск сервиса ZCode Rotator** (`2026-09-07`)
- **[llm-gateway] Создание архитектурного модуля ZCode ротатора аккаунтов** (`2026-09-07`)
- **[llm-gateway] Дедупликация и ускорение сборочно-тестового контура (typecheck incremental, test-runner, build)** (`2026-09-06`)
- **[llm-gateway] Комплексная оптимизация llm-api-gateway batch logs, dockerignore, sidecars cleanup, gui cache** (`2026-09-06`)
- **[llm-gateway] Удаление устаревшей директории components и актуализация путей sidecars** (`2026-09-06`)
- **[llm-gateway] Финализация автономности llm-api-gateway, сборка OCI-образа и фиксация в платформе** (`2026-09-06`)
- **[llm-gateway] Перенос docs на верхний уровень и оформление ADR в llm-api-gateway** (`2026-09-06`)
- **[llm-gateway] Реорганизация структуры llm-api-gateway (максимум 4 корневых каталога)** (`2026-09-06`)
- **[llm-gateway] Запуск standalone GUI для llm-api-gateway** (`2026-09-06`)
