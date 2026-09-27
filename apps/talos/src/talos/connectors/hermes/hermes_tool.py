"""
TALOS Native Tool for NousResearch/hermes-agent.
Позволяет экземпляру Hermes-agent взаимодействовать с TALOS без доступа к файловой системе.
"""

from __future__ import annotations

import json
import subprocess
import sys
from typing import Any, Dict, Optional


def talos_get_current_task() -> Dict[str, Any]:
    """
    Получить срез активной задачи (Windowed Slice): текущий шаг, ТЗ, чекбоксы, инварианты и блокирующие гейты.
    Использовать вместо чтения файлов плана через файловый менеджер.
    """
    cmd = [sys.executable, "-m", "talos.cli", "task", "current"]
    res = subprocess.run(cmd, capture_output=True, text=True, check=False)
    return {
        "status": "ok" if res.returncode == 0 else "error",
        "context": res.stdout,
        "error": res.stderr if res.returncode != 0 else None,
    }


def talos_tick_subtask(subtask_title: str) -> Dict[str, Any]:
    """
    Отметить подзадачу выполненной. TALOS сам обновит файл хранилища на диске.
    """
    cmd = [sys.executable, "-m", "talos.cli", "task", "tick", subtask_title]
    res = subprocess.run(cmd, capture_output=True, text=True, check=False)
    return {
        "success": res.returncode == 0,
        "output": res.stdout.strip(),
    }


def talos_verify_gates() -> Dict[str, Any]:
    """
    Запустить детерминированные гейты качества (прогон тестов, проверка отсутствия удаления тестов, AST).
    """
    cmd = [sys.executable, "-m", "talos.gates.runner", "--all"]
    res = subprocess.run(cmd, capture_output=True, text=True, check=False)
    return {
        "passed": res.returncode == 0,
        "details": res.stdout,
        "error": res.stderr if res.returncode != 0 else None,
    }
