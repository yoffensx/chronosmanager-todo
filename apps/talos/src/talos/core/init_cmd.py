"""
TALOS Repository Initializer.
Создает структуру папок, talos.yaml, шаблон задачи и выводит инструкции подключения.
"""

from __future__ import annotations

import os
from pathlib import Path


DEFAULT_TALOS_YAML = """# ===========================================================================
# TALOS Deterministic Pipeline Manifest (talos.yaml)
# ===========================================================================
version: "1.0"
name: standard-software-pipeline
description: "Universal deterministic quality gate and development pipeline"

settings:
  workspace_root: "."
  stop_on_gate_failure: true
  atomic_git_commit: true
  max_retries_per_step: 3
  task_store: "markdown"
  tasks_dir: "specs"

gates:
  test_tamper_guard:
    command: "python -m talos.gates.test_tamper --strict"
    fail_fast: true
    timeout_sec: 15

  unit_tests:
    command: "python -m unittest discover -s tests"
    fail_fast: true
    timeout_sec: 120

  ast_security_guard:
    command: "python -m talos.gates.ast_guard --strict"
    fail_fast: true
    timeout_sec: 30

steps:
  - id: analyze_requirements
    title: "Анализ требований и инвариантов задачи"
    role: analyst
    runner: script
    command: "python -m talos.cli validate"
    depends_on: []
    gates: []

  - id: generate_contracts
    title: "Генерация интерфейсов, типов и контрактов"
    role: architect
    runner: agent
    agent_driver: hermes
    depends_on: [analyze_requirements]
    gates: [ast_security_guard]

  - id: implement_core
    title: "Реализация ядра бизнес-логики"
    role: coder
    runner: agent
    agent_driver: antigravity
    depends_on: [generate_contracts]
    gates: [test_tamper_guard, unit_tests, ast_security_guard]

  - id: acceptance_gate
    title: "Финальная детерминированная верификация"
    role: supervisor
    runner: deterministic
    command: "python -m talos.gates.runner --all"
    depends_on: [implement_core]
    gates: [test_tamper_guard, unit_tests, ast_security_guard]
"""

SAMPLE_TASK_MD = """---
id: TASK-001
title: Первичная настройка и верификация модуля
status: In Progress
priority: high
phase: "Фаза 1: Инициализация"
invariants:
  - "Не удалять существующие тесты для обхода ошибок"
  - "Соблюдать строгую типизацию"
gates:
  - unit_tests
  - test_tamper_guard
---
# ТЗ: Первичная настройка
Настроить базовые модули проекта и убедиться, что все тесты проходят.

## Чеклист реализации
- [ ] Проверить структуру проекта
- [ ] Запустить базовые тесты
- [ ] Зафиксировать первоначальное состояние
"""


def init_repository() -> None:
    cwd = Path.cwd()
    print(f"\n🚀 Инициализация TALOS в директории: {cwd}")

    # 1. talos.yaml
    yaml_file = cwd / "talos.yaml"
    if not yaml_file.exists():
        yaml_file.write_text(DEFAULT_TALOS_YAML, encoding="utf-8")
        print("  ✓ Создан 'talos.yaml'")
    else:
        print("  ○ 'talos.yaml' уже существует (пропущено)")

    # 2. Папки specs/ по 7-колоночной модели
    kanban_cols = ["Triage", "Todo", "Ready", "In Progress", "Blocked", "Review", "Done"]
    for col in kanban_cols:
        col_dir = cwd / "specs" / col
        col_dir.mkdir(parents=True, exist_ok=True)
    print(f"  ✓ Создана структура папок 'specs/' ({', '.join(kanban_cols)})")

    # 3. Шаблон первой задачи
    sample_file = cwd / "specs" / "In Progress" / "01_init.md"
    if not sample_file.exists():
        sample_file.write_text(SAMPLE_TASK_MD, encoding="utf-8")
        print("  ✓ Создана начальная задача 'specs/In Progress/01_init.md'")

    # 4. .talos каталог
    (cwd / ".talos").mkdir(parents=True, exist_ok=True)
    print("  ✓ Создан каталог журнала '.talos/'")

    print("\n========================================================")
    print("🎉 TALOS успешно развернут!")
    print("========================================================")
    print("📋 Как сказать ИИ использовать TALOS:")
    print("Добавьте в системные правила (AGENTS.md, .cursorrules или промпт):")
    print("-" * 56)
    print("ПРАВИЛО РАБОТЫ ПОД TALOS:")
    print("1. В начале каждого хода вызови: `talos task current`")
    print("2. Работай строго над первой незавершенной подзадачей.")
    print("3. Отметь готовность: `talos task tick \"<название подзадачи>\"`")
    print("4. Проверь детерминированные гейты: `talos gate run`")
    print("5. Запрещено модифицировать или удалять тесты для прохождения гейтов.")
    print("-" * 56)
    print("Для Hermes Agent: подключи навык из 'talos/connectors/hermes/SKILL.md'.")
    print("Для MCP в IDE: запусти 'python -m talos.connectors.mcp.server'.")
    print("========================================================\n")
