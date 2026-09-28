"""Тесты чистых генераторов changelog (фильтрация модулей, сортировка, сводки)."""

from talos.connectors.obsidian_todo.changelog import (
    extract_task_summary,
    format_date,
    generate_module_changelog_content,
    generate_vault_changelog_content,
    is_task_for_module,
    parse_task_date,
    sort_done_tasks,
)
from talos.connectors.obsidian_todo.types import Task


def _task(**overrides) -> Task:
    defaults = dict(
        id="t1",
        project="argus-bot",
        column="Done",
        status="Done",
        title="Задача",
        description="",
        created_at="2026-09-01T10:00:00Z",
        completed_at="2026-09-02T10:00:00Z",
    )
    defaults.update(overrides)
    return Task(**defaults)


def test_parse_and_format_dates():
    assert parse_task_date(_task()) == "2026-09-02"
    assert parse_task_date(_task(completed_at=None)) == "2026-09-01"
    assert format_date("2026/09/02T10:00:00Z") == "2026-09-02"
    assert format_date(None) == "N/A"


def test_module_filter():
    argus = _task(submodule="android-farm")
    athena = _task(id="t2", project="athena-brain", title="[hermes] мост")
    assert is_task_for_module(argus, "argus-bot")
    assert not is_task_for_module(athena, "argus-bot")
    assert is_task_for_module(athena, "athena-brain")
    # Корневой changelog aegis-platform содержит все задачи
    assert is_task_for_module(argus, "aegis-platform")


def test_sort_done_tasks_fresh_first():
    tasks = [
        _task(id="old", completed_at="2026-08-01T00:00:00Z"),
        _task(id="new", completed_at="2026-09-15T00:00:00Z"),
        _task(id="undated", completed_at=None, created_at=None),
    ]
    ordered = sort_done_tasks(tasks)
    assert [t.id for t in ordered][:2] == ["new", "old"]
    assert ordered[-1].id == "undated"


def test_summary_extraction_prefers_results_section():
    description = "вводный текст\n\n## Результаты реализации\n\nстрока 1\nстрока 2\nстрока 3\n\n## Метаданные"
    summary = extract_task_summary(description, 2)
    assert summary == "строка 1\nстрока 2"


def test_vault_and_module_changelog_generation():
    tasks = [
        _task(submodule="android-farm", priority="high", description="## Результаты реализации\n\nитог работы"),
        _task(id="t2", project="athena-brain", title="мост", completed_at="2026-09-10T00:00:00Z"),
    ]
    vault_md = generate_vault_changelog_content(tasks)
    assert "argus-bot" in vault_md and "athena-brain" in vault_md and "Задача" in vault_md
    module_md = generate_module_changelog_content("argus-bot", tasks)
    assert "Задача" in module_md and "мост" not in module_md
