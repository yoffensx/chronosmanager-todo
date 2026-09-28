#!/usr/bin/env python3
"""test_plan_keeper.py — тесты Plan Keeper (ядро, vault-локатор, установщик, CLI-раннер).

Запуск (гейт репозитория, standalone как у tools/zaebal):
    python -X utf8 tools/plan-keeper/tests/test_plan_keeper.py

Изоляция: все тесты работают во временных каталогах (tempfile.TemporaryDirectory)
и управляют окружением через env-переопределения (AEGIS_VAULT_PROJECTS,
AEGIS_DATA, ZCODE_CONFIG_DIR, ...), которые гарантированно восстанавливаются
в tearDown — реальные конфиги пользователя и реальный vault не затрагиваются.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
import unittest.mock
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

_TOOL_ROOT = Path(__file__).resolve().parent.parent
for _dir in (_TOOL_ROOT / "core", _TOOL_ROOT / "adapters" / "common", _TOOL_ROOT):
    if str(_dir) not in sys.path:
        sys.path.insert(0, str(_dir))

import formats
import install as installer
import plan_detector
import vault
from plan_keeper_cli import run_hook

TASK_CARD = """---
id: test-123
priority: high
---
## Чеклист реализации

- [x] Шаг первый
- [ ] Шаг второй
- [ ] Шаг третий
"""

ENV_KEYS = (
    "AEGIS_VAULT_PROJECTS",
    "OBSIDIAN_VAULT_PATH",
    "AEGIS_DATA",
    "ZCODE_CONFIG_DIR",
    "CLAUDE_CONFIG_DIR",
    "CODEX_HOME",
    "ANTIGRAVITY_CONFIG_DIR",
    "OPENCODE_CONFIG",
    "KIMI_HOME",
)


@contextmanager
def override_env(env: dict[str, str | None]) -> Iterator[None]:
    """Временно переопределяет переменные окружения (None — удалить ключ)."""
    saved = {key: os.environ.get(key) for key in env}
    try:
        for key, value in env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        yield
    finally:
        for key, value in saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value


def make_fake_vault(root: Path) -> Path:
    """Создаёт минимальный валидный vault: маркер + проект с In Progress карточкой.

    Корень (root) заодно размечается маркерами workspace-корня (AGENTS.md +
    docs/adr) и каталогом-репо проекта (DemoProject): скоуп-изоляция хука
    разрешает в сессии с cwd=root только проект из скоупа этого workspace.
    """
    projects = root / "Projects"
    projects.mkdir(parents=True, exist_ok=True)
    (projects / "_kanban.md").write_text("# kanban\n", encoding="utf-8")
    task_dir = projects / "DemoProject" / "In Progress"
    task_dir.mkdir(parents=True)
    (task_dir / "Демо задача.md").write_text(TASK_CARD, encoding="utf-8")
    (root / "docs" / "adr").mkdir(parents=True, exist_ok=True)
    (root / "AGENTS.md").write_text("# workspace\n", encoding="utf-8")
    (root / "DemoProject").mkdir(exist_ok=True)
    return projects


class TestCorePlanDetector(unittest.TestCase):
    """Чистое ядро: разбор карточки, фокусный шаг, маршрутизация проекта."""

    def test_parse_task_content_extracts_checklist_and_focus(self) -> None:
        info = plan_detector.parse_task_content(
            TASK_CARD, project="DemoProject", title="Демо задача"
        )
        self.assertEqual(info["id"], "test-123")
        self.assertEqual(info["priority"], "high")
        self.assertEqual(info["total"], 3)
        self.assertEqual(info["completed"], 1)
        self.assertEqual(info["current_step"], "Шаг второй")
        self.assertEqual(info["subtasks"][0], {"title": "Шаг первый", "done": True})

    def test_parse_task_content_without_checklist_focuses_on_task_itself(self) -> None:
        info = plan_detector.parse_task_content(
            "Просто текст без чеклиста", project="P", title="T"
        )
        self.assertEqual(info["current_step"], "T")

    def test_infer_project_from_path_maps_workspace_repos(self) -> None:
        self.assertEqual(
            plan_detector.infer_project_from_path(
                r"D:\git\aegis-platform\talos\apps\talos"
            ),
            "talos-orchestrator",
        )
        self.assertEqual(
            plan_detector.infer_project_from_path(
                r"D:\git\aegis-platform\hephaestus-tools\src"
            ),
            "ops-meta",
        )
        self.assertEqual(
            plan_detector.infer_project_from_path("/srv/argus-bot/services"),
            "argus-bot",
        )
        self.assertIsNone(plan_detector.infer_project_from_path("/somewhere/else"))

    def test_infer_project_from_path_with_external_routes(self) -> None:
        routes = {"my-tool": "my-project"}
        # Внешние маршруты действуют поверх встроенных и переопределяют их.
        self.assertEqual(
            plan_detector.infer_project_from_path("/x/my-tool/src", routes),
            "my-project",
        )
        self.assertEqual(
            plan_detector.infer_project_from_path("/x/argus-bot", routes), "argus-bot"
        )

    def test_select_active_task_takes_first_candidate(self) -> None:
        self.assertIsNone(plan_detector.select_active_task([]))
        first = plan_detector.parse_task_content("a", project="P", title="A")
        second = plan_detector.parse_task_content("b", project="P", title="B")
        self.assertEqual(
            plan_detector.select_active_task([first, second])["title"], "A"
        )


class TestFormats(unittest.TestCase):
    """Формировщики протоколов: strict-JSON хуков, Antigravity, Kimi, plain."""

    def setUp(self) -> None:
        self.task = plan_detector.parse_task_content(
            TASK_CARD, project="DemoProject", title="Демо задача"
        )
        self.banner = formats.sticky_banner(self.task)

    def test_sticky_banner_contains_signature_and_focus(self) -> None:
        self.assertIn(formats.BANNER_SIGNATURE, self.banner)
        self.assertIn("Шаг второй", self.banner)
        self.assertIn("ТЕКУЩИЙ ШАГ", self.banner)

    def test_sticky_banner_empty_for_empty_task(self) -> None:
        self.assertEqual(formats.sticky_banner({}), "")

    def test_claude_hook_payload_strict_shape(self) -> None:
        payload = formats.claude_hook_payload("UserPromptSubmit", self.banner)
        self.assertEqual(
            payload,
            {
                "hookSpecificOutput": {
                    "hookEventName": "UserPromptSubmit",
                    "additionalContext": self.banner,
                }
            },
        )

    def test_claude_hook_payload_empty_without_banner(self) -> None:
        self.assertEqual(formats.claude_hook_payload("UserPromptSubmit", ""), {})

    def test_claude_hook_payload_skips_non_injection_events(self) -> None:
        self.assertEqual(formats.claude_hook_payload("Stop", self.banner), {})

    def test_antigravity_payload_keeps_shape_when_empty(self) -> None:
        self.assertEqual(formats.antigravity_payload(""), {"injectSteps": []})
        payload = formats.antigravity_payload(self.banner)
        self.assertEqual(payload["injectSteps"][0]["ephemeralMessage"], self.banner)

    def test_kimi_payload_is_plain_text(self) -> None:
        self.assertEqual(formats.kimi_payload(self.banner), self.banner)


class TestVaultLocator(unittest.TestCase):
    """Авто-обнаружение vault: env-источники, кэш $AEGIS_DATA, чтение задачи."""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.projects = make_fake_vault(self.root)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_resolve_via_direct_env(self) -> None:
        with override_env(
            {
                "AEGIS_VAULT_PROJECTS": str(self.projects),
                "AEGIS_DATA": str(self.root / "data"),
            }
        ):
            self.assertEqual(vault.resolve_projects_dir(), self.projects)
            # Успешный неявный результат закэширован под $AEGIS_DATA.
            cached = json.loads(
                (self.root / "data" / "plan-keeper" / "config.json").read_text(
                    encoding="utf-8"
                )
            )
            self.assertEqual(Path(cached["projects_dir"]), self.projects)

    def test_resolve_via_vault_root_env(self) -> None:
        with override_env({"OBSIDIAN_VAULT_PATH": str(self.root)}):
            self.assertEqual(vault.resolve_projects_dir(), self.projects)

    def test_resolve_via_cache_without_env(self) -> None:
        data_root = self.root / "data"
        config_dir = data_root / "plan-keeper"
        config_dir.mkdir(parents=True)
        (config_dir / "config.json").write_text(
            json.dumps({"projects_dir": str(self.projects)}), encoding="utf-8"
        )
        with override_env(
            {
                "AEGIS_DATA": str(data_root),
                "AEGIS_VAULT_PROJECTS": None,
                "OBSIDIAN_VAULT_PATH": None,
            }
        ):
            self.assertEqual(vault.resolve_projects_dir(), self.projects)

    def test_cache_invalid_path_is_ignored(self) -> None:
        data_root = self.root / "data"
        config_dir = data_root / "plan-keeper"
        config_dir.mkdir(parents=True)
        (config_dir / "config.json").write_text(
            json.dumps({"projects_dir": str(self.root / "missing")}), encoding="utf-8"
        )
        with (
            override_env(
                {
                    "AEGIS_DATA": str(data_root),
                    "AEGIS_VAULT_PROJECTS": None,
                    "OBSIDIAN_VAULT_PATH": None,
                }
            ),
            unittest.mock.patch.object(
                vault, "_obsidian_registry_vaults", return_value=[]
            ),
            unittest.mock.patch.object(
                vault, "_heuristic_scan_candidates", return_value=[]
            ),
        ):
            self.assertIsNone(vault.resolve_projects_dir())

    def test_workspace_root_detected_by_multi_marker(self) -> None:
        # Признак 1: AGENTS.md + docs/adr/; признак 2: .DATA-AEGIS; признак 3: уникальный ADR.
        ws_agents = self.root / "ws-agents"
        (ws_agents / "docs" / "adr").mkdir(parents=True)
        (ws_agents / "AGENTS.md").write_text("x", encoding="utf-8")
        ws_data = self.root / "ws-data"
        (ws_data / ".DATA-AEGIS").mkdir(parents=True)
        ws_adr = self.root / "ws-adr"
        (ws_adr / "docs" / "adr").mkdir(parents=True)
        (ws_adr / vault.WORKSPACE_ADR_MARKER).write_text("x", encoding="utf-8")
        for workspace in (ws_agents, ws_data, ws_adr):
            with unittest.mock.patch.object(
                vault, "PACKAGE_ROOT", workspace / "pkg" / "tool"
            ):
                self.assertEqual(vault.workspace_root(), workspace, workspace.name)

    def test_load_project_routes_from_vault_config(self) -> None:
        (self.projects / "_config.json").write_text(
            json.dumps({"planKeeper": {"routes": {"custom-repo": "custom-project"}}}),
            encoding="utf-8",
        )
        routes = vault.load_project_routes(self.projects)
        self.assertEqual(routes, {"custom-repo": "custom-project"})
        # Внешние маршруты переопределяют встроенные; встроенные работают как фолбэк.
        self.assertEqual(
            plan_detector.infer_project_from_path(r"D:\dev\custom-repo\src", routes),
            "custom-project",
        )
        self.assertEqual(
            plan_detector.infer_project_from_path(r"D:\dev\hephaestus-tools", routes),
            "ops-meta",
        )

    def test_load_project_routes_missing_config_is_empty(self) -> None:
        self.assertEqual(vault.load_project_routes(self.projects), {})

    def test_load_active_task_parses_fake_vault(self) -> None:
        task = vault.load_active_task(self.projects)
        self.assertIsNotNone(task)
        assert task is not None  # для type-checkers
        self.assertEqual(task["title"], "Демо задача")
        self.assertEqual(task["project"], "DemoProject")
        self.assertEqual(task["current_step"], "Шаг второй")
        self.assertIn("file", task)

    def test_load_active_task_project_filter_with_fallback(self) -> None:
        task = vault.load_active_task(self.projects, project="ДругойПроект")
        self.assertIsNotNone(task)  # fallback на все проекты
        assert task is not None
        self.assertEqual(task["project"], "DemoProject")


class ZCodeConfigTestMixin:
    """Общие ассерты идемпотентности для JSON-регистраторов (zcode/claude/codex)."""

    def assert_single_registration(self, config: Path, marker: str) -> None:
        data = json.loads(config.read_text(encoding="utf-8"))
        hooks = data["hooks"]
        events = hooks.get("events", hooks)
        for event in ("SessionStart", "UserPromptSubmit"):
            entries = events.get(event, [])
            ours = [e for e in entries if marker in json.dumps(e, ensure_ascii=False)]
            self.assertEqual(
                len(ours), 1, f"{config}: ожидается ровно одна запись в {event}"
            )


class TestInstaller(unittest.TestCase, ZCodeConfigTestMixin):
    """Установщик: shim-стабилизатор, идемпотентность, сохранение чужих данных, удаление."""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.cli = _TOOL_ROOT / "adapters" / "common" / "plan_keeper_cli.py"
        self.data_root = self.root / "aegis-data"

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _base_env(self) -> dict[str, str]:
        return {"AEGIS_DATA": str(self.data_root)}

    def _shim(self) -> Path:
        shim = installer.ensure_shim(self.cli)
        self.assertIsNotNone(shim)
        assert shim is not None  # для type-checkers
        return shim

    # --- Shim --------------------------------------------------------------

    def test_ensure_shim_creates_generic_launcher(self) -> None:
        with override_env(self._base_env()):
            shim = self._shim()
            self.assertEqual(shim.parent, self.data_root / "plan-keeper" / "bin")
            runner_path = (
                (shim.parent / "runner.path").read_text(encoding="utf-8").strip()
            )
            self.assertEqual(runner_path, str(self.cli))
            self.assertTrue(
                Path(
                    os.path.expandvars(
                        (shim.parent / "python.path")
                        .read_text(encoding="utf-8")
                        .strip()
                    )
                ).is_file()
            )
            # Родовой контент: ни одного абсолютного пути внутри самого shim
            content = shim.read_text(encoding="utf-8")
            self.assertNotIn("C:\\", content)
            self.assertNotIn(str(self.cli), content)

    @unittest.skipUnless(os.name == "nt", "Windows cmd shim e2e")
    def test_shim_end_to_end_hook_execution(self) -> None:
        projects = make_fake_vault(self.root / "vault")
        with override_env(self._base_env()):
            shim = self._shim()
        env = dict(os.environ)
        env["AEGIS_VAULT_PROJECTS"] = str(projects)
        env["AEGIS_DATA"] = str(self.root / "aegis-data-e2e")
        proc = subprocess.run(
            [
                os.environ.get("COMSPEC", "cmd.exe"),
                "/d",
                "/s",
                "/c",
                str(shim),
                "--hook",
                "--client",
                "claude",
                "--event",
                "UserPromptSubmit",
            ],
            input=json.dumps({"cwd": str(self.root / "vault")}),
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
            timeout=30,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        payload = json.loads(proc.stdout)
        self.assertIn("Демо задача", payload["hookSpecificOutput"]["additionalContext"])

    # --- ZCode -------------------------------------------------------------

    def test_zcode_install_via_shim_idempotent_and_preserves_mcp(self) -> None:
        config_dir = self.root / "zcode" / "cli"
        config_dir.mkdir(parents=True)
        config = config_dir / "config.json"
        config.write_text(
            json.dumps({"mcp": {"servers": {"obsidian-todo": {}}}}), encoding="utf-8"
        )
        env = {**self._base_env(), "ZCODE_CONFIG_DIR": str(self.root / "zcode")}
        with override_env(env):
            shim = self._shim()
            installer.install_client("zcode", self.cli, dry=False, shim=shim)
            installer.install_client("zcode", self.cli, dry=False, shim=shim)
            data = json.loads(config.read_text(encoding="utf-8"))
            self.assertIn("mcp", data)  # чужие данные сохранены
            self.assertTrue(data["hooks"]["enabled"])
            self.assert_single_registration(config, installer.SHIM_MARKER)
            entry = data["hooks"]["events"]["SessionStart"][0]["hooks"][0]
            self.assertEqual(entry["type"], "process")
            self.assertIn(installer.SHIM_MARKER, " ".join(entry["args"]))
            if os.name == "nt":
                self.assertEqual(entry["args"][:3], ["/d", "/s", "/c"])

    def test_zcode_remove_restores_without_ours(self) -> None:
        config_dir = self.root / "zcode" / "cli"
        config_dir.mkdir(parents=True)
        env = {**self._base_env(), "ZCODE_CONFIG_DIR": str(self.root / "zcode")}
        with override_env(env):
            shim = self._shim()
            installer.install_client("zcode", self.cli, dry=False, shim=shim)
            installer.remove_client("zcode", dry=False)
            data = json.loads((config_dir / "config.json").read_text(encoding="utf-8"))
            self.assertNotIn("hooks", data)

    # --- Claude / Codex ----------------------------------------------------

    def test_claude_install_via_shim_and_remove(self) -> None:
        config_dir = self.root / "claude"
        config_dir.mkdir(parents=True)
        config = config_dir / "settings.json"
        config.write_text(json.dumps({"model": "keep-me"}), encoding="utf-8")
        env = {**self._base_env(), "CLAUDE_CONFIG_DIR": str(config_dir)}
        with override_env(env):
            shim = self._shim()
            installer.install_client("claude", self.cli, dry=False, shim=shim)
            installer.install_client("claude", self.cli, dry=False, shim=shim)
            data = json.loads(config.read_text(encoding="utf-8"))
            self.assertEqual(data["model"], "keep-me")
            self.assert_single_registration(config, installer.SHIM_MARKER)
            command = data["hooks"]["UserPromptSubmit"][0]["hooks"][0]["command"]
            self.assertIn(installer.SHIM_MARKER, command)
            self.assertIn("--client claude", command)
            installer.remove_client("claude", dry=False)
            data = json.loads(config.read_text(encoding="utf-8"))
            self.assertNotIn("hooks", data)

    def test_codex_install_creates_hooks_json(self) -> None:
        config_dir = self.root / "codex"
        config_dir.mkdir(parents=True)
        env = {**self._base_env(), "CODEX_HOME": str(config_dir)}
        with override_env(env):
            shim = self._shim()
            installer.install_client("codex", self.cli, dry=False, shim=shim)
            installer.install_client("codex", self.cli, dry=False, shim=shim)
            self.assert_single_registration(
                config_dir / "hooks.json", installer.SHIM_MARKER
            )

    # --- Antigravity -------------------------------------------------------

    def test_antigravity_install_updates_group_and_keeps_others(self) -> None:
        config_dir = self.root / "gemini" / "config"
        config_dir.mkdir(parents=True)
        config = config_dir / "hooks.json"
        config.write_text(
            json.dumps(
                {
                    "zaebal": {
                        "PreInvocation": [
                            {"type": "command", "command": "python zaebal_hook.py"}
                        ]
                    },
                    "plan-keeper": {
                        "PreInvocation": [
                            {
                                "type": "command",
                                "command": "python OLD_PATH/plan_keeper_hook.py",
                            }
                        ]
                    },
                }
            ),
            encoding="utf-8",
        )
        env = {**self._base_env(), "ANTIGRAVITY_CONFIG_DIR": str(self.root / "gemini")}
        with override_env(env):
            shim = self._shim()
            installer.install_client("antigravity", self.cli, dry=False, shim=shim)
            data = json.loads(config.read_text(encoding="utf-8"))
            self.assertIn("zaebal", data)  # чужая группа не тронута
            commands = data["plan-keeper"]["PreInvocation"]
            self.assertEqual(len(commands), 1)  # легаси-запись заменена, дублей нет
            self.assertIn(installer.SHIM_MARKER, commands[0]["command"])
            self.assertIn("--client antigravity", commands[0]["command"])
            # спавнер Antigravity ре-экранирует кавычки: хук с `"cmd.exe"` не запускается
            self.assertNotIn('"', commands[0]["command"])
            installer.remove_client("antigravity", dry=False)
            data = json.loads(config.read_text(encoding="utf-8"))
            self.assertNotIn("plan-keeper", data)
            self.assertIn("zaebal", data)

    # --- OpenCode ----------------------------------------------------------

    def test_opencode_plugin_list_idempotent(self) -> None:
        config_dir = self.root / "opencode"
        config_dir.mkdir(parents=True)
        config = config_dir / "opencode.json"
        config.write_text(
            json.dumps(
                {"plugin": ["/OLD/plan-keeper.js", "other-tool.js"], "model": "x"}
            ),
            encoding="utf-8",
        )
        env = {**self._base_env(), "OPENCODE_CONFIG": str(config)}
        with override_env(env):
            installer.install_client("opencode", self.cli, dry=False)
            installer.install_client("opencode", self.cli, dry=False)
            data = json.loads(config.read_text(encoding="utf-8"))
            ours = [p for p in data["plugin"] if installer.PLUGIN_MARKER in p]
            others = [p for p in data["plugin"] if installer.PLUGIN_MARKER not in p]
            self.assertEqual(len(ours), 1)
            self.assertEqual(others, ["other-tool.js"])

    # --- Kimi --------------------------------------------------------------

    def test_kimi_toml_block_replace_and_remove(self) -> None:
        config_dir = self.root / "kimi-code"
        config_dir.mkdir(parents=True)
        config = config_dir / "config.toml"
        config.write_text('model = "gpt"\n', encoding="utf-8")
        env = {**self._base_env(), "KIMI_HOME": str(config_dir)}
        with override_env(env):
            shim = self._shim()
            installer.install_client("kimi", self.cli, dry=False, shim=shim)
            installer.install_client("kimi", self.cli, dry=False, shim=shim)
            text = config.read_text(encoding="utf-8")
            self.assertEqual(text.count(installer.KIMI_BLOCK_BEGIN), 1)
            self.assertIn('model = "gpt"', text)
            self.assertIn(installer.SHIM_MARKER, text)
            installer.remove_client("kimi", dry=False)
            text = config.read_text(encoding="utf-8")
            self.assertNotIn(installer.KIMI_BLOCK_BEGIN, text)
            self.assertIn('model = "gpt"', text)

    def test_gemini_cli_instructions_block_idempotent(self) -> None:
        config_dir = self.root / "gemini"
        config_dir.mkdir(parents=True)
        config = config_dir / "GEMINI.md"
        config.write_text("# My rules" + chr(10), encoding="utf-8")
        env = {**self._base_env(), "ANTIGRAVITY_CONFIG_DIR": str(config_dir)}
        with override_env(env):
            shim = self._shim()
            installer.install_client("gemini-cli", self.cli, dry=False, shim=shim)
            installer.install_client("gemini-cli", self.cli, dry=False, shim=shim)
            text = config.read_text(encoding="utf-8")
            self.assertEqual(text.count(installer.INSTRUCTIONS_BEGIN), 1)
            self.assertIn("# My rules", text)
            self.assertIn("--format plain", text)
            installer.remove_client("gemini-cli", dry=False)
            text = config.read_text(encoding="utf-8")
            self.assertNotIn(installer.INSTRUCTIONS_BEGIN, text)
            self.assertIn("# My rules", text)

    # --- Реестр ------------------------------------------------------------

    def test_registry_detect_and_status_flags(self) -> None:
        # Изоляция от реальной машины: все конфиг-каталоги переопределяются
        # на несуществующие пути во временном каталоге.
        env = {
            "ZCODE_CONFIG_DIR": str(self.root / "zcode"),
            "CLAUDE_CONFIG_DIR": str(self.root / "claude"),
            "CODEX_HOME": str(self.root / "codex"),
            "ANTIGRAVITY_CONFIG_DIR": str(self.root / "gemini"),
            "OPENCODE_CONFIG": str(self.root / "opencode" / "opencode.json"),
            "KIMI_HOME": str(self.root / "kimi-code"),
        }
        with override_env(env):
            for client in installer.CLIENTS:
                self.assertFalse(client.is_detected(), client.name)
                self.assertFalse(client.is_registered(), client.name)


class TestHookRunnerE2E(unittest.TestCase):
    """Сквозные прогоны универсального раннера через subprocess (реальный CLI)."""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.projects = make_fake_vault(self.root)
        self.cli = _TOOL_ROOT / "adapters" / "common" / "plan_keeper_cli.py"

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _run_cli(
        self,
        args: list[str],
        stdin_text: str = "",
        data_root: Path | None = None,
        vault_override: Path | None = None,
    ) -> subprocess.CompletedProcess:
        env = dict(os.environ)
        env["AEGIS_VAULT_PROJECTS"] = str(vault_override or self.projects)
        env["AEGIS_DATA"] = str(data_root or (self.root / "data"))
        env["PYTHONIOENCODING"] = "utf-8"
        for key in ("OBSIDIAN_VAULT_PATH",):
            env.pop(key, None)
        return subprocess.run(
            [sys.executable, "-X", "utf8", str(self.cli), *args],
            input=stdin_text,
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
            timeout=30,
            check=False,
        )

    def test_claude_style_hook_injects_plan(self) -> None:
        result = self._run_cli(
            ["--hook", "--client", "claude", "--event", "UserPromptSubmit"],
            stdin_text=json.dumps({"cwd": str(self.root)}),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        payload = json.loads(result.stdout)
        self.assertEqual(
            payload["hookSpecificOutput"]["hookEventName"], "UserPromptSubmit"
        )
        self.assertIn("Демо задача", payload["hookSpecificOutput"]["additionalContext"])

    def test_zcode_process_hook_injects_plan(self) -> None:
        result = self._run_cli(
            ["--hook", "--client", "zcode", "--event", "SessionStart"],
            stdin_text=json.dumps({"cwd": str(self.root)}),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        payload = json.loads(result.stdout)
        self.assertIn("Демо задача", payload["hookSpecificOutput"]["additionalContext"])

    def test_antigravity_hook_payload(self) -> None:
        result = self._run_cli(
            ["--hook", "--client", "antigravity", "--event", "PreInvocation"],
            stdin_text=json.dumps({"cwd": str(self.root)}),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        payload = json.loads(result.stdout)
        self.assertIn("Демо задача", payload["injectSteps"][0]["ephemeralMessage"])

    def test_hook_with_empty_vault_is_silent_success(self) -> None:
        # In-process прогон с моком реестра/скана: на машине, где реальный vault
        # находится через obsidian.json, пустой источник не гарантирует «пустоту» —
        # изолируем цепочку и проверяем fail-open: нет vault → пустой вывод, код 0.
        empty = self.root / "empty-projects"
        empty.mkdir()
        with (
            override_env(
                {
                    "AEGIS_VAULT_PROJECTS": str(empty),
                    "AEGIS_DATA": str(self.root / "data3"),
                    "OBSIDIAN_VAULT_PATH": None,
                }
            ),
            unittest.mock.patch.object(
                vault, "_obsidian_registry_vaults", return_value=[]
            ),
            unittest.mock.patch.object(
                vault, "_heuristic_scan_candidates", return_value=[]
            ),
        ):
            output = run_hook(
                client="claude",
                event="UserPromptSubmit",
                stdin_payload={"cwd": str(empty)},
            )
        self.assertEqual(output, "")

    def test_plain_format_for_opencode_plugin(self) -> None:
        result = self._run_cli(["--format", "plain", "--cwd", str(self.root)])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(formats.BANNER_SIGNATURE, result.stdout)
        self.assertIn("Шаг второй", result.stdout)


class WorkspaceScopeIsolationTests(unittest.TestCase):
    """Изоляция workspace: задача чужого workspace не возглавляет сессию.

    Воспроизведение инцидента 2026-09-27: сессия в корне aegis-platform
    получила sticky-баннер карточки metis-notes-keeper (cwd корня не матчится
    PROJECT_ROUTES → project=None → fallback на все проекты vault).
    """

    def _make_workspace(self, root: Path) -> Path:
        (root / "docs" / "adr").mkdir(parents=True, exist_ok=True)
        (root / "AGENTS.md").write_text("# workspace", encoding="utf-8")
        return root

    def _make_card(
        self,
        projects_dir: Path,
        project: str,
        title: str,
        mtime_offset: float = 0.0,
    ) -> None:
        card_dir = projects_dir / project / "In Progress"
        card_dir.mkdir(parents=True, exist_ok=True)
        path = card_dir / f"{title}.md"
        path.write_text(TASK_CARD, encoding="utf-8")
        stamp = time.time() + mtime_offset
        os.utime(path, (stamp, stamp))

    def test_filter_in_scope_pure(self) -> None:
        candidates = [{"project": "aegis-platform"}, {"project": "metis-notes-keeper"}]
        self.assertEqual(plan_detector.filter_in_scope(candidates, None), candidates)
        scoped = plan_detector.filter_in_scope(candidates, {"aegis-platform"})
        self.assertEqual([c["project"] for c in scoped], ["aegis-platform"])

    def test_scope_root_outermost_for_umbrella_and_self_for_standalone(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            umbrella = self._make_workspace(base / "aegis-platform")
            repo_inside = self._make_workspace(umbrella / "athena-brain")
            standalone = self._make_workspace(base / "metis-notes-keeper")
            # Репо внутри зонтика → скоуп всего зонтика (внешний подходящий предок).
            self.assertEqual(vault.resolve_workspace_scope_root(repo_inside), umbrella)
            self.assertEqual(vault.resolve_workspace_scope_root(umbrella), umbrella)
            # Standalone-репо вне зонтика → скоуп сам на себя.
            self.assertEqual(vault.resolve_workspace_scope_root(standalone), standalone)

    def test_in_scope_projects_covers_root_repos_and_routes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            umbrella = self._make_workspace(Path(tmp) / "aegis-platform")
            (umbrella / "athena-brain").mkdir()
            (umbrella / "ops-meta").mkdir()
            scope = vault.in_scope_projects(umbrella, {"ops-meta": "aegis-platform"})
            self.assertIn("aegis-platform", scope)
            self.assertIn("athena-brain", scope)
            self.assertNotIn("metis-notes-keeper", scope)

    def test_load_active_task_fallback_stays_in_scope(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            projects = Path(tmp) / "Projects"
            self._make_card(projects, "aegis-platform", "Platform Task")
            # Чужая карточка свежее — без скоупа она бы победила.
            self._make_card(
                projects, "metis-notes-keeper", "Metis Task", mtime_offset=100.0
            )
            task = vault.load_active_task(projects, scope={"aegis-platform"})
            self.assertEqual(task["title"], "Platform Task")
            # Без скоупа — прежнее правило «последняя тронутая карточка».
            self.assertEqual(vault.load_active_task(projects)["title"], "Metis Task")

    def test_hook_session_gets_only_own_workspace_task(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            umbrella = self._make_workspace(base / "aegis-platform")
            standalone = self._make_workspace(base / "metis-notes-keeper")
            projects = base / "Projects"
            self._make_card(projects, "aegis-platform", "Platform Task")
            self._make_card(
                projects, "metis-notes-keeper", "Metis Task", mtime_offset=100.0
            )
            # Сессия в метисе: платформенная задача не пробрасывается.
            metis_out = run_hook(
                client="zcode",
                event="SessionStart",
                vault=projects,
                cwd_hint=str(standalone),
            )
            self.assertNotIn("Platform Task", metis_out)
            self.assertIn("Metis Task", metis_out)
            # Сессия в зонтике: карточка чужого standalone не пробрасывается.
            aegis_out = run_hook(
                client="zcode",
                event="SessionStart",
                vault=projects,
                cwd_hint=str(umbrella),
            )
            self.assertIn("Platform Task", aegis_out)
            self.assertNotIn("Metis Task", aegis_out)

    def test_hook_outside_any_workspace_is_isolated(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            projects = Path(tmp) / "Projects"
            self._make_card(projects, "aegis-platform", "Platform Task")
            nowhere = Path(tmp) / "random-dir"
            nowhere.mkdir()
            out = run_hook(
                client="zcode",
                event="SessionStart",
                vault=projects,
                cwd_hint=str(nowhere),
            )
            self.assertNotIn("Platform Task", out)


if __name__ == "__main__":
    unittest.main(verbosity=2)
