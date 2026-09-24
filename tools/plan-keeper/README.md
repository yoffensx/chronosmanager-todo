# Plan Keeper — универсальный стики-план для всех AI-клиентов

План-контроль платформы Aegis: Plan Keeper находит активную задачу в Obsidian
Vault (`<vault>/Projects/<Project>/In Progress/`), вычисляет её текущий фокусный
шаг и внедряет баннер `[STICKY PLAN ENFORCEMENT — PLAN KEEPER]` в контекст модели
перед каждым витком диалога — во **всех** AI-агентах, которыми пользуется платформа.

SSOT по задачам — Obsidian Vault (см. корневой `AGENTS.md`, инвариант 17).
Plan Keeper — механизм принудительного доведения этого SSOT до любой модели.

## Архитектура (hexagonal)

```
tools/plan-keeper/
├── core/                              # Чистое ядро: без I/O, 100% in-memory тестируемость
│   ├── plan_detector.py               #   разбор карточки, фокусный шаг, маршрутизация проекта
│   └── formats.py                     #   рендеры протоколов: banner / claude-hook / antigravity / kimi
├── adapters/
│   ├── common/
│   │   ├── vault.py                   # Адаптер vault: авто-обнаружение + чтение задач + кэш $AEGIS_DATA
│   │   └── plan_keeper_cli.py         # Единый CLI-раннер хуков (fail-open, exit 0 всегда)
│   ├── antigravity/plan_keeper_hook.py # Делегат — стабильная точка регистрации Antigravity
│   └── opencode/plan-keeper.ts|.js     # Плагин OpenCode (experimental.chat.system.transform и др.)
├── install.py                         # Кросс-платформенный установщик (авто-детект клиентов)
├── tests/test_plan_keeper.py          # 30 тестов: ядро, локатор, установщик, E2E раннера
└── README.md
```

## Стабилизатор регистраций (shim)

Клиентские конфиги указывают **не на раннер напрямую**, а на стабильный shim
`<$AEGIS_DATA>/plan-keeper/bin/plan-keeper-hook.(cmd|sh)` — путь вне репозитория
и вне установки Python, который никогда не меняется. Сам shim родовой (в его
контенте нет ни одного абсолютного пути): он читает из соседних файлов
`python.path` и `runner.path` актуальный интерпретатор и путь раннера, которые
установщик перезаписывает при каждом прогоне.

Следствия:
* переезд репозитория, апгрейд Python, переименование раннера → повторный запуск
  `install.py`, клиентские конфиги **не изменяются**;
* на Windows shim исполняется как `cmd.exe /d /s /c <shim>` (устойчивая форма с
  кавычками, тип `process` в ZCode — без shell-инъекций);
* если `$AEGIS_DATA` недоступен, установщик деградирует к прямым регистрациям с
  закреплённым интерпретатором (прежнее поведение).

## Поддерживаемые клиенты

| Клиент | Конфиг (env-переопределение) | Механизм | События |
| :-- | :-- | :-- | :-- |
| ZCode | `~/.zcode/cli/config.json` (`ZCODE_CONFIG_DIR`) | `hooks.events.*`, `type: process` (без shell) | `SessionStart`, `UserPromptSubmit` |
| Claude Code | `~/.claude/settings.json` (`CLAUDE_CONFIG_DIR`) | `hooks.*`, `type: command` | `SessionStart`, `UserPromptSubmit` |
| Codex | `~/.codex/hooks.json` (`CODEX_HOME`) | `hooks.*`, `type: command` | `SessionStart`, `UserPromptSubmit` |
| Antigravity | `~/.gemini/config/hooks.json` (`ANTIGRAVITY_CONFIG_DIR`) | группа `plan-keeper` → `PreInvocation` | `PreInvocation` |
| OpenCode | `~/.config/opencode/opencode.json` (`OPENCODE_CONFIG`, `XDG_CONFIG_HOME`) | плагин `adapters/opencode/plan-keeper.js` | `chat.system.transform`, `session.compacting` |
| Kimi CLI | `~/.kimi-code/config.toml` (`KIMI_HOME`) | `[[hooks]]` TOML-блок с маркерами | `UserPromptSubmit` |

Добавление нового клиента: одна запись-спецификация (`ClientSpec`) в реестре
`CLIENTS` (`install.py`) — поля name / root / config_rel / kind / marker; новый
`kind` нужен только при уникальной форме регистрации. Клиенты без нативных хуков
(например Zed) получают план через MCP-шлюз: поле `stickyPlan` метода
`gateway__get_context` (`packages/mcp-core`, `context-resolver.ts`).

## Авто-обнаружение путей (без хардкода)

Ни один путь не захардкожен в исходниках. Абсолютные пути разрешаются в момент
установки (`sys.executable`, расположение `install.py`); vault резолвится при
каждом запуске хука по цепочке (первый валидный источник побеждает):

