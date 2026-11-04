"""Паритет-тест контракта MCP: inputSchema в schemas.py ↔ ключи args у обработчиков.

Чистый AST без импорта chronos_mcp: тест обязан быть зелёным в headless-окружении,
где не установлен ни один workspace-пакет. Ловит класс бага `lease_generation`:
обработчик читает args["x"], а inputSchema поле не объявляет — строгий MCP-клиент
отрезает его до диспетчеризации (FENCING_TOKEN_REQUIRED и подобное).
"""

from __future__ import annotations

import ast
from pathlib import Path

MCP_DIR = Path(__file__).resolve().parents[1] / "chronos_mcp"
SCHEMAS_PATH = MCP_DIR / "schemas.py"
DISPATCH_PATH = MCP_DIR / "dispatch.py"

# Обработчик зарегистрирован и достижим через call_tool, но сознательно не
# опубликован в TOOLS (SSOT каталога — 27 инструментов). Расхождение с
# server.py — решение владельца: публиковать или удалять.
HIDDEN_TOOLS = frozenset({"delete_board"})

EXPECTED_PUBLISHED_TOOLS = 27


def _load_tool_catalog() -> dict[str, dict]:
    """Извлекает TOOLS из schemas.py literal_eval-ом, без импорта пакета."""
    tree = ast.parse(SCHEMAS_PATH.read_text(encoding="utf-8"), filename=str(SCHEMAS_PATH))
    for node in tree.body:
        # TOOLS объявлен аннотированным присваиванием: TOOLS: list[dict] = [...]
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            if node.target.id == "TOOLS" and node.value is not None:
                tools = ast.literal_eval(node.value)
                return {str(tool["name"]): tool for tool in tools}
    raise AssertionError("TOOLS не найден в schemas.py — SSOT каталога сломан")


def _handler_arg_keys() -> dict[str, set[str]]:
    """Имя инструмента -> множество строковых ключей args, читаемых обработчиком.

    Покрываются args.get("k"), args.pop("k") и args["k"] внутри функции с
    декоратором @register_tool("name"). Чтения в вынесенных helper-функциях
    не видны — осознанное ограничение (покрывайте helper отдельным тестом).
    """
    tree = ast.parse(DISPATCH_PATH.read_text(encoding="utf-8"), filename=str(DISPATCH_PATH))
    result: dict[str, set[str]] = {}
    for node in ast.walk(tree):
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        tool_name = None
        for deco in node.decorator_list:
            if (
                isinstance(deco, ast.Call)
                and isinstance(deco.func, ast.Name)
                and deco.func.id == "register_tool"
                and len(deco.args) == 1
                and isinstance(deco.args[0], ast.Constant)
                and isinstance(deco.args[0].value, str)
            ):
                tool_name = str(deco.args[0].value)
        if tool_name is None:
            continue
        keys: set[str] = set()
        for child in ast.walk(node):
            is_args_method = (
                isinstance(child, ast.Call)
                and isinstance(child.func, ast.Attribute)
                and isinstance(child.func.value, ast.Name)
                and child.func.value.id == "args"
                and child.func.attr in {"get", "pop"}
            )
            if is_args_method and child.args:
                first = child.args[0]
                if isinstance(first, ast.Constant) and isinstance(first.value, str):
                    keys.add(first.value)
            is_args_subscript = (
                isinstance(child, ast.Subscript)
                and isinstance(child.value, ast.Name)
                and child.value.id == "args"
                and isinstance(child.slice, ast.Constant)
                and isinstance(child.slice.value, str)
            )
            if is_args_subscript:
                keys.add(child.slice.value)
        result[tool_name] = keys
    return result


def test_published_tools_count_and_registry_parity() -> None:
    catalog = _load_tool_catalog()
    handlers = _handler_arg_keys()
    assert len(catalog) == EXPECTED_PUBLISHED_TOOLS
    assert HIDDEN_TOOLS.isdisjoint(catalog), "скрытые инструменты попали в публичный каталог"
    unregistered = sorted(set(catalog) - set(handlers))
    assert not unregistered, f"в TOOLS без обработчика: {unregistered}"


def test_every_handler_arg_is_declared_in_schema() -> None:
    catalog = _load_tool_catalog()
    handlers = _handler_arg_keys()
    undeclared: list[str] = []
    for name in sorted(catalog):
        properties = set(catalog[name].get("inputSchema", {}).get("properties", {}))
        missing = sorted(handlers.get(name, set()) - properties)
        if missing:
            undeclared.append(f"{name}: {', '.join(missing)}")
    assert not undeclared, (
        "обработчик читает args вне inputSchema — строгий клиент отрежет их: "
        + "; ".join(undeclared)
    )
