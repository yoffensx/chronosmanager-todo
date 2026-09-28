"""Тесты файлового адаптера VaultFS на временном каталоге (инварианты, синхронизации)."""

from pathlib import Path

import pytest

from talos.connectors.obsidian_todo import VaultFS


@pytest.fixture()
def vault(tmp_path) -> VaultFS:
    return VaultFS(str(tmp_path))


def test_create_project_default_columns(vault):
    project = vault.create_project("demo")
    assert [c.name for c in project.columns] == ["To Do", "In Progress", "Done"]
    assert (Path(project.folder)) or (vault.projects_dir / "demo" / "_project.md").exists()


def test_submodule_auto_prefix(vault):
    vault.create_project("aegis-platform")
    task = vault.create_task("починить парсер", project="ops")
    assert task["title"] == "[ops] починить парсер"
    assert task["submodule"] == "ops"


def test_anti_splitting_invariant(vault):
    vault.create_project("demo")
    with pytest.raises(ValueError, match="НЕДЕЛИМОСТИ"):
        vault.create_task("Фаза 1: каркас", project="demo")
    forced = vault.create_task("Фаза 1: каркас", project="demo", force=True)
    assert forced["title"] == "Фаза 1: каркас"


def test_deduplication_returns_existing(vault):
    vault.create_project("demo")
    vault.create_task("починить парсер", project="demo")
    dup = vault.create_task("починить парсер!", project="demo")
    assert dup.get("existing") is True and 0 < dup["similarity"] <= 1


def test_finalize_invariants_and_metadata(vault):
    vault.create_project("demo")
    task = vault.create_task("закрыть меня", project="demo")
    sub = vault.create_subtask(task["id"], "шаг")
    with pytest.raises(ValueError, match="IncompleteSubtasksError"):
        vault.finalize_task(task["id"])
    vault.update_subtask(task["id"], sub["id"], done=True)
    result = vault.finalize_task(task["id"], summary="Готово", tokens_in=1000, tokens_out=500)
    assert result["column"] == "Done" and result["completed_at"]
    body = Path(result["filePath"]).read_text(encoding="utf-8")
    assert "## Результаты реализации" in body and "Готово" in body
    assert "Cost Est:** $0.0105" in body  # 1000*3/1M + 500*15/1M
    # Все подзадачи закрыты финализацией
    assert all(s["done"] for s in vault.list_subtasks(task["id"]))


def test_bidirectional_checkbox_sync(vault):
    vault.create_project("demo")
    task = vault.create_task("чекбоксы", project="demo", description="- [ ] пункт 1\n- [ ] пункт 2")
    subs = vault.list_subtasks(task["id"])
    assert [s["id"] for s in subs] == ["1", "2"]
    vault.update_subtask(task["id"], "1", done=True)
    body = Path(task["filePath"]).read_text(encoding="utf-8")
    assert "- [x] пункт 1" in body


def test_update_task_move_and_rename(vault):
    vault.create_project("demo")
    task = vault.create_task("первый вариант", project="demo")
    vault.update_task(task["id"], {"title": "второй вариант", "column": "In Progress"})
    moved = vault.find_task_by_id(task["id"])
    assert moved.column == "In Progress" and moved.title == "второй вариант"
    assert "In Progress" in moved.file_path and "первый вариант" not in moved.file_path
    assert not Path(task["filePath"]).exists()  # старый файл удалён


def test_move_to_done_blocked_with_incomplete_subtasks(vault):
    vault.create_project("demo")
    task = vault.create_task("нельзя закрывать", project="demo")
    vault.create_subtask(task["id"], "не сделано")
    with pytest.raises(ValueError, match="IncompleteSubtasksError"):
        vault.update_task(task["id"], {"column": "Done"})


def test_search_and_overview(vault):
    vault.create_project("demo")
    task = vault.create_task("уникальный заголовок", project="demo", description="тело с ключевым словом")
    vault.finalize_task(task["id"], summary="итог")
    hits = vault.search_tasks("уникальный", "demo")
    assert hits and hits[0]["score"] >= 10
    overview = vault.get_project_overview("demo")
    assert overview["counts"]["Done"] == 1 and overview["recentDone"][0]["summary"] == "итог"
