"""
TALOS Markdown Vault Task Store.
Управляет Markdown-файлами задач по 7-колоночной Kanban модели:
Triage -> Todo -> Ready -> In Progress -> Blocked / Review -> Done.
"""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Dict, List, Optional
import yaml

from .base import BaseTaskStore, Subtask, TaskCard

# Канонический список колонок жизненного цикла
KANBAN_COLUMNS = [
    "Triage",       # Сортировка/Бэклог — новые задачи и идеи
    "Todo",         # К выполнению — задачи, которые планируются в работу
    "Ready",        # Готово к запуску — задачи, готовые для подхвата агентами
    "In Progress",  # В работе — активные задачи, залоченные агентами
    "Blocked",      # Заблокировано — ожидающие вмешательства человека или процессов
    "Review",       # Ревью — ожидающие проверки гейтами или супервизором
    "Done",         # Готово — завершенные задачи
]


class MarkdownVaultTaskStore(BaseTaskStore):
    def __init__(self, root_dir: str | Path):
        self.root = Path(root_dir).resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        # Создаем все 7 колонок канбана
        for col in KANBAN_COLUMNS:
            (self.root / col).mkdir(parents=True, exist_ok=True)

    def _parse_md_file(self, file_path: Path) -> Optional[TaskCard]:
        if not file_path.is_file() or not file_path.name.endswith(".md"):
            return None

        try:
            content = file_path.read_text(encoding="utf-8")
        except Exception:
            return None

        frontmatter: dict = {}
        body = content

        if content.startswith("---"):
            parts = content.split("---", 2)
            if len(parts) >= 3:
                try:
                    frontmatter = yaml.safe_load(parts[1]) or {}
                    body = parts[2]
                except Exception:
                    pass

        task_id = str(frontmatter.get("id", file_path.stem))
        title = frontmatter.get("title", file_path.stem)
        status = frontmatter.get("status", file_path.parent.name)
        priority = frontmatter.get("priority", "medium")
        invariants = frontmatter.get("invariants", [])
        gates = frontmatter.get("gates", [])
        phase = frontmatter.get("phase")

        # Парсинг подзадач из чеклиста
        subtasks: List[Subtask] = []
        for line in body.splitlines():
            line_str = line.strip()
            if line_str.startswith("- [ ]") or line_str.startswith("- [x]") or line_str.startswith("- [X]"):
                is_done = line_str.startswith("- [x]") or line_str.startswith("- [X]")
                st_title = line_str[5:].strip()
                st_id = f"subtask_{len(subtasks) + 1}"
                subtasks.append(Subtask(id=st_id, title=st_title, done=is_done))

        return TaskCard(
            id=task_id,
            title=title,
            status=status,
            description=body.strip(),
            invariants=invariants,
            gates=gates,
            subtasks=subtasks,
            phase=phase,
            priority=priority,
            raw_path=str(file_path),
        )

    def list_tasks(self, status: Optional[str] = None) -> List[TaskCard]:
        tasks: List[TaskCard] = []
        patterns = []
        if status:
            patterns.append(f"{status}/*.md")
            if status == "Todo":
                patterns.append("To Do/*.md")
            elif status == "To Do":
                patterns.append("Todo/*.md")
        else:
            patterns.append("*/*.md")

        seen_paths = set()
        for pat in patterns:
            for md_file in self.root.glob(pat):
                if md_file in seen_paths:
                    continue
                seen_paths.add(md_file)
                card = self._parse_md_file(md_file)
                if card:
                    tasks.append(card)
        return tasks

    def get_task(self, task_id: str) -> Optional[TaskCard]:
        for md_file in self.root.glob("*/*.md"):
            card = self._parse_md_file(md_file)
            if card and (card.id == task_id or card.title == task_id or md_file.stem == task_id):
                return card
        return None

    def get_active_task(self) -> Optional[TaskCard]:
        in_prog = self.list_tasks(status="In Progress")
        return in_prog[0] if in_prog else None

    def get_ready_candidates(self) -> List[TaskCard]:
        """Возвращает задачи, готовые для подхвата агентами (сначала Ready, затем In Progress, затем Todo)."""
        ready = self.list_tasks(status="Ready")
        in_prog = self.list_tasks(status="In Progress")
        todo = self.list_tasks(status="Todo")
        return ready + in_prog + todo

    def get_kanban_summary(self) -> Dict[str, int]:
        summary = {col: 0 for col in KANBAN_COLUMNS}
        for col in KANBAN_COLUMNS:
            summary[col] = len(self.list_tasks(status=col))
        return summary

    def set_task_status(self, task_id: str, new_status: str) -> bool:
        card = self.get_task(task_id)
        if not card or not card.raw_path:
            return False

        current_path = Path(card.raw_path)
        # Нормализация To Do -> Todo если колонка Todo
        target_dir_name = new_status
        if new_status == "To Do" and (self.root / "Todo").exists():
            target_dir_name = "Todo"

        dest_dir = self.root / target_dir_name
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest_path = dest_dir / current_path.name

        # Обновляем frontmatter
        try:
            content = current_path.read_text(encoding="utf-8")
            if content.startswith("---"):
                parts = content.split("---", 2)
                if len(parts) >= 3:
                    fm = yaml.safe_load(parts[1]) or {}
                    fm["status"] = target_dir_name
                    new_fm_str = yaml.dump(fm, allow_unicode=True, default_flow_style=False)
                    content = f"---\n{new_fm_str}---\n{parts[2]}"
            dest_path.write_text(content, encoding="utf-8")
            if current_path != dest_path:
                current_path.unlink()
            return True
        except Exception:
            return False

    def update_subtask(self, task_id: str, subtask_title_or_id: str, done: bool) -> bool:
        card = self.get_task(task_id)
        if not card or not card.raw_path:
            return False

        path = Path(card.raw_path)
        content = path.read_text(encoding="utf-8")
        lines = content.splitlines()
        updated = False

        for i, line in enumerate(lines):
            line_str = line.strip()
            if line_str.startswith("- [ ]") or line_str.startswith("- [x]") or line_str.startswith("- [X]"):
                st_text = line_str[5:].strip()
                if subtask_title_or_id in st_text or subtask_title_or_id in line:
                    mark = "x" if done else " "
                    indent = line[: len(line) - len(line.lstrip())]
                    lines[i] = f"{indent}- [{mark}] {st_text}"
                    updated = True
                    break

        if updated:
            path.write_text("\n".join(lines) + "\n", encoding="utf-8")
            return True
        return False
