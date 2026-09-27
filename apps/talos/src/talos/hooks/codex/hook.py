"""
TALOS Status Hook for Codex / OpenAI CLI.
Session-start хук: печатает детерминированный статус DAG-пайплайна и канбана задач.

Запуск: `python -m talos.hooks.codex.hook` из корня проекта с `talos.yaml`.
Инвариант: fail-open — ошибки чтения конфигурации не должны ронять сессию агента.
"""

from __future__ import annotations

from talos.cli import TalosApp


def main() -> None:
    app = TalosApp()
    app.print_status()


if __name__ == "__main__":
    main()
