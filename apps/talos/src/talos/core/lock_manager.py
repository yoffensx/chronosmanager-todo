"""
TALOS Distributed Session Lock Manager (Lease Service).
Предотвращает одновременное выполнение одной задачи несколькими агентами
в параллельных сессиях (Hermes, Antigravity, OpenCode, Claude Code).
"""

from __future__ import annotations

import json
import os
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple


@dataclass
class TaskLock:
    task_id: str
    agent_name: str
    session_id: str
    acquired_at: float
    expires_at: float

    @property
    def is_expired(self) -> bool:
        return time.time() > self.expires_at

    @property
    def remaining_sec(self) -> float:
        return max(0.0, self.expires_at - time.time())


class LockManager:
    def __init__(self, lock_file: str | Path = ".talos/locks.json", default_ttl_sec: int = 3600):
        self.lock_file = Path(lock_file).resolve()
        self.default_ttl = default_ttl_sec
        self.locks: Dict[str, TaskLock] = {}
        self._load()

    def _load(self) -> None:
        if not self.lock_file.exists():
            return
        try:
            with open(self.lock_file, "r", encoding="utf-8") as f:
                raw = json.load(f)
            now = time.time()
            for tid, val in raw.items():
                lock = TaskLock(**val)
                # Отсекаем протухшие аренды
                if not lock.is_expired:
                    self.locks[tid] = lock
        except Exception:
            self.locks = {}

    def _save(self) -> None:
        self.lock_file.parent.mkdir(parents=True, exist_ok=True)
        raw = {tid: asdict(lk) for tid, lk in self.locks.items() if not lk.is_expired}
        temp_file = self.lock_file.with_suffix(".tmp")
        with open(temp_file, "w", encoding="utf-8") as f:
            json.dump(raw, f, indent=2, ensure_ascii=False)
        temp_file.replace(self.lock_file)

    def acquire_lock(
        self,
        task_id: str,
        session_id: str,
        agent_name: str = "generic-agent",
        ttl_sec: Optional[int] = None,
    ) -> Tuple[bool, Optional[str]]:
        """
        Пытается захватить блокировку (аренду) на задачу.
        Если задача уже заблокирована ДРУГОЙ активной сессией — возвращает False и сообщение.
        Если это та же сессия — продлевает аренду (renew).
        """
        self._load()
        ttl = ttl_sec or self.default_ttl
        now = time.time()

        current_lock = self.locks.get(task_id)
        if current_lock and not current_lock.is_expired:
            if current_lock.session_id != session_id:
                mins_left = int(current_lock.remaining_sec / 60)
                return False, (
                    f"Задача '{task_id}' уже залочена агентом '{current_lock.agent_name}' "
                    f"(сессия '{current_lock.session_id}'). Осталось аренды: {mins_left} мин."
                )

        # Выдаем или продлеваем лок
        self.locks[task_id] = TaskLock(
            task_id=task_id,
            agent_name=agent_name,
            session_id=session_id,
            acquired_at=now,
            expires_at=now + ttl,
        )
        self._save()
        return True, None

    def release_lock(self, task_id: str, session_id: Optional[str] = None) -> bool:
        """Освобождает блокировку задачи."""
        self._load()
        if task_id not in self.locks:
            return True

        if session_id and self.locks[task_id].session_id != session_id:
            # Чужая сессия не может снять чужой лок, если он не протух
            if not self.locks[task_id].is_expired:
                return False

        del self.locks[task_id]
        self._save()
        return True

    def get_lock(self, task_id: str) -> Optional[TaskLock]:
        self._load()
        lk = self.locks.get(task_id)
        if lk and not lk.is_expired:
            return lk
        return None

    def get_session_task(self, session_id: str) -> Optional[TaskLock]:
        """Возвращает задачу, закрепленную за данной сессией."""
        self._load()
        for lk in self.locks.values():
            if lk.session_id == session_id and not lk.is_expired:
                return lk
        return None

    def is_locked(self, task_id: str, session_id: Optional[str] = None) -> bool:
        """Проверяет, заблокирована ли задача кем-то другим."""
        lk = self.get_lock(task_id)
        if not lk:
            return False
        if session_id and lk.session_id == session_id:
            return False
        return True
