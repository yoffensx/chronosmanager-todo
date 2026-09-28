"""Тесты резолвера проектов obsidian-todo (карта сабмодулей, cwd, префиксы)."""

from talos.connectors.obsidian_todo.project_resolver import (
    format_task_title,
    resolve_project,
)

FOLDERS = ["aegis-platform", "argus-bot", "athena-brain", "demo"]


def test_alias_maps_to_canonical_folder_with_prefix():
    resolved = resolve_project("hermes", None, FOLDERS)
    assert resolved.project_folder == "athena-brain"
    assert resolved.prefix == "[hermes]"


def test_exact_folder_and_partial_match():
    assert resolve_project("demo", None, FOLDERS).project_folder == "demo"
    assert resolve_project("argus", None, FOLDERS).project_folder == "argus-bot"


def test_cwd_detection_deepest_segment_first():
    resolved = resolve_project(None, "D:\\git\\aegis-platform\\talos\\tools\\zaebal", FOLDERS)
    # "talos" — известный сабмодуль aegis-platform
    assert resolved.project_folder == "aegis-platform"


def test_unknown_query_returns_none():
    assert resolve_project("несуществующий-проект", None, FOLDERS) is None
    assert resolve_project(None, None, FOLDERS) is None


def test_custom_aliases_override_builtin():
    resolved = resolve_project("my-alias", None, FOLDERS, {"my-alias": {"project": "demo", "prefix": "[x]"}})
    assert resolved.project_folder == "demo"
    assert resolved.prefix == "[x]"


def test_format_task_title_prefix_rules():
    assert format_task_title("задача", "[hermes]") == "[hermes] задача"
    assert format_task_title("[hermes] задача", "[hermes]") == "[hermes] задача"
    assert format_task_title("[ops] задача", "[hermes]") == "[ops] задача"
    assert format_task_title("задача", None) == "задача"