1. явный `--vault`;
2. env `AEGIS_VAULT_PROJECTS` — каталог проектов напрямую;
3. env `OBSIDIAN_VAULT_PATH` — корень vault (берётся `<vault>/Projects`);
4. кэш `<$AEGIS_DATA>/plan-keeper/config.json` (fast path, инвариант №6);
5. реестр Obsidian (`obsidian.json`: APPDATA / `~/.config/obsidian` / macOS);
6. эвристический скан соседей-предков пакета (маркеры `_kanban.md`/`_RULES.md`
   или подкаталоги с `In Progress`).

`$AEGIS_DATA`: env, иначе `<workspace>/.DATA-AEGIS` (dev-фолбэк), где workspace
находится мульти-маркерно: `AGENTS.md` + `docs/adr/`, либо `.DATA-AEGIS/`, либо
уникальный ADR-файл платформы (резервный признак).

Маршрутизация «фрагмент пути → проект Obsidian»: внешние переопределения читаются
из `<projects>/_config.json` (ключ `planKeeper.routes`) — единая SSOT-точка с
алиасами obsidian-todo; встроенный `PROJECT_ROUTES` — только фолбэк.

Env-переменные: `AEGIS_VAULT_PROJECTS`, `OBSIDIAN_VAULT_PATH`, `AEGIS_DATA`,
`PLAN_KEEPER_PYTHON` (интерпретатор для OpenCode-плагина; далее `python3` → `python`).

## Context/Memory Keeper (анти-забывание и анти-галлюцинации)

Помимо плана, раннер инъецирует и пишет детерминированный контекст сессии:

| Событие | Что происходит |
| :-- | :-- |
| `SessionStart` | план + 🧭 **SessionState** (ветка/коммит/грязные файлы — из git) + 🧠 журнал прошлых сессий проекта + 🗗 восстановление последнего todo-листа |
| `UserPromptSubmit` | план + однострочник ground-truth репо + отложенное напоминание (nudge) |
| `PostToolUse` (Edit/Write/TodoWrite) | **drift-guard**: правка вне проекта активной задачи → 🎯 предупреждение; счётчик правок; **персистентный todo-стейт** (каждый вызов todowrite сохраняется в `$AEGIS_DATA`) |
| `Stop` | запись журнала сессии (`$AEGIS_DATA/plan-keeper/journal/<проект>/<дата>.md`) с финальным todo-листом; при N правках без обновления карточки — постановка nudge |

Журнал содержит **только детерминированные факты** (git + Obsidian-карточка) —
память физически не может быть галлюцинацией. События настраиваются в
`HOOK_EVENT_SPECS` (install.py); напоминание о карточке доставляется в
следующем `UserPromptSubmit` (Stop не внедряет additionalContext).

## Использование

```bash
# Гейт репозитория
pnpm test                      # включает python -X utf8 tools/plan-keeper/tests/test_plan_keeper.py

# Установка во все обнаруженные клиенты (идемпотентно, с бэкапами конфигов)
pnpm plan-keeper:install       # = python -X utf8 tools/plan-keeper/install.py

# Точечно / служебные режимы
python -X utf8 tools/plan-keeper/install.py --client zcode --client claude
python -X utf8 tools/plan-keeper/install.py --force kimi   # регистрировать в необнаруженном
python -X utf8 tools/plan-keeper/install.py --status
python -X utf8 tools/plan-keeper/install.py --remove       # снимает только записи Plan Keeper
python -X utf8 tools/plan-keeper/install.py --dry-run

# Отладка раннера вручную
python -X utf8 tools/plan-keeper/adapters/common/plan_keeper_cli.py --format plain
python -X utf8 tools/plan-keeper/adapters/common/plan_keeper_cli.py --format json
echo '{"cwd": "..."}' | python -X utf8 tools/plan-keeper/adapters/common/plan_keeper_cli.py --hook --client claude --event UserPromptSubmit
```

## Контракты и инварианты

- **Fail-open**: любая ошибка раннера (нет vault/задачи, битый stdin) — пустой
  вывод и exit 0; хук никогда не блокирует и не ломает сессию клиента.
- **Идемпотентность**: повторная установка не создаёт дубликатов — записи Plan
  Keeper узнаются по маркеру (имя файла раннера/адаптера) и заменяются.
- **Чужие данные неприкосновенны**: конфиги правятся точечно (бэкап
  `<config>.plan-keeper.bak` + атомарная запись); регистрации zaebal/choirboy
  и чужие плагины сохраняются.
- **Границы данных**: runtime-кэш живёт только в `$AEGIS_DATA` (инвариант №6).
- **Фокус**: активная задача — последняя изменённая карточка `In Progress`;
  при отсутствии задач в проекте сессии — fallback на все проекты.
- **Чеклист задачи** — в Obsidian (инвариант 17); Plan Keeper в чат чеклисты
  не пишет, он только доводит карточку до контекста модели.
