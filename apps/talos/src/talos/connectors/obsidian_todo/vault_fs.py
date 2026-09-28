"""VaultFS — файловый адаптер Obsidian Vault для подсистемы obsidian-todo.

Структура хранилища::

    <vaultPath>/
      Projects/
        _index.md, _config.json, _changelog.md, _dashboard.md
        <ProjectName>/
          _project.md          # frontmatter: id, name, color, position, columns[]
          _kanban.md           # генерируемый kanban-plugin-доска
          To Do/Task.md        # карточки задач с frontmatter
          In Progress/Task.md
          Done/Task.md

Единственный слой с хостовым I/O в подсистеме: чистая логика (типы, схожесть,
чекбоксы, резолвер проектов, генерация changelog/дашборда) живёт в соседних
модулях и тестируется in-memory.

Контрактные инварианты:
- id задач — UUID, стабильны при переименованиях и перемещениях карточек;
- инвариант неделимости: создание «Фаза N …» без force=True запрещено;
- инвариант завершения: перенос в Done/finalize с незакрытыми подзадачами или
  непроставленными чекбоксами описания запрещён без force=True;
- bidirectional sync: чекбоксы тела карточки приоритетнее frontmatter при чтении.
"""

from __future__ import annotations

import json
import os
import re
import time
from dataclasses import replace
from pathlib import Path
from typing import Any

import frontmatter

from .changelog import detect_aegis_root, sync_all_changelogs
from .dashboard import sync_dashboard
from .git_cli import get_git_metadata
from .project_resolver import format_task_title, resolve_project
from .text_utils import (
    calculate_similarity,
    parse_markdown_checkboxes,
    remove_checkbox_line,
    sync_markdown_checkboxes,
)
from .types import (
    DEFAULT_COLUMNS,
    Column,
    Priority,
    Project,
    Subtask,
    Task,
    generate_id,
    sanitize_filename,
    sanitize_folder_name,
)

_PHASE_PATTERN = re.compile(r"^(\[.*?\]\s*)?(фаза\s*\d+|phase\s*\d+|шаг\s*\d+|step\s*\d+)", re.IGNORECASE)

_PRIORITY_WEIGHT = {"critical": 4, "high": 3, "medium": 2, "low": 1}

_RESULTS_SECTION_RE = re.compile(r"## Результаты реализации\s*([\s\S]+?)(?=\n##|$)")


