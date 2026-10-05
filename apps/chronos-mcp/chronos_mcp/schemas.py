"""Определения MCP-инструментов chronos__* (единственный SSOT).

Имена — «голые» (create_task, …): гейтвей неймспейсит ``<сервер>__<инструмент>``
и отдаёт агентам документированные ``chronos__create_task`` и т.д. (ADR-0006).
Прямые stdio-клиенты видят голые имена; legacy-алиасы ``chronos_*`` принимаются
dispatch'ем сервера (обратная совместимость).
"""

from __future__ import annotations

TOOLS: list[dict] = [
    {
        "name": "list_projects",
        "description": "List all Chronos projects.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "list_boards",
        "description": "List Chronos boards (optionally by project).",
        "inputSchema": {"type": "object", "properties": {"project": {"type": "string"}}},
    },
    {
        "name": "get_active_board",
        "description": "Получить текущую активную рабочую доску канбана (куда по умолчанию направляются новые задачи).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "cwd": {
                    "type": "string",
                    "description": "Рабочая директория (для проверки авто-определения)",
                }
            },
        },
    },
    {
        "name": "set_active_board",
        "description": "Установить доску как текущую активную рабочую (фокус агентов).",
        "inputSchema": {
            "type": "object",
            "required": ["project"],
            "properties": {
                "project": {
                    "type": "string",
                    "description": "Имя доски (из list_boards), которую нужно сделать активной",
                }
            },
        },
    },
    {
        "name": "explain_board_routing",
        "description": (
            "Диагностический аудит маршрутизации досок (Routing Explain Plan): "
            "показывает, какая доска будет выбрана для текущего окружения, какой источник сработал "
            "(.chronos маркер, talos.yaml, git remote, имя папки репо, is_active в БД, переменная окружения) "
            "и подробную цепочку проверки."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "cwd": {
                    "type": "string",
                    "description": "Рабочая директория для аудита (по умолчанию текущая)",
                }
            },
        },
    },
    {
        "name": "init_repo",
        "description": (
            "Инициализировать репозиторий: создаёт файл .chronos в корне проекта с постоянной привязкой к указанной доске. "
            "Все будущие задачи из этого репозитория будут автоматически направляться в выбранную доску без необходимости ручной настройки."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["board"],
            "properties": {
                "board": {
                    "type": "string",
                    "description": "Имя доски Chronos, к которой привязывается репозиторий",
                },
                "cwd": {
                    "type": "string",
                    "description": "Рабочая директория проекта (по умолчанию текущая)",
                },
            },
        },
    },
    {
        "name": "list_tasks",
        "description": (
            "Список задач (опционально фильтр по статусу: To Do / Ready / In Progress / "
            "Blocked / Done). Компактная проекция карточек: id, title, status, priority, "
            "прогресс подзадач. Для полной карточки используй get_task. "
            "⚠️ Без project возвращает задачи СО ВСЕХ активных досок — "
            "используй project=<имя_доски> чтобы видеть только свой контекст."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "status": {"type": "string"},
                "project": {
                    "type": "string",
                    "description": "Фильтр по доске (из list_boards). Без него — все доски.",
                },
            },
        },
    },
    {
        "name": "get_task",
        "description": (
            "Карточка задачи по ID (или точному названию): описание, приоритет, инварианты, "
            "гейты, подзадачи. Полная картина состояния задачи сверх get_context."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {"id": {"type": "string"}},
        },
    },
    {
        "name": "create_task",
        "description": (
            "Создать карточку задачи в Chronos SSOT. 1 фича / модуль = 1 карточка. "
            "⚠️ ТРЕБОВАНИЕ К ОПИСАНИЮ (description): подробное ТЗ (>= 50 символов) включающее: "
            "(а) цель и суть, (б) пути к файлам/модулям, (в) DoD — критерии готовности, (г) ограничения и инварианты. "
            "Если project не указан, доска определяется автоматически по talos.yaml / рабочей директории / активной задаче. "
            "⚠️ Сразу после create_task ОБЯЗАТЕЛЬНО вызови create_subtask для декомпозиции плана на пошаговые этапы."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["title", "description"],
            "properties": {
                "project": {
                    "type": "string",
                    "description": (
                        "Имя доски (опционально; если не указано — авто-определение по talos.yaml / рабочей директории). "
                        "Если указывается явно — имя обязано существовать в list_boards."
                    ),
                },
                "title": {"type": "string", "description": "Краткий и ёмкий заголовок задачи"},
                "column": {
                    "type": "string",
                    "description": "Колонка: Ready / To Do / In Progress (по умолчанию Ready)",
                },
                "description": {
                    "type": "string",
                    "description": "Детальное ТЗ: суть, затронутые файлы/модули (пути), DoD (критерии сдачи), ограничения (>= 50 символов)",
                },
                "priority": {"type": "string", "enum": ["low", "medium", "high", "critical"]},
                "depends_on": {"type": "array", "items": {"type": "string"}},
            },
        },
    },
    {
        "name": "update_task",
        "description": "Update task fields (без прямого completed_at).",
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string"},
                "title": {"type": "string"},
                "description": {"type": "string"},
                "priority": {"type": "string"},
            },
        },
    },
    {
        "name": "move_task",
        "description": (
            "Move task between columns (To Do / Ready / In Progress / Blocked). "
            "Прямой move в Done запрещён — только finalize_task. "
            "С опциональным project — перенос карточки на другую СУЩЕСТВУЮЩУЮ доску "
            "(распределение по доменным доскам; column опционален — сохраняется kind-роль "
            "текущей колонки). Несуществующая доска или расформированная (aegis-platform) — ошибка."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string"},
                "column": {"type": "string"},
                "project": {
                    "type": "string",
                    "description": "Целевая доска для междоскового переноса (обязана существовать)",
                },
            },
        },
    },
    {
        "name": "create_subtask",
        "description": (
            "Добавить подзадачу (конкретный атомарный шаг реализации) к задаче. "
            "Вызывай сразу после create_task для декомпозиции плана. "
            "⚠️ Инвариант TALOS: формулировка подзадачи обязана быть конкретной и самодостаточной (>= 10 символов), "
            "например: '[core] Реализация парсера: src/parser.py, DoD: unit-тесты passed'. "
            "Краткие абстрактные формулировки ('сделать Х', 'поправить баг') запрещены."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["taskId", "title"],
            "properties": {
                "taskId": {"type": "string", "description": "ID родительской задачи"},
                "title": {
                    "type": "string",
                    "description": "Конкретный шаг реализации с указанием модуля, файлов и DoD (>= 10 символов)",
                },
            },
        },
    },
    {
        "name": "decompose_task",
        "description": (
            "Автоматически декомпозировать задачу на пакет пошаговых подзадач (3–7 шагов). "
            "Если steps не переданы, анализирует ТЗ карточки (DoD, файлы) и генерирует оптимальный чеклист выполнения."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["taskId"],
            "properties": {
                "taskId": {"type": "string", "description": "ID задачи для декомпозиции"},
                "steps": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Опциональный список явных шагов реализации (каждый >= 10 символов)",
                },
            },
        },
    },
    {
        "name": "update_subtask",
        "description": (
            "Отметить подзадачу выполненной (done=true). Вызывай ПОСЛЕ завершения каждого шага — "
            "это двигает прогресс [N/M ✓] в footer. "
            "Когда все подзадачи done — вызови run_all_gates, затем finalize_task."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["taskId"],
            "properties": {
                "taskId": {"type": "string"},
                "subtask": {"type": "string"},
                "done": {"type": "boolean"},
                "title": {"type": "string"},
            },
        },
    },
    {
        "name": "get_context",
        "description": (
            "⚠️ ВЫЗОВИ ПЕРВЫМ ДЕЛОМ перед любой работой. "
            "Возвращает активную задачу из Chronos SSOT: title, description, чеклист подзадач, "
            "скоуп файлов и текущий шаг. Без этого вызова работа над задачей не начата — "
            "ты не знаешь что делать. С session/agent — атомарный lease из очереди Ready → In Progress."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "session": {"type": "string"},
                "agent": {"type": "string"},
            },
        },
    },
    {
        "name": "search_tasks",
        "description": "Search tasks by keyword.",
        "inputSchema": {
            "type": "object",
            "required": ["query"],
            "properties": {
                "query": {"type": "string"},
                "project": {"type": "string"},
                "limit": {"type": "number"},
            },
        },
    },
    {
        "name": "finalize_task",
        "description": (
            "Единственный путь в Done. "
            "Сначала прогоняет ВСЕ гейты (Zero-Trust): если хоть один упал — задача уходит в Blocked, Done не пишется. "
            "Только при 100%% зелёных гейтах: проверяет сабтаски, ставит completed_at, пишет аудит. "
            "skip_gates=true только вместе с force=true (требует reason)."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string"},
                "summary": {"type": "string"},
                "force": {"type": "boolean"},
                "reason": {"type": "string"},
                "cwd": {"type": "string"},
                "skip_gates": {"type": "boolean"},
                "session": {
                    "type": "string",
                    "description": "ID сессии агента: PASS снимка засчитывается только своей сессии",
                },
            },
        },
    },
    {
        "name": "audit_tasks",
        "description": "Застрявшие задачи: stale In Progress (старше stale_days дней) + Blocked (ADR-0006).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "string"},
                "stale_days": {"type": "number"},
            },
        },
    },
    {
        "name": "run_gate",
        "description": (
            "Запускает один TALOS-гейт по имени (из talos.yaml). "
            "При провале автоматически переводит активную задачу в Blocked с причиной. "
            "При успехе и задача была в Blocked — снимает блок, возвращает в In Progress. "
            "Встроенные имена: test_tamper_guard, unit_tests, ast_security_guard, "
            "quality_guard, god_file_guard."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["gate"],
            "properties": {
                "gate": {"type": "string", "description": "Имя гейта из talos.yaml"},
                "task_id": {"type": "string", "description": "ID задачи (по умолчанию: активная)"},
                "cwd": {"type": "string", "description": "Рабочая директория для talos.yaml"},
                "session": {
                    "type": "string",
                    "description": "ID сессии агента (записывается в Verifier для lease-проверки снимка)",
                },
            },
        },
    },
    {
        "name": "run_all_gates",
        "description": (
            "Прогоняет ВСЕ гейты из talos.yaml последовательно. "
            "При первом fail_fast провале — задача уходит в Blocked, дальнейшие гейты пропускаются. "
            "При 100%% успехе — если задача в Blocked, снимает блок -> In Progress. "
            "Единственный правильный способ проверить готовность к finalize_task."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string", "description": "ID задачи (по умолчанию: активная)"},
                "cwd": {"type": "string", "description": "Рабочая директория для talos.yaml"},
                "session": {
                    "type": "string",
                    "description": "ID сессии агента (записывается в Verifier для lease-проверки снимка)",
                },
            },
        },
    },
    {
        "name": "suggest_improvements",
        "description": (
            "Сгенерировать детерминированные предложения по улучшению кодовой базы (Code Advisor). "
            "Анализирует приближение к god-файлам (SLOC > 200/350), разрывы тестового покрытия, "
            "нарушения гексагональных границ ядра, незакрытые TODO и дефицит статической типизации. "
            "Возвращает ранжированный отчёт P0/P1/P2 с конкретными файлами и инструкциями по исправлению."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "Путь к директории или модулю для анализа (по умолчанию: корень проекта).",
                },
                "category": {
                    "type": "string",
                    "description": "Фильтр категории (архитектура, тесты, качество, типизация).",
                },
            },
        },
    },
    {
        "name": "enhance_prompt",
        "description": (
            "Преобразовать сырой пользовательский промпт в строгое инженерное ТЗ (Prompt Enhancer). "
            "Автоматически выявляет тип задачи (feature, bugfix, refactoring, security, optimization), "
            "инъецирует обязательные инварианты TALOS (дифф <= 250 строк, SLOC <= 350, чистое ядро без I/O, без Any), "
            "формирует TDD-план верификации и пошаговый DAG реализации."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["prompt"],
            "properties": {
                "prompt": {
                    "type": "string",
                    "description": "Исходный сырой промпт или описание задачи.",
                },
                "intent": {
                    "type": "string",
                    "enum": ["feature", "bugfix", "refactoring", "security", "optimization"],
                    "description": "Явное переопределение намерения (необязательно).",
                },
            },
        },
    },
]
