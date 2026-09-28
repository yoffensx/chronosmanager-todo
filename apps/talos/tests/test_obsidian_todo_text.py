"""Тесты чистых утилит obsidian-todo: схожесть заголовков и чекбоксы."""

from talos.connectors.obsidian_todo.text_utils import (
    calculate_similarity,
    parse_markdown_checkboxes,
    remove_checkbox_line,
    sync_markdown_checkboxes,
)


def test_similarity_identical_and_unrelated():
    assert calculate_similarity("починить парсер", "Починить [ops] парсер!") == 1.0
    assert calculate_similarity("сделать фичу", "настроить мониторинг кластера") < 0.5


def test_similarity_partial_overlap():
    score = calculate_similarity("починить парсер obsidian", "починить парсер vault")
    assert 0.3 < score < 1.0


def test_parse_checkboxes():
    md = "текст\n- [ ] шаг А\n- [x] шаг Б\n* [X] шаг В\nне чекбокс"
    parsed = parse_markdown_checkboxes(md)
    assert [(p.title, p.done) for p in parsed] == [
        ("шаг А", False),
        ("шаг Б", True),
        ("шаг В", True),
    ]
    assert parse_markdown_checkboxes("") == []


def test_sync_checkboxes_bidirectional():
    md = "- [ ] шаг А\n- [ ] шаг Б"
    out = sync_markdown_checkboxes(md, [("шаг а", True), ("нет в теле", False)])
    assert "- [x] шаг А" in out
    assert "- [ ] шаг Б" in out


def test_remove_checkbox_line():
    md = "вступление\n- [ ] шаг А\n- [x] шаг Б"
    out = remove_checkbox_line(md, "шаг А")
    assert "шаг А" not in out and "шаг Б" in out and "вступление" in out
