"""REST-фасад /api/* — тонкие обёртки над тем же стором, что MCP и шина (ADR-0011).

Назначение — потребители без MCP-клиента: aegis task (TUI/CLI), link_commit_task,
athena-brain. Аутентификация — сетевой периметр платформы (gateway-net), v0.3.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api", tags=["chronos-rest"])


def _store():
    from chronos_mcp.server import get_store

    return get_store()


def _card_out(card) -> dict[str, Any]:
    return {
        "id": card.id,
        "title": card.title,
        "status": card.status,
        "priority": card.priority,
        # Доска карточки: нужна потребителям для фильтрации (aegis task ls --board);
        # у старых сторов поле может отсутствовать — getattr с дефолтом.
        "board": getattr(card, "board", ""),
        "description": card.description,
        "subtasks": [{"id": s.id, "title": s.title, "done": s.done} for s in card.subtasks],
    }


class TaskIn(BaseModel):
    # Дефолт — доска домена операций; расформированные доски (DISSOLVED_BOARDS,
    # напр. aegis-platform) стор отклоняет с подсказкой доменных досок.
    project: str = "ops-meta"
    title: str = Field(min_length=1)
    column: str = "To Do"
    description: str = ""
    priority: str = "medium"
    dependency_ids: list[str] = Field(default_factory=list, alias="dependencyIds")
    aggregate_ref: str | None = Field(default=None, alias="aggregateRef")

    model_config = {"populate_by_name": True}


@router.get("/tasks")
def list_tasks(status: str | None = None) -> list[dict[str, Any]]:
    return [_card_out(c) for c in _store().list_tasks(status=status)]


@router.post("/tasks", status_code=201)
def create_task(task: TaskIn) -> dict[str, Any]:
    store = _store()
    try:
        card = store.create_task(
            project=task.project,
            title=task.title,
            column=task.column,
            description=task.description,
            priority=task.priority,
            dependency_ids=task.dependency_ids or None,
            aggregate_ref=task.aggregate_ref,
        )
    except TypeError as exc:
        # SQLite-контур не принимает aggregate_ref (десктопная схема без колонки)
        if task.aggregate_ref:
            raise HTTPException(
                status_code=400,
                detail="aggregateRef поддерживается только в PG-контуре (CHRONOS_PG_DSN)",
            ) from exc
        card = store.create_task(
            project=task.project,
            title=task.title,
            column=task.column,
            description=task.description,
            priority=task.priority,
            dependency_ids=task.dependency_ids or None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _card_out(card)


@router.get("/tasks/{task_id}")
def get_task(task_id: str) -> dict[str, Any]:
    card = _store().get_task(task_id)
    if not card:
        raise HTTPException(status_code=404, detail=f"Task {task_id} not found")
    return _card_out(card)


class MoveIn(BaseModel):
    status: str
    # Опциональная целевая доска: перенос между существующими досками
    # (распределение по доменным доскам), без создания новых.
    project: str | None = None


@router.post("/tasks/{task_id}/move")
def move_task(task_id: str, body: MoveIn) -> dict[str, Any]:
    if body.project:
        try:
            return _store().move_task_to_board(task_id, body.project, body.status)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not _store().set_task_status(task_id, body.status):
        raise HTTPException(status_code=404, detail=f"Task {task_id} not found")
    return {"id": task_id, "status": body.status}


class DoneIn(BaseModel):
    summary: str | None = None
    force: bool = False


@router.post("/tasks/{task_id}/done")
def done_task(task_id: str, body: DoneIn) -> dict[str, Any]:
    try:
        return _store().finalize_task(task_id, summary=body.summary, force=body.force)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


class NoteIn(BaseModel):
    text: str = Field(min_length=1)


@router.post("/tasks/{task_id}/note")
def note_task(task_id: str, body: NoteIn) -> dict[str, Any]:
    """Дописать строку в description (например, «## Commits» от link_commit_task)."""
    card = _store().get_task(task_id)
    if not card:
        raise HTTPException(status_code=404, detail=f"Task {task_id} not found")
    desc = (card.description + f"\n{body.text}\n").strip()
    return _store().update_task_fields(task_id, {"description": desc})


@router.get("/summary")
def kanban_summary() -> dict[str, int]:
    return _store().get_kanban_summary()
