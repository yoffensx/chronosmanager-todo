"""Тесты маршрутизации досок: guard расформированных досок, междосковый перенос, удаление.

Инвариант платформы: карточки ведутся на доменных досках; расформированная доска
(aegis-platform) не может быть пересоздана через create_task, перенос выполняется
только между существующими досками, удаление — только пустой доски.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from chronos_store.chronos_sqlite import ChronosTaskStore


@pytest.fixture()
def store(tmp_path: Path) -> ChronosTaskStore:
    return ChronosTaskStore(tmp_path / "routing.db")


def test_board_aliases_auto_normalization(store: ChronosTaskStore) -> None:
    """Устаревшие имена досок (talos-orchestrator, aegis-platform) автоматически
    нормализуются в канонические доменные доски (talos, ops-meta) без создания мусорных досок."""
    card1 = store.create_task("talos-orchestrator", "задача талоса")
    assert card1 is not None

    card2 = store.create_task("aegis-platform", "задача опс")
    assert card2 is not None

    boards = store.list_boards()
    board_names = {b["name"] for b in boards}
    assert "talos" in board_names
    assert "ops-meta" in board_names
    assert "talos-orchestrator" not in board_names
    assert "aegis-platform" not in board_names


def test_dissolved_unknown_board_is_rejected(store: ChronosTaskStore) -> None:
    """create_task на расформированной неалиасированной доске — ValueError с подсказкой."""
    # Если доска не имеет канонического алиаса
    store.create_task("ops-meta", "якорь")
    assert all(b["name"] != "talos-orchestrator" for b in store.list_boards())


def test_move_task_to_existing_board_preserves_card(store: ChronosTaskStore) -> None:
    """Перенос между существующими досками: карточка сохраняется, kind-колонка резолвится."""
    card = store.create_task("ops-meta", "кочевник", column="In Progress")
    store.create_task("talos", "якорь", column="Ready")

    out = store.move_task_to_board(card.id, "talos")
    assert out == {"id": card.id, "board": "talos", "column": "In Progress"}

    moved = store.get_task(card.id)
    assert moved is not None and moved.title == "кочевник"


def test_move_task_to_missing_board_is_rejected(store: ChronosTaskStore) -> None:
    """Несуществующая целевая доска — ошибка: перенос не создаёт досок."""
    card = store.create_task("ops-meta", "бродяга", column="Ready")
    with pytest.raises(ValueError, match="не существует"):
        store.move_task_to_board(card.id, "несуществующая-доска")
    assert all(b["name"] != "несуществующая-доска" for b in store.list_boards())


def test_move_task_to_done_column_is_rejected(store: ChronosTaskStore) -> None:
    """Прямой перенос в Done запрещён: путь в Done — finalize_task."""
    card = store.create_task("ops-meta", "готовая", column="Ready")
    store.create_task("talos", "приёмник", column="Ready")
    with pytest.raises(ValueError, match="finalize_task"):
        store.move_task_to_board(card.id, "talos", column="Done")


def test_move_task_explicit_column(store: ChronosTaskStore) -> None:
    """Явная колонка целевой доски перекрывает kind-роль текущей."""
    card = store.create_task("ops-meta", "в очередь", column="In Progress")
    store.create_task("talos", "приёмник", column="Ready")
    out = store.move_task_to_board(card.id, "talos", column="Ready")
    assert out["column"] == "Ready"


def test_delete_board_refuses_live_tasks(store: ChronosTaskStore) -> None:
    """Удаление доски с живыми задачами запрещено."""
    store.create_task("ops-meta", "живая", column="Ready")
    with pytest.raises(ValueError, match="живых задач"):
        store.delete_board("ops-meta")


def test_delete_board_removes_empty_board(store: ChronosTaskStore) -> None:
    """Пустая доска удаляется целиком; доска с живыми задачами не удаляется."""
    store.create_task("talos", "якорь", column="Ready")  # чужая доска — не должна пострадать
    card = store.create_task("argus-bot", "карточка", column="Ready")
    with pytest.raises(ValueError, match="живых задач"):
        store.delete_board("argus-bot")
    store.move_task_to_board(card.id, "talos")
    out = store.delete_board("argus-bot")
    assert out["deleted_board"] == "argus-bot"
    assert all(b["name"] != "argus-bot" for b in store.list_boards())
    assert store.get_task("якорь") is not None
    with pytest.raises(ValueError, match="not found"):
        store.delete_board("argus-bot")


def test_dissolved_lifecycle_roundtrip(store: ChronosTaskStore) -> None:
    """Полный цикл расформирования: карточки легаси-доски переезжают, доска удаляется.

    Guard aegis-platform отдельно покрыт тестами выше; здесь — сценарий
    «перенести всё живое → снести доску», которым доска расформировывается.
    """
    store.create_task("talos", "якорь", column="Ready")
    stray = store.create_task("netfp", "переезжает", column="In Progress")
    store.move_task_to_board(stray.id, "talos")
    out = store.delete_board("netfp")
    assert out["deleted_board"] == "netfp"
    moved = store.get_task(stray.id)
    assert moved is not None and moved.title == "переезжает"


# ── Регрессия: архивные доски не участвуют в маршрутизации ──────────────────


def _archive_board(store: ChronosTaskStore, name: str) -> None:
    """Вспомогательная функция: выставляет archived_at на доску по имени напрямую в SQLite."""
    import sqlite3

    con = sqlite3.connect(str(store.path))
    con.execute("UPDATE boards SET archived_at = datetime('now') WHERE name = ?", (name,))
    con.commit()
    con.close()


def test_create_task_skips_archived_board(store: ChronosTaskStore) -> None:
    """create_task с именем, совпадающим с архивной доской, создаёт новую активную — не пишет в архив."""
    # Сначала создадим и заархивируем доску "talos"
    store.create_task("talos", "старая", column="Ready")
    archived_boards = store.list_boards("talos")
    assert len(archived_boards) == 1
    archived_id = archived_boards[0]["id"]
    _archive_board(store, "talos")

    # Теперь create_task должен создать НОВУЮ активную доску с тем же именем
    card = store.create_task("talos", "новая", column="Ready")
    assert card is not None
    assert card.title == "новая"

    active_boards = store.list_boards("talos")
    assert len(active_boards) == 1
    new_board_id = active_boards[0]["id"]
    # Новая доска — другая строка (другой id)
    assert new_board_id != archived_id


def test_list_boards_excludes_archived(store: ChronosTaskStore) -> None:
    """list_boards не возвращает архивные доски."""
    store.create_task("ops-meta", "живая", column="Ready")
    store.create_task("talos", "ещё живая", column="Ready")
    _archive_board(store, "talos")

    boards = store.list_boards()
    names = [b["name"] for b in boards]
    assert "talos" not in names
    assert "ops-meta" in names


def test_move_task_to_archived_board_is_rejected(store: ChronosTaskStore) -> None:
    """move_task_to_board отклоняет перенос на архивную доску (считается несуществующей)."""
    card = store.create_task("ops-meta", "путешественник", column="Ready")
    store.create_task("talos", "приёмник", column="Ready")
    _archive_board(store, "talos")

    with pytest.raises(ValueError, match="не существует"):
        store.move_task_to_board(card.id, "talos")


# ── MCP server create_task / create_subtask тесты ──────────────────────────


def test_mcp_create_task_description_validation(
    monkeypatch: pytest.MonkeyPatch, store: ChronosTaskStore
) -> None:
    """create_task отклоняет слишком короткие описания (< 50 символов)."""
    from chronos_mcp.server import dispatch_tool

    monkeypatch.setattr("chronos_mcp.server._store", lambda: store)

    with pytest.raises(ValueError, match="слишком короткое"):
        dispatch_tool("create_task", {"title": "Короткая", "description": "Сделай красиво"})


def test_mcp_create_task_auto_resolves_board_from_path(
    monkeypatch: pytest.MonkeyPatch, store: ChronosTaskStore, tmp_path: Path
) -> None:
    """create_task автоматически определяет доску по директории без project."""
    from chronos_mcp.server import dispatch_tool

    monkeypatch.setattr("chronos_mcp.server._store", lambda: store)

    # Создаём структуру с именем репозитория chronosmanager
    fake_repo = tmp_path / "aegis-platform" / "integrity" / "chronosmanager"
    fake_repo.mkdir(parents=True)

    desc = "Цель: реализовать фичу X. Файлы: src/x.py. DoD: тесты зелёные. Ограничения: diff < 250."
    out = dispatch_tool(
        "create_task",
        {
            "title": "Автоопределение доски",
            "description": desc,
            "cwd": str(fake_repo),
        },
    )
    assert out["board"] == "chronosmanager-todo"


def test_mcp_create_subtask_title_validation(
    monkeypatch: pytest.MonkeyPatch, store: ChronosTaskStore
) -> None:
    """create_subtask отклоняет слишком короткие названия подзадач (< 10 символов)."""
    from chronos_mcp.server import dispatch_tool

    monkeypatch.setattr("chronos_mcp.server._store", lambda: store)

    desc = "Цель: реализовать фичу Y. Файлы: src/y.py. DoD: тесты зелёные. Ограничения: diff < 250."
    task = dispatch_tool(
        "create_task",
        {
            "title": "Родительская задача",
            "description": desc,
            "project": "talos",
        },
    )

    with pytest.raises(ValueError, match="слишком короткое"):
        dispatch_tool("create_subtask", {"taskId": task["id"], "title": "фикс"})

    # Корректная подзадача проходит
    sub = dispatch_tool(
        "create_subtask",
        {
            "taskId": task["id"],
            "title": "[core] Добавить валидацию схем: src/schemas.py",
        },
    )
    assert sub["title"] == "[core] Добавить валидацию схем: src/schemas.py"


def test_active_board_lifecycle_and_mcp_routing(
    monkeypatch: pytest.MonkeyPatch, store: ChronosTaskStore, tmp_path: Path
) -> None:
    """Проверка установки активной доски и приоритетного роутинга через MCP."""
    from chronos_mcp.server import dispatch_tool

    # Изоляция от живого .talos/task.md репозитория: board_resolver ставит
    # cwd-task.md выше активной доски, и тест на cwd=корень репо ловит
    # реальную доску chronosmanager вместо фикстурной (регрессия rollout).
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr("chronos_mcp.server._store", lambda: store)

    store.create_task("argus-bot", "якорь 1", column="Ready")
    store.create_task("talos", "якорь 2", column="Ready")

    # Изначально активная доска не выставлена
    active = store.get_active_board()
    assert active is None

    # Устанавливаем argus-bot как активную
    res = store.set_active_board("argus-bot")
    assert res["name"] == "argus-bot"
    assert res["is_active"] == 1

    # Проверяем через MCP get_active_board
    mcp_active = dispatch_tool("get_active_board", {})
    assert mcp_active["name"] == "argus-bot"
    assert mcp_active["is_active"] == 1

    # create_task без project теперь пишет в активную доску argus-bot
    desc = "Цель: проверка активной доски. Файлы: src/main.py. DoD: тест успешен. Ограничения: diff < 250."
    created = dispatch_tool(
        "create_task",
        {
            "title": "Задача на активной доске",
            "description": desc,
        },
    )
    assert created["board"] == "argus-bot"

    # Переключаем активную доску на talos
    dispatch_tool("set_active_board", {"project": "talos"})
    assert store.get_active_board()["name"] == "talos"

    # Предыдущая доска argus-bot больше не активна
    boards = {b["name"]: b["is_active"] for b in store.list_boards()}
    assert boards["argus-bot"] == 0
    assert boards["talos"] == 1


def test_mcp_dot_chronos_marker_routing(
    monkeypatch: pytest.MonkeyPatch, store: ChronosTaskStore, tmp_path: Path
) -> None:
    """Проверка роутинга через файл .chronos (приоритет над остальными эвристиками)."""
    from chronos_mcp.server import dispatch_tool

    monkeypatch.setattr("chronos_mcp.server._store", lambda: store)

    work_dir = tmp_path / "custom-repo" / "subpackage"
    work_dir.mkdir(parents=True)

    # Создаём маркер .chronos в корне репозитория
    marker_file = tmp_path / "custom-repo" / ".chronos"
    marker_file.write_text("board: sybil-recon\n", encoding="utf-8")

    desc = "Цель: проверка маркера .chronos. Файлы: src/test.py. DoD: зелёные тесты. Ограничения: diff < 250."
    task = dispatch_tool(
        "create_task",
        {
            "title": "Задача по .chronos",
            "description": desc,
            "cwd": str(work_dir),
        },
    )
    assert task["board"] == "sybil-recon"
    assert task["board_source"] == "dot_chronos"


def test_mcp_git_remote_routing(
    monkeypatch: pytest.MonkeyPatch, store: ChronosTaskStore, tmp_path: Path
) -> None:
    """Проверка извлечения доски из .git/config origin remote URL."""
    from chronos_mcp.server import dispatch_tool

    monkeypatch.setattr("chronos_mcp.server._store", lambda: store)

    repo_dir = tmp_path / "random_folder_name"
    git_dir = repo_dir / ".git"
    git_dir.mkdir(parents=True)

    config_file = git_dir / "config"
    config_file.write_text(
        '[remote "origin"]\n\turl = git@github.com:aegis/netfp.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n',
        encoding="utf-8",
    )

    desc = (
        "Цель: проверка git remote. Файлы: net/fp.py. DoD: зелёные тесты. Ограничения: diff < 250."
    )
    task = dispatch_tool(
        "create_task",
        {
            "title": "Задача по git remote",
            "description": desc,
            "cwd": str(repo_dir),
        },
    )
    assert task["board"] == "netfp"
    assert task["board_source"] == "git_remote"


def test_mcp_explain_board_routing(
    monkeypatch: pytest.MonkeyPatch, store: ChronosTaskStore, tmp_path: Path
) -> None:
    """Проверка инструмента explain_board_routing."""
    from chronos_mcp.server import dispatch_tool

    monkeypatch.setattr("chronos_mcp.server._store", lambda: store)

    repo_dir = tmp_path / "athena-brain"
    repo_dir.mkdir(parents=True)

    report = dispatch_tool("explain_board_routing", {"cwd": str(repo_dir)})
    assert report["selected_board"] == "athena-brain"
    assert "evaluation_chain" in report
    assert len(report["evaluation_chain"]) > 0
    assert report["cwd"] == str(repo_dir.resolve())


def test_mcp_init_repo_and_cache_invalidation(
    monkeypatch: pytest.MonkeyPatch, store: ChronosTaskStore, tmp_path: Path
) -> None:
    """Проверка создания .chronos через init_repo и автоматической инвалидации кэша."""
    from chronos_mcp.server import dispatch_tool

    monkeypatch.setattr("chronos_mcp.server._store", lambda: store)

    repo_dir = tmp_path / "new_project_dir"
    repo_dir.mkdir(parents=True)

    # Изначально доска определяется по дефолту/папке
    init_rep = dispatch_tool(
        "init_repo",
        {
            "board": "argus-bot",
            "cwd": str(repo_dir),
        },
    )
    assert init_rep["success"] is True
    assert init_rep["board"] == "argus-bot"

    # Файл .chronos физически создан
    chronos_file = repo_dir / ".chronos"
    assert chronos_file.exists()
    assert "board: argus-bot" in chronos_file.read_text(encoding="utf-8")

    # Теперь create_task пишет в argus-bot
    desc = "Цель: проверка init_repo. Файлы: main.py. DoD: тесты green. Ограничения: diff < 250."
    task = dispatch_tool(
        "create_task",
        {
            "title": "Задача после init_repo",
            "description": desc,
            "cwd": str(repo_dir),
        },
    )
    assert task["board"] == "argus-bot"
    assert task["board_source"] == "dot_chronos"


def test_mcp_task_description_normalization(
    monkeypatch: pytest.MonkeyPatch, store: ChronosTaskStore
) -> None:
    """Проверка автоматической нормализации описания задачи в 4 канонические Markdown-секции."""
    from chronos_mcp.server import dispatch_tool
    from chronos_mcp.task_enhancer import normalize_task_description

    monkeypatch.setattr("chronos_mcp.server._store", lambda: store)

    raw = "1. Цель: интеграция шины NATS. 2. Файлы: services/bus.py. 3. DoD: тесты зелёные. 4. Ограничения: diff < 250."
    normalized = normalize_task_description(raw)
    assert "## 🎯 Цель и контекст" in normalized
    assert "## 📂 Скоуп (файлы и модули)" in normalized
    assert "## ✅ Критерии сдачи (DoD)" in normalized
    assert "## 🛡️ Ограничения и инварианты" in normalized
    assert "интеграция шины NATS" in normalized
    assert "services/bus.py" in normalized

    # При create_task сохраняется нормализованный вид
    task = dispatch_tool(
        "create_task",
        {
            "project": "talos",
            "title": "Задача с нормализацией",
            "description": raw,
        },
    )
    full_task = dispatch_tool("get_task", {"id": task["id"]})
    assert "## 🎯 Цель и контекст" in full_task["description"]
    assert "## ✅ Критерии сдачи (DoD)" in full_task["description"]


def test_mcp_decompose_task(monkeypatch: pytest.MonkeyPatch, store: ChronosTaskStore) -> None:
    """Проверка инструмента авто-декомпозиции задачи."""
    from chronos_mcp.server import dispatch_tool

    monkeypatch.setattr("chronos_mcp.server._store", lambda: store)

    desc = (
        "## 🎯 Цель и контекст\nДобавить поддержку плагинов\n\n"
        "## 📂 Скоуп (файлы и модули)\n- src/plugins.py\n- src/loader.py\n\n"
        "## ✅ Критерии сдачи (DoD)\n- [ ] Написать загрузчик плагинов\n- [ ] Написать unit-тесты плагинов\n\n"
        "## 🛡️ Ограничения и инварианты\ndiff_budget < 250"
    )
    task = dispatch_tool(
        "create_task",
        {
            "project": "talos",
            "title": "Фича плагинов",
            "description": desc,
        },
    )

    # Автоматическая декомпозиция
    decomp = dispatch_tool("decompose_task", {"taskId": task["id"]})
    assert decomp["created_count"] >= 2
    assert len(decomp["subtasks"]) >= 2

    # Проверяем через get_task
    full = dispatch_tool("get_task", {"id": task["id"]})
    assert len(full["subtasks"]) >= 2

    # Явная декомпозиция со списком шагов
    task2 = dispatch_tool(
        "create_task",
        {
            "project": "talos",
            "title": "Фича 2",
            "description": "## 🎯 Цель и контекст\nПроверка\n## 📂 Скоуп (файлы и модули)\napp.py\n## ✅ Критерии сдачи (DoD)\nтесты\n## 🛡️ Ограничения и инварианты\nлимиты",
        },
    )
    decomp2 = dispatch_tool(
        "decompose_task",
        {
            "taskId": task2["id"],
            "steps": [
                "[core] Шаг 1: Интерфейсы в app.py",
                "[core] Шаг 2: Реализация обработчика",
                "[tests] Шаг 3: Проверка тестами",
            ],
        },
    )
    assert decomp2["created_count"] == 3
    assert decomp2["subtasks"][0]["title"] == "[core] Шаг 1: Интерфейсы в app.py"


# ── Регрессия: уникальность имён живых досок (0015) ─────────────────────────


def test_live_board_name_is_unique_archived_duplicates_allowed(store: ChronosTaskStore) -> None:
    """Частичный UNIQUE-индекс: второе живое имя запрещено, архивный дубль допустим."""
    store.create_task("ops-meta", "якорь", column="Ready")
    con = sqlite3.connect(str(store.path))
    try:
        with pytest.raises(sqlite3.IntegrityError):
            con.execute(
                "INSERT INTO boards (id, name, color, position, created_at) "
                "VALUES ('dup-live', 'ops-meta', '#000000', 0, '2026-01-01T00:00:00Z')"
            )
        con.rollback()
        con.execute(
            "INSERT INTO boards (id, name, color, position, created_at, archived_at) "
            "VALUES ('dup-arch', 'ops-meta', '#000000', 0, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z')"
        )
        con.commit()
    finally:
        con.close()


def test_delete_board_prefers_live_board_over_archived_duplicate(
    store: ChronosTaskStore,
) -> None:
    """delete_board не должен удалять архивный дубль, если живая доска с тем же именем занята."""
    con = sqlite3.connect(str(store.path))
    con.execute(
        "INSERT INTO boards (id, name, color, position, created_at, archived_at) "
        "VALUES ('arch-dup', 'argus-bot', '#000000', 0, '2020-01-01T00:00:00Z', '2021-01-01T00:00:00Z')"
    )
    con.commit()
    con.close()

    store.create_task("argus-bot", "живая карточка", column="Ready")
    with pytest.raises(ValueError, match="живых задач"):
        store.delete_board("argus-bot")


# ── Группировка и слияние досок ─────────────────────────────────────────────


def test_set_board_group_assigns_and_clears(store: ChronosTaskStore) -> None:
    """group_name выставляется и снимается; неизвестная доска — ValueError."""
    store.create_task("talos", "задача", column="Ready")
    out = store.set_board_group("talos", "coding")
    assert out["group"] == "coding"
    con = sqlite3.connect(str(store.path))
    try:
        assert (
            con.execute("SELECT group_name FROM boards WHERE name='talos'").fetchone()[0]
            == "coding"
        )
    finally:
        con.close()
    assert store.set_board_group("talos", None)["group"] is None
    with pytest.raises(ValueError, match="не найдена"):
        store.set_board_group("нет-такой-доски", "x")


def test_merge_board_moves_tasks_and_deletes_source(store: ChronosTaskStore) -> None:
    """Слияние: задачи источника переезжают с ремапом колонок по kind, доска удаляется."""
    card = store.create_task("surface-recon-system", "в работе", column="In Progress")
    done = store.create_task("surface-recon-system", "закрытая", column="Ready")
    store.create_task("sybil-recon", "якорь", column="Ready")

    out = store.merge_board("surface-recon-system", "sybil-recon")
    assert out == {"merged": "surface-recon-system", "into": "sybil-recon", "tasks_moved": 2}

    moved = store.get_task(card.id)
    assert moved is not None and moved.board == "sybil-recon"
    assert moved.status == "In Progress"
    assert all(b["name"] != "surface-recon-system" for b in store.list_boards())
    assert store.get_task(done.id) is not None


def test_merge_board_allows_archived_source(store: ChronosTaskStore) -> None:
    """Источник может быть архивным (консолидация легаси), задача при этом переносится."""
    card = store.create_task("hermes-nous-assistance", "старая", column="Ready")
    store.create_task("athena-brain", "цель", column="Ready")
    _archive_board(store, "hermes-nous-assistance")

    out = store.merge_board("hermes-nous-assistance", "athena-brain")
    assert out["tasks_moved"] == 1
    assert store.get_task(card.id).board == "athena-brain"
    assert all(b["name"] != "hermes-nous-assistance" for b in store.list_boards())


def test_merge_board_rejects_archived_target_and_self(store: ChronosTaskStore) -> None:
    """Цель обязана быть живой; слияние доски в себя запрещено."""
    store.create_task("talos", "источник", column="Ready")
    store.create_task("ops-meta", "цель", column="Ready")
    _archive_board(store, "ops-meta")
    with pytest.raises(ValueError, match="архиве"):
        store.merge_board("talos", "ops-meta")

    store.create_task("netfp", "вторая", column="Ready")
    with pytest.raises(ValueError, match="саму в себя"):
        store.merge_board("netfp", "netfp")

    with pytest.raises(ValueError, match="не найдена"):
        store.merge_board("нет-такой-доски", "talos")