class VaultFS:
    """Адаптер файлового хранилища задач Obsidian Vault.

    Args:
        vault_path: путь к хранилищу Obsidian (или прямо к каталогу Projects).
        projects_dir_name: имя каталога проектов (env ``PROJECTS_DIR_NAME``).
    """

    def __init__(self, vault_path: str, projects_dir_name: str | None = None):
        folder = projects_dir_name or os.environ.get("PROJECTS_DIR_NAME") or "Projects"
        if Path(vault_path).name.lower() == folder.lower():
            self.projects_dir = Path(vault_path)
        else:
            self.projects_dir = Path(vault_path) / folder
        self._config_cache: tuple[dict, float] | None = None

    # ── Конфигурация ────────────────────────────────────────────────────────

    def load_config(self) -> dict:
        """Читает ``_config.json`` каталога проектов (кэш 5 секунд).

        Возвращает {} при отсутствии файла. Ключи: ``aliases``,
        ``deduplication.enabled`` / ``deduplication.similarityThreshold``,
        ``gitTraceability.enabled``.
        """
        now = time.monotonic()
        if self._config_cache and now - self._config_cache[1] < 5:
            return self._config_cache[0]
        cfg_path = self.projects_dir / "_config.json"
        try:
            parsed = json.loads(cfg_path.read_text(encoding="utf-8"))
        except Exception:
            parsed = {}
        self._config_cache = (parsed, now)
        return parsed

    # ── Проекты ─────────────────────────────────────────────────────────────

    def list_projects(self) -> list[Project]:
        """Возвращает проекты (каталоги без ``.``/``_``/ARCHIVE) по позиции и имени."""
        self.projects_dir.mkdir(parents=True, exist_ok=True)
        projects: list[Project] = []
        for entry in sorted(self.projects_dir.iterdir()):
            if not entry.is_dir():
                continue
            name = entry.name
            if name.startswith(".") or name.startswith("_") or "ARCHIVE" in name.upper():
                continue
            project = self._read_project_meta(name)
            if project:
                projects.append(project)
        return sorted(projects, key=lambda p: (p.position, p.name))

    def find_project(self, query: str | None = None, cwd: str | None = None) -> Project | None:
        """Разрешает проект по запросу/алиасу/cwd; None, если не найден."""
        resolved = self.resolve_project_with_prefix(query, cwd)
        return resolved[0] if resolved else None

    def resolve_project_with_prefix(
        self, query: str | None = None, cwd: str | None = None
    ) -> tuple[Project, str | None] | None:
        """Разрешает проект и тег-префикс сабмодуля.

        Порядок: доменный резолвер (карта сабмодулей + cwd + пользовательские
        алиасы) → точное совпадение id/имени/каталога → частичное вхождение.
        """
        projects = self.list_projects()
        folders = [p.folder for p in projects]
        config = self.load_config()
        resolved = resolve_project(
            query, cwd, folders, config.get("aliases") or None
        )
        if resolved:
            for project in projects:
                if project.folder.lower() == resolved.project_folder.lower():
                    return project, resolved.prefix
        if not query or not query.strip():
            return None
        clean = query.strip().lower()
        for project in projects:
            if query == project.id or project.name.lower() == clean or project.folder.lower() == clean:
                return project, None
        for project in projects:
            if clean in project.name.lower() or clean in project.folder.lower():
                return project, None
        return None

    def create_project(self, name: str, color: str = "#4f46e5") -> Project:
        """Создаёт каталог проекта с колонками по умолчанию и ``_project.md``."""
        folder = sanitize_folder_name(name)
        project_dir = self.projects_dir / folder
        default_cols = [Column(id=generate_id(), name=col, position=pos) for col, pos in DEFAULT_COLUMNS]

        project_dir.mkdir(parents=True, exist_ok=True)
        for col in default_cols:
            (project_dir / sanitize_folder_name(col.name)).mkdir(parents=True, exist_ok=True)

        project = Project(
            id=generate_id(),
            name=name,
            folder=folder,
            color=color,
            columns=default_cols,
            created_at=_now_iso(),
            position=len(self.list_projects()),
        )
        self._write_project_meta(folder, project)
        return project

    # ── Колонки ─────────────────────────────────────────────────────────────

    def list_columns(self, project_query: str | None = None) -> list[Column]:
        """Колонки проекта либо сводные колонки всех проектов (с board_id)."""
        if project_query:
            project = self.find_project(project_query)
            return list(project.columns) if project else []
        result: list[Column] = []
        for project in self.list_projects():
            for col in project.columns:
                result.append(replace(col, board_id=project.id))
        return result

    def create_column(self, project_query: str, name: str) -> Column:
        """Добавляет колонку (подкаталог) в проект и обновляет ``_project.md``."""
        project = self.find_project(project_query)
        if not project:
            raise ValueError(f"Project not found: {project_query}")
        (self.projects_dir / project.folder / sanitize_folder_name(name)).mkdir(parents=True, exist_ok=True)
        max_pos = max((c.position for c in project.columns), default=-1)
        new_col = Column(id=generate_id(), board_id=project.id, name=name, position=max_pos + 1)
        project.columns.append(new_col)
        self._write_project_meta(project.folder, project)
        return new_col

    # ── Задачи ──────────────────────────────────────────────────────────────

    def list_tasks(
        self, project_query: str | None = None, column_query: str | None = None
    ) -> list[Task]:
        """Список задач (всех проектов или одного, всех колонок или одной)."""
        if project_query:
            found = self.find_project(project_query)
            projects = [found] if found else []
        else:
            projects = self.list_projects()

        tasks: list[Task] = []
        for project in projects:
            project_dir = self.projects_dir / project.folder
            if not project_dir.is_dir():
                continue
            for col_dir in sorted(project_dir.iterdir()):
                if not col_dir.is_dir() or col_dir.name.startswith("_") or col_dir.name.startswith("."):
                    continue
                col_name = col_dir.name
                if column_query:
                    match = next((c for c in project.columns if c.id == column_query), None)
                    expected = (match.name if match else column_query).lower()
                    if col_name.lower() != expected:
                        continue
                for md_file in sorted(col_dir.glob("*.md")):
                    if md_file.name.startswith("_"):
                        continue
                    task = self._read_task_file(md_file, project.name, col_name)
                    if task:
                        tasks.append(task)
        return sorted(tasks, key=lambda t: t.position)

    def find_task_by_id(self, task_id: str) -> Task | None:
        """Ищет карточку по UUID во всех проектах и колонках."""
        for task in self.list_tasks():
            if task.id == task_id:
                return task
        return None

    def create_task(
        self,
        title: str,
        project: str | None = None,
        cwd: str | None = None,
        column: str | None = None,
        description: str = "",
        priority: Priority = "medium",
        labels: list[str] | None = None,
        due_date: str | None = None,
        force: bool = False,
    ) -> dict:
        """Создаёт карточку задачи (или возвращает похожую активную при дедупликации).

        Args:
            title: заголовок задачи.
            project: имя проекта/сабмодуля; иначе автоопределение по cwd.
            cwd: рабочий каталог агента для автоопределения.
            column: целевая колонка (по умолчанию ``To Do``).
            description: markdown-тело.
            priority: low/medium/high/critical.
            labels: ярлыки.
            due_date: срок.
            force: пропустить инвариант неделимости и дедупликацию.

        Returns:
            Словарь задачи; при срабатывании дедупликации — существующая задача
            с полями ``existing``, ``similarity`` и ``message``.

        Raises:
            ValueError: проект не разрешён; заголовок нарушает инвариант
                неделимости плана (без force=True).
        """
        resolved = self.resolve_project_with_prefix(project, cwd)
        if not resolved:
            available = ", ".join(p.name for p in self.list_projects())
            raise ValueError(
                f"Проект '{project or cwd or 'undefined'}' не найден в Obsidian Vault! "
                f"Доступные проекты: {available}. Укажите имя проекта (напр. 'argus-bot', "
                f"'athena-brain', 'ops-meta') или известный сабмодуль ('hermes', 'android-farm', 'surface-recon')."
            )
        found_project, auto_prefix = resolved
        clean_title = format_task_title(title, auto_prefix)

        if not force and (_PHASE_PATTERN.match(title) or _PHASE_PATTERN.match(clean_title)):
            raise ValueError(
                "🛑 ОШИБКА ИНВАРИАНТА НЕДЕЛИМОСТИ ЗАДАЧИ (_RULES.md):\n"
                f"Запрещено создавать отдельный task-файл под фазу или шаг плана ('{title}')!\n"
                "1 фича / эпик = СТРОГО 1 карточка в Obsidian Vault.\n"
                "Все фазы и этапы оформляются заголовками H3 ('### Фаза X: ...') внутри секции "
                "'## Чеклист реализации' единой карточки, а подзадачи регистрируются через "
                "create_subtask(taskId, title) с отметкой через update_subtask. "
                "Если создание задачи с таким названием действительно необходимо, передайте force: true."
            )

        config = self.load_config()
        if not force and (config.get("deduplication") or {}).get("enabled") is not False:
            threshold = (config.get("deduplication") or {}).get("similarityThreshold", 0.75)
            for existing in self.list_tasks(found_project.name):
                if existing.column.lower() in ("in progress", "to do"):
                    similarity = calculate_similarity(clean_title, existing.title)
                    if similarity >= threshold:
                        payload = existing.to_dict()
                        payload.update(
                            {
                                "existing": True,
                                "similarity": round(similarity, 2),
                                "message": (
                                    f"[Deduplication] Найдена похожая открытая задача [{existing.id}] "
                                    f"'{existing.title}' ({round(similarity * 100)}% совпадение). "
                                    "Работа продолжена в ней. Укажите force: true для создания дубликата."
                                ),
                            }
                        )
                        return payload

        col_input = column or "To Do"
        matched = next(
            (c for c in found_project.columns if c.id == col_input or c.name.lower() == col_input.lower()),
            found_project.columns[0] if found_project.columns else None,
        )
        col_name = matched.name if matched else col_input
        target_dir = self.projects_dir / found_project.folder / sanitize_folder_name(col_name)
        target_dir.mkdir(parents=True, exist_ok=True)

        task_id = generate_id()
        base_fname = sanitize_filename(clean_title) or "task"
        file_path = target_dir / f"{base_fname}.md"
        if file_path.exists():
            file_path = target_dir / f"{base_fname} ({task_id[:6]}).md"

        task = Task(
            id=task_id,
            project=found_project.name,
            column=col_name,
            status=col_name,
            title=clean_title,
            description=description,
            priority=priority,
            labels=list(labels or []),
            created_at=_now_iso(),
            completed_at=_now_iso() if col_name.lower() == "done" else None,
            due_date=due_date,
            submodule=auto_prefix.strip("[]") if auto_prefix else None,
            position=len(list(target_dir.glob("*.md"))),
            file_path=str(file_path),
        )
        self._write_task_file(task)
        return task.to_dict()

    def update_task(self, task_id: str, updates: dict) -> dict:
        """Обновляет карточку: поля frontmatter, колонка (с переносом файла), заголовок.

        Перенос в Done при незавершённых подзадачах без ``force`` запрещён;
        переход Done↔активная управляет ``completed_at``; переход в Done
        триггерит синхронизацию дашборда и changelog'ов.
        """
        task = self._require_task(task_id)
        project = self._require_project(task.project)

        old_path = Path(task.file_path) if task.file_path else None
        old_col = task.column

        new_col = task.column
        raw_col = updates.get("column") or updates.get("status") or updates.get("columnId")
        if raw_col:
            match = next(
                (c for c in project.columns if c.id == raw_col or c.name.lower() == str(raw_col).lower()),
                None,
            )
            new_col = match.name if match else str(raw_col)

        new_title = str(updates["title"]).strip() if updates.get("title") else task.title
        new_completed = task.completed_at
        if updates.get("completed_at") is not None:
            new_completed = updates["completed_at"]
        elif updates.get("completedAt") is not None:
            new_completed = updates["completedAt"]
        elif new_col.lower() == "done" and old_col.lower() != "done":
            incomplete = task.incomplete_subtasks()
            if incomplete and not updates.get("force"):
                raise ValueError(_incomplete_subtasks_error(task, incomplete))
            new_completed = _now_iso()
        elif new_col.lower() != "done" and old_col.lower() == "done":
            new_completed = None

        target_dir = self.projects_dir / project.folder / sanitize_folder_name(new_col)
        target_dir.mkdir(parents=True, exist_ok=True)

        target_path = old_path
        needs_move = new_col != old_col
        needs_rename = new_title != task.title
        if (needs_move or needs_rename) and old_path:
            base_fname = sanitize_filename(new_title) or "task"
            candidate = target_dir / f"{base_fname}.md"
            if candidate != old_path:
                if candidate.exists():
                    candidate = target_dir / f"{base_fname} ({task.id[:6]}).md"
                old_path.unlink(missing_ok=True)
            target_path = candidate
        target_path = target_path or (target_dir / f"{sanitize_filename(new_title) or 'task'}.md")

        updated = replace(
            task,
            title=new_title,
            column=new_col,
            status=new_col,
            priority=updates.get("priority", task.priority),
            labels=updates["labels"] if "labels" in updates else task.labels,
            description=updates["description"] if "description" in updates else task.description,
            completed_at=new_completed,
            due_date=updates["due_date"] if "due_date" in updates else task.due_date,
            file_path=str(target_path),
            tokens_in=updates.get("tokens_in", task.tokens_in),
            tokens_out=updates.get("tokens_out", task.tokens_out),
            cost_est=updates.get("cost_est", task.cost_est),
            duration_sec=updates.get("duration_sec", task.duration_sec),
        )
        self._write_task_file(updated)

        if new_col.lower() == "done" and old_col.lower() != "done":
            self._safe(self.sync_dashboard)
            self._safe(self.sync_changelog)
        return updated.to_dict()

    def delete_task(self, task_id: str) -> None:
        """Удаляет файл карточки задачи."""
        task = self.find_task_by_id(task_id)
        if not task or not task.file_path:
            raise ValueError(f"Task not found: {task_id}")
        Path(task.file_path).unlink(missing_ok=True)

    def finalize_task(
        self,
        task_id: str,
        summary: str | None = None,
        cwd: str | None = None,
        tokens_in: int | None = None,
        tokens_out: int | None = None,
        cost_est: float | None = None,
        duration_sec: float | None = None,
        force: bool = False,
    ) -> dict:
        """Атомарно закрывает задачу: инварианты, git-метаданные, телеметрия, Done.

        Проверяет, что все подзадачи и чекбоксы описания выполнены (иначе
        исключение без ``force``); дополняет описание секциями «Результаты
        реализации», git-метаданными (ветка/коммит cwd) и телеметрией
        (стоимость по умолчанию: $3/1M промпт + $15/1M завершение); ставит
        ``completed_at``, закрывает подзадачи, синхронизирует _kanban.md,
        _dashboard.md и changelog'ы.
        """
        task = self._require_task(task_id)

        incomplete = task.incomplete_subtasks()
        if incomplete and not force:
            raise ValueError(_incomplete_subtasks_error(task, incomplete))

        unchecked = len(re.findall(r"^[ \t]*- \[ \]", task.description, flags=re.MULTILINE))
        if unchecked and not force:
            raise ValueError(
                f"[IncompleteChecklistError] 🛑 ЗАПРЕЩЕНО закрывать задачу с невыполненным чеклистом! "
                f"В описании задачи \"{task.title}\" (ID: {task_id}) обнаружено {unchecked} невыполненных "
                "чекбоксов (- [ ]). Отметьте выполненные пункты чеклиста или передайте force: true "
                "при осознанном принудительном закрытии."
            )

        config = self.load_config()
        description = task.description
        if summary and summary.strip():
            header = "## Результаты реализации\n\n" + summary.strip()
            description = f"{description.strip()}\n\n{header}" if description.strip() else header

        if (config.get("gitTraceability") or {}).get("enabled") is not False:
            git = get_git_metadata(cwd)
            if git and (git.commit or git.branch):
                parts = []
                if git.commit:
                    parts.append(f"- **Коммит:** `{git.commit}`")
                if git.branch:
                    dirty_note = " *(есть незакоммиченные изменения)*" if git.dirty else ""
                    parts.append(f"- **Ветка:** `{git.branch}`{dirty_note}")
                parts.append(f"- **Дата:** `{_now_iso()}`")
                description = f"{description.strip()}\n\n## Метаданные завершения (Git)\n" + "\n".join(parts)

        cost = cost_est
        if cost is None and (tokens_in is not None or tokens_out is not None):
            in_cost = (tokens_in or 0) * 3.0 / 1_000_000
            out_cost = (tokens_out or 0) * 15.0 / 1_000_000
            cost = round(in_cost + out_cost, 4)

        telemetry_parts = []
        if tokens_in is not None:
            telemetry_parts.append(f"- **Tokens In:** {tokens_in:,}")
        if tokens_out is not None:
            telemetry_parts.append(f"- **Tokens Out:** {tokens_out:,}")
        if cost is not None:
            telemetry_parts.append(f"- **Cost Est:** ${cost:.4f}")
        if duration_sec is not None:
            telemetry_parts.append(f"- **Duration:** {duration_sec}s")
        if telemetry_parts:
            description = f"{description.strip()}\n\n## Метаданные завершения (Телеметрия)\n" + "\n".join(telemetry_parts)

        if incomplete and force:
            description = (
                f"{description.strip()}\n\n> ⚠️ **Внимание:** Задача закрыта принудительно "
                f"(force: true) с {len(incomplete)} незавершёнными подзадачами."
            )

        updated = self.update_task(
            task_id,
            {
                "column": "Done",
                "status": "Done",
                "completed_at": _now_iso(),
                "description": description,
                "tokens_in": tokens_in,
                "tokens_out": tokens_out,
                "cost_est": cost,
                "duration_sec": duration_sec,
                "force": True,
            },
        )
        finalized = self._require_task(task_id)
        finalized = replace(finalized, subtasks=[replace(s, done=True) for s in finalized.subtasks])
        self._write_task_file(finalized)
        self._safe(lambda: self.sync_project_kanban(finalized.project))
        self._safe(self.sync_dashboard)
        self._safe(self.sync_changelog)
        return {**updated, "subtasks": [{"id": s.id, "title": s.title, "done": True, "position": s.position} for s in finalized.subtasks]}

    # ── Синхронизации и аудит ───────────────────────────────────────────────

    def sync_dashboard(self) -> str:
        """Перегенерирует корневой ``_dashboard.md`` Vault."""
        return sync_dashboard(self.projects_dir)

    def sync_changelog(self, custom_aegis_root: str | None = None) -> dict:
        """Синхронизирует ``_changelog.md`` Vault и ``docs/CHANGELOG.md`` модулей."""
        all_tasks = self.list_tasks()
        result = sync_all_changelogs(self.projects_dir, custom_aegis_root or detect_aegis_root(), all_tasks)
        return {
            "vaultChangelogPath": result.vault_changelog_path,
            "moduleChangelogPaths": result.module_changelog_paths,
            "totalDoneTasks": result.total_done_tasks,
            "updatedAt": result.updated_at,
        }

    def audit_tasks(self, project_query: str | None = None) -> dict:
        """Аудит колонки In Progress: заброшенные задачи старше 24 часов."""
        tasks = self.list_tasks(project_query, "In Progress")
        stale = [
            t
            for t in tasks
            if t.created_at and _age_hours(t.created_at) > 24
        ]
        message = (
            "Отлично: нет незавершённых задач в 'In Progress'."
            if not tasks
            else f"Внимание: обнаружено {len(tasks)} задач в 'In Progress' "
            f"(из них {len(stale)} старше 24ч). Завершите их через finalize_task."
        )
        return {
            "inProgress": [t.to_dict() for t in tasks],
            "count": len(tasks),
            "staleCount": len(stale),
            "message": message,
        }

    def get_project_overview(self, project_query: str, limit_done: int = 5) -> dict:
        """Сводка проекта одним вызовом: счётчики, In Progress с прогрессом, топ To Do, недавний Done."""
        project = self.find_project(project_query)
        if not project:
            raise ValueError(f"Project not found: {project_query}")
        all_tasks = self.list_tasks(project.name)

        counts: dict[str, int] = {c.name: 0 for c in project.columns}
        in_prog: list[Task] = []
        todo: list[Task] = []
        done: list[Task] = []
        for task in all_tasks:
            col = task.column or task.status or "To Do"
            counts[col] = counts.get(col, 0) + 1
            key = col.lower()
            if key == "in progress":
                in_prog.append(task)
            elif key == "to do":
                todo.append(task)
            elif key == "done":
                done.append(task)

        def by_priority(t: Task) -> int:
            return _PRIORITY_WEIGHT.get(t.priority, 0)
        in_prog.sort(key=by_priority, reverse=True)
        todo.sort(key=by_priority, reverse=True)

        done.sort(key=lambda t: t.completed_at or "", reverse=True)
        recent_done = []
        for task in done[:limit_done]:
            match = _RESULTS_SECTION_RE.search(task.description)
            if match:
                snippet = match.group(1).strip()[:300]
            elif task.description:
                snippet = task.description.strip()[:200]
            else:
                snippet = None
            recent_done.append(
                {
                    "id": task.id,
                    "title": task.title,
                    "completed_at": task.completed_at,
                    "submodule": task.submodule,
                    "summary": snippet,
                }
            )

        return {
            "project": project.name,
            "totalTasks": len(all_tasks),
            "counts": counts,
            "inProgress": [
                {
                    "id": t.id,
                    "title": t.title,
                    "priority": t.priority,
                    "submodule": t.submodule,
                    "subtasksProgress": (
                        f"{sum(1 for s in t.subtasks if s.done)}/{len(t.subtasks)}"
                        if t.subtasks
                        else "none"
                    ),
                    "created_at": t.created_at,
                }
                for t in in_prog
            ],
            "urgentToDo": [
                {"id": t.id, "title": t.title, "priority": t.priority, "submodule": t.submodule}
                for t in todo[:5]
            ],
            "recentDone": recent_done,
        }

    def search_tasks(self, query: str, project_query: str | None = None, limit: int = 10) -> list[dict]:
        """Поиск по заголовку (10), ярлыкам (5) и описанию (2) со сниппетом."""
        q = query.lower().strip()
        matches = []
        for task in self.list_tasks(project_query):
            title = task.title.lower()
            labels = " ".join(task.labels).lower()
            description = task.description or ""
            score = 0
            if q in title:
                score += 10
            if q in labels:
                score += 5
            if q in description.lower():
                score += 2
            if score:
                idx = description.lower().find(q)
                if idx != -1:
                    start = max(0, idx - 40)
                    end = min(len(description), idx + len(q) + 60)
                    snippet = "..." + description[start:end].replace("\n", " ") + "..."
                else:
                    snippet = (description[:100].replace("\n", " ")) if description else ""
                payload = task.to_dict()
                payload["snippet"] = snippet
                payload["score"] = score
                matches.append(payload)
        matches.sort(key=lambda m: m["score"], reverse=True)
        return matches[:limit]

    def sync_project_kanban(self, project_name: str) -> None:
        """Перегенерирует ``_kanban.md`` проекта (kanban-plugin: basic)."""
        project = self.find_project(project_name)
        if not project:
            return
        proj = self.projects_dir / project.folder

        def files(rel: str) -> list[str]:
            directory = proj / rel
            if not directory.is_dir():
                return []
            return sorted(f.name for f in directory.glob("*.md") if not f.name.startswith("_"))

        lines = ["---", "kanban-plugin: basic", "---", "", "## To Do", ""]
        lines += [
            f"- [ ] [[Projects/{project.folder}/To Do/{Path(f).stem}|{Path(f).stem}]]" for f in files("To Do")
        ]
        lines += ["", "## In Progress", ""]
        lines += [
            f"- [ ] [[Projects/{project.folder}/In Progress/{Path(f).stem}|{Path(f).stem}]]"
            for f in files("In Progress")
        ]
        lines += ["", "## Done", ""]
        lines += [
            f"- [x] [[Projects/{project.folder}/Done/{Path(f).stem}|{Path(f).stem}]]" for f in files("Done")
        ]
        lines += ["", "%% kanban:settings", "```", '{"kanban-plugin":"basic"}', "```", "%%", ""]
        (proj / "_kanban.md").write_text("\n".join(lines), encoding="utf-8")

    # ── Подзадачи ───────────────────────────────────────────────────────────

    def list_subtasks(self, task_id: str) -> list[dict]:
        """Подзадачи карточки (frontmatter + чекбоксы тела)."""
        task = self.find_task_by_id(task_id)
        return [
            {"id": s.id, "title": s.title, "done": s.done, "position": s.position}
            for s in (task.subtasks if task else [])
        ]

    def create_subtask(self, task_id: str, title: str) -> dict:
        """Добавляет подзадачу в конец списка и синхронизирует чекбоксы тела."""
        task = self._require_task(task_id)
        subtask = Subtask(id=generate_id(), title=title.strip(), done=False, position=len(task.subtasks))
        task.subtasks.append(subtask)
        self._write_task_file(task)
        return {"id": subtask.id, "title": subtask.title, "done": subtask.done, "position": subtask.position}

    def update_subtask(
        self,
        task_id: str,
        subtask_id: str | int,
        done: bool = False,
        title: str | None = None,
    ) -> dict:
        """Обновляет подзадачу (статус/переименование) с вычисткой чекбокса при переименовании."""
        task = self._require_task(task_id)
        sub = next((s for s in task.subtasks if str(s.id) == str(subtask_id)), None)
        if not sub:
            raise ValueError(f"Subtask not found in task {task.id}: {subtask_id}")
        previous = sub.title
        sub.done = done
        if title is not None:
            sub.title = title.strip()
        if title is not None and previous.lower() != sub.title.lower():
            task.description = remove_checkbox_line(task.description, previous)
        self._write_task_file(task)
        return {"id": sub.id, "title": sub.title, "done": sub.done, "position": sub.position}

    def delete_subtask(self, task_id: str, subtask_id: str | int) -> None:
        """Удаляет подзадачу и её строку чеклиста из тела карточки."""
        task = self._require_task(task_id)
        removed = next((s for s in task.subtasks if str(s.id) == str(subtask_id)), None)
        task.subtasks = [s for s in task.subtasks if str(s.id) != str(subtask_id)]
        if removed:
            task.description = remove_checkbox_line(task.description, removed.title)
        self._write_task_file(task)

    # ── Ярлыки ──────────────────────────────────────────────────────────────

    def list_labels(self, project_query: str | None = None) -> list[dict]:
        """Уникальные ярлыки задач проекта (или всех проектов)."""
        labels: dict[str, None] = {}
        for task in self.list_tasks(project_query):
            for label in task.labels:
                labels.setdefault(label, None)
        return [{"name": name} for name in labels]

    def create_label(self, project_query: str, name: str, color: str | None = None) -> dict:
        """Декларирует ярлык (obsidian-todo хранит ярлыки на карточках)."""
        return {"name": name, "color": color}

    def set_task_labels(self, task_id: str, labels: list[str]) -> dict:
        """Перезаписывает ярлыки карточки."""
        return self.update_task(task_id, {"labels": list(labels)})

    # ── Внутренние методы ───────────────────────────────────────────────────

    def _read_project_meta(self, folder_name: str) -> Project | None:
        meta_path = self.projects_dir / folder_name / "_project.md"
        if meta_path.exists():
            try:
                post = frontmatter.load(str(meta_path))
                data: dict[str, Any] = post.metadata
                columns_data = data.get("columns")
                if isinstance(columns_data, list) and columns_data:
                    columns = [
                        Column(
                            id=str(c.get("id") or generate_id()),
                            name=str(c.get("name") or "Column"),
                            position=int(c.get("position", idx)),
                        )
                        for idx, c in enumerate(columns_data)
                    ]
                else:
                    columns = [Column(id=generate_id(), name=n, position=p) for n, p in DEFAULT_COLUMNS]
                return Project(
                    id=str(data.get("id") or generate_id()),
                    name=str(data.get("name") or folder_name),
                    folder=folder_name,
                    color=str(data.get("color") or "#4f46e5"),
                    position=int(data.get("position") or 0),
                    created_at=str(data.get("created_at") or ""),
                    columns=columns,
                )
            except Exception:
                return None
        # Фолбэк: проект без _project.md — выводим из каталога
        return Project(
            id=generate_id(),
            name=folder_name,
            folder=folder_name,
            created_at=_now_iso(),
            columns=[Column(id=generate_id(), name=n, position=p) for n, p in DEFAULT_COLUMNS],
        )

    def _write_project_meta(self, folder_name: str, project: Project) -> None:
        meta_path = self.projects_dir / folder_name / "_project.md"
        frontmatter_data: dict[str, Any] = {
            "id": project.id,
            "name": project.name,
            "color": project.color,
            "position": project.position,
            "created_at": project.created_at,
            "columns": [
                {"id": c.id, "name": c.name, "position": c.position} for c in project.columns
            ],
        }
        body = "\n".join(
            [
                f"# Project: {project.name}",
                "",
                f"**ID:** `{project.id}`  ",
                f"**Color:** `{project.color}`  ",
                f"**Created:** {project.created_at}  ",
                "",
                "## Columns",
                "",
                *[f"- **{c.name}** (pos: {c.position})" for c in project.columns],
                "",
            ]
        )
        post = frontmatter.Post(body, **frontmatter_data)
        meta_path.write_text(frontmatter.dumps(post), encoding="utf-8")

    def _read_task_file(self, file_path: Path, default_project: str, default_column: str) -> Task | None:
        try:
            post = frontmatter.load(str(file_path))
        except Exception:
            return None
        raw_metadata: Any = post.metadata
        data: dict[str, Any] = dict(raw_metadata) if isinstance(raw_metadata, dict) else {}
        body = post.content.strip()

        h1 = re.match(r"^#\s+(.+)[ \t]*\r?\n", body)
        title_from_header = ""
        if h1:
            title_from_header = h1.group(1).strip()
            body = body[h1.end() :].strip()

        subtasks_idx = body.find("## Subtasks")
        if subtasks_idx != -1:
            body = body[:subtasks_idx].strip()

        subtasks: list[Subtask] = []
        subtasks_raw = data.get("subtasks")
        if isinstance(subtasks_raw, list):
            for idx, s in enumerate(subtasks_raw):
                if isinstance(s, dict):
                    subtasks.append(
                        Subtask(
                            id=str(s.get("id") or str(idx + 1)),
                            title=str(s.get("title") or ""),
                            done=bool(s.get("done")),
                            position=int(s.get("position", idx)),
                        )
                    )

        # Двусторонняя синхронизация: чекбоксы тела приоритетнее frontmatter
        for checkbox in parse_markdown_checkboxes(body):
            existing = next(
                (s for s in subtasks if s.title.strip().lower() == checkbox.title.strip().lower()),
                None,
            )
            if existing:
                existing.done = checkbox.done
            else:
                subtasks.append(
                    Subtask(id=str(len(subtasks) + 1), title=checkbox.title, done=checkbox.done, position=len(subtasks))
                )

        def num(key: str) -> float | None:
            value = data.get(key)
            if value is None or value == "":
                return None
            try:
                return float(str(value))
            except (ValueError, TypeError):
                return None

        labels_raw = data.get("labels")
        labels = [str(x) for x in labels_raw] if isinstance(labels_raw, list) else []

        tokens_in_raw = data.get("tokens_in")
        tokens_out_raw = data.get("tokens_out")
        position_raw = data.get("position")

        return Task(
            id=str(data.get("id") or generate_id()),
            project=str(data.get("project") or default_project),
            column=str(data.get("column") or data.get("status") or default_column),
            status=str(data.get("status") or data.get("column") or default_column),
            title=title_from_header or file_path.stem,
            description=body,
            priority=str(data.get("priority") or "medium"),
            labels=labels,
            subtasks=subtasks,
            created_at=str(data.get("created_at") or ""),
            completed_at=str(data["completed_at"]) if data.get("completed_at") else None,
            due_date=str(data["due_date"]) if data.get("due_date") else None,
            submodule=str(data["submodule"]) if data.get("submodule") else None,
            position=int(str(position_raw)) if position_raw is not None else 0,
            file_path=str(file_path),
            tokens_in=int(str(tokens_in_raw)) if tokens_in_raw is not None else None,
            tokens_out=int(str(tokens_out_raw)) if tokens_out_raw is not None else None,
            cost_est=num("cost_est"),
            duration_sec=num("duration_sec"),
        )

    def _write_task_file(self, task: Task) -> None:
        if not task.file_path:
            raise ValueError(f"Cannot write task {task.id}: missing filePath")
        frontmatter_data: dict[str, Any] = {
            "id": task.id,
            "project": task.project,
            "column": task.column,
            "status": task.status,
            "priority": task.priority,
            "created_at": task.created_at,
            "completed_at": task.completed_at,
            "due_date": task.due_date,
            "position": task.position,
            "labels": list(task.labels),
            "subtasks": [
                {"id": s.id, "title": s.title, "done": s.done, "position": s.position}
                for s in task.subtasks
            ],
        }
        if task.submodule:
            frontmatter_data["submodule"] = task.submodule
        for key in ("tokens_in", "tokens_out", "cost_est", "duration_sec"):
            value = getattr(task, key)
            if value is not None:
                frontmatter_data[key] = value

        description = task.description
        if description and task.subtasks:
            description = sync_markdown_checkboxes(
                description, [(s.title, s.done) for s in task.subtasks]
            )

        body_parts = [f"# {task.title}", ""]
        if description:
            body_parts += [description, ""]

        described = {c.title.strip().lower() for c in parse_markdown_checkboxes(description or "")}
        remaining = [s for s in task.subtasks if s.title.strip().lower() not in described]
        if remaining:
            body_parts += ["## Subtasks", ""]
            body_parts += [f"- [{'x' if s.done else ' '}] {s.title}" for s in remaining]
            body_parts.append("")

        post = frontmatter.Post("\n".join(body_parts), **frontmatter_data)
        Path(task.file_path).write_text(frontmatter.dumps(post), encoding="utf-8")

    def _require_task(self, task_id: str) -> Task:
        task = self.find_task_by_id(task_id)
        if not task:
            raise ValueError(f"Task not found: {task_id}")
        return task

    def _require_project(self, name: str) -> Project:
        project = self.find_project(name)
        if not project:
            raise ValueError(f"Project not found: {name}")
        return project

    def _safe(self, operation) -> None:
        try:
            operation()
        except Exception:
            pass


def _now_iso() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat()


def _age_hours(iso_timestamp: str) -> float:
    from datetime import datetime, timezone

    try:
        created = datetime.fromisoformat(iso_timestamp.replace("Z", "+00:00"))
        return (datetime.now(timezone.utc) - created).total_seconds() / 3600
    except Exception:
        return 0.0


def _incomplete_subtasks_error(task: Task, incomplete: list[Subtask]) -> str:
    preview = "\n".join(f"  - [ ] {s.title}" for s in incomplete[:5])
    extra = f"\n  ... и ещё {len(incomplete) - 5} подзадач" if len(incomplete) > 5 else ""
    return (
        f"[IncompleteSubtasksError] 🛑 ЗАПРЕЩЕНО перемещать незавершённую задачу в Done! "
        f"В задаче \"{task.title}\" (ID: {task.id}) обнаружено {len(incomplete)} из {len(task.subtasks)} "
        f"незавершённых подзадач:\n{preview}{extra}\n\nСначала завершите подзадачи (update_subtask) "
        "или передайте force: true при осознанном принудительном закрытии."
    )
