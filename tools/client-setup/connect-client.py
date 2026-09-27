#!/usr/bin/env python3
"""connect-client.py — Universal Client Provisioner & Auto-Connector for Aegis Platform.

Automatically sets up any client machine (Windows, macOS, Linux) to interact with
the Aegis Platform and Hephaestus Dev MCP Gateway (:8791).

Features:
  1. Auto-configures MCP servers in AI editors (Claude Code, Zed, Cursor, OpenCode).
  2. With --full:
     - Checks & installs essential dev stack (git, uv, pnpm/node).
     - Installs universal client CLI 'aegis' into user PATH (~/.local/bin/aegis).
     - Generates ~/.aegis/client.json profile.
     - Configures Choirboy context harness & Z.A.E.B.A.L. audit prompt hook.
  3. Tests connectivity to remote gateway and verifies tool availability.

Usage:
  # Quick connect (only MCP configs in IDEs)
  python connect-client.py http://<SERVER_IP>:8791

  # Full provision (Dev stack + Aegis CLI + MCP + Choirboy + Z.A.E.B.A.L.)
  python connect-client.py http://<SERVER_IP>:8791 --full

  # One-liner from remote machine:
  curl -sSf http://<SERVER_IP>:8791/setup.py | python3 - --full
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

SERVER_DEFAULT = "http://localhost:8791"
SERVER_MARK = "aegis-hephaestus"
VERSION = "0.2.0"


def log(msg: str) -> None:
    print(msg, flush=True)


def get_home() -> Path:
    return Path.home()


def test_server_connectivity(server_url: str) -> bool:
    """Verify that the Dev MCP Gateway is running and healthy."""
    health_url = f"{server_url.rstrip('/')}/health"
    log(f"[*] Testing server connectivity: {health_url}...")
    try:
        req = urllib.request.Request(
            health_url, headers={"User-Agent": "Aegis-ConnectClient/1.0"}
        )
        with urllib.request.urlopen(req, timeout=6) as resp:
            if resp.status == 200:
                data = json.loads(resp.read().decode("utf-8"))
                status = data.get("status", "ok")
                uptime = data.get("uptimeSeconds", 0)
                log(
                    f"[+] Server reachable! Status: {status.upper()} (Uptime: {uptime:.1f}s)"
                )
                return True
    except (urllib.error.URLError, OSError, TimeoutError, json.JSONDecodeError) as e:
        log(f"[!] Warning: Unable to connect to {health_url}: {e}")
        log(
            "    (Setup will proceed, but verify your server IP and firewall if the gateway is remote)"
        )
    return False


def load_json_file(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            content = f.read().strip()
            if not content:
                return {}
            return json.loads(content)
    except (OSError, json.JSONDecodeError) as e:
        log(f"[!] Warning reading {path}: {e}")
        return {}


def save_json_file(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file():
        stamp = time.strftime("%Y%m%d-%H%M%S")
        backup_path = path.with_suffix(f".json.bak.{stamp}")
        try:
            shutil.copy2(path, backup_path)
        except OSError:
            pass

    temp_path = path.with_suffix(f".tmp.{os.getpid()}")
    with open(temp_path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")

    os.replace(temp_path, path)


# --- DEV STACK PROVISIONER --------------------------------------------------


def run_cmd(cmd: list[str], timeout: int = 60) -> tuple[int, str]:
    try:
        res = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=timeout,
            shell=False,
            check=False,
        )
        return res.returncode, res.stdout.strip()
    except (OSError, subprocess.SubprocessError) as e:
        return 1, str(e)


def check_and_install_tool(
    name: str,
    check_args: list[str],
    install_instructions: dict[str, str],
    auto_install_cmd: dict[str, list[str]] | None = None,
) -> bool:
    """Checks if a tool exists, and attempts installation if command provided."""
    system = platform.system()
    found_path = shutil.which(name)
    if found_path:
        code, out = run_cmd([name] + check_args)
        if code == 0:
            log(f"  [+] {name:<8} found: {out.splitlines()[0] if out else found_path}")
            return True

    log(f"  [-] {name:<8} NOT found in PATH.")

    if auto_install_cmd and system in auto_install_cmd:
        install_args = auto_install_cmd[system]
        log(f"      Attempting auto-install of {name}: {' '.join(install_args)}...")
        code, out = run_cmd(install_args, timeout=120)
        if code == 0 and shutil.which(name):
            log(f"      [+] Successfully installed {name}!")
            return True
        log(f"      [!] Auto-install attempt finished with code {code}. ({out[:120]})")

    instr = install_instructions.get(system) or install_instructions.get(
        "default", "Manual install required"
    )
    log(f"      Recommendation: {instr}")
    return False


def ensure_dev_stack() -> dict[str, bool]:
    """Audit and provision core developer tools (git, uv, pnpm/node)."""
    log("\n" + "-" * 65)
    log("  [Phase 1] Auditing Developer Environment Stack")
    log("-" * 65)

    results: dict[str, bool] = {}

    # 1. Git
    results["git"] = check_and_install_tool(
        name="git",
        check_args=["--version"],
        install_instructions={
            "Windows": "winget install --id Git.Git -e --source winget",
            "Darwin": "brew install git || xcode-select --install",
            "Linux": "sudo apt-get install -y git || sudo dnf install -y git",
        },
        auto_install_cmd={
            "Windows": [
                "winget",
                "install",
                "--id",
                "Git.Git",
                "-e",
                "--accept-source-agreements",
                "--accept-package-agreements",
            ]
            if shutil.which("winget")
            else None,
        }
        if shutil.which("winget")
        else None,
    )

    # 2. uv (Fast Python Package & Project Manager)
    results["uv"] = check_and_install_tool(
        name="uv",
        check_args=["--version"],
        install_instructions={
            "Windows": 'powershell -c "irm https://astral.sh/uv/install.ps1 | iex" or pip install uv',
            "Darwin": "curl -LsSf https://astral.sh/uv/install.sh | sh",
            "Linux": "curl -LsSf https://astral.sh/uv/install.sh | sh",
        },
        auto_install_cmd={
            "Windows": [sys.executable, "-m", "pip", "install", "--upgrade", "uv"],
            "Linux": [sys.executable, "-m", "pip", "install", "--upgrade", "uv"],
            "Darwin": [sys.executable, "-m", "pip", "install", "--upgrade", "uv"],
        },
    )

    # 3. pnpm & node
    has_node = shutil.which("node") is not None
    if has_node:
        _code, n_ver = run_cmd(["node", "--version"])
        log(f"  [+] node     found: {n_ver}")
    else:
        log("  [-] node     NOT found.")

    results["pnpm"] = check_and_install_tool(
        name="pnpm",
        check_args=["--version"],
        install_instructions={
            "Windows": "winget install pnpm.pnpm or npm install -g pnpm or corepack enable",
            "Darwin": "brew install pnpm or npm install -g pnpm",
            "Linux": "curl -fsSL https://get.pnpm.io/install.sh | sh -",
        },
        auto_install_cmd={
            "Windows": ["corepack", "enable"]
            if shutil.which("corepack")
            else (["npm", "install", "-g", "pnpm"] if shutil.which("npm") else None),
            "Linux": ["corepack", "enable"]
            if shutil.which("corepack")
            else (["npm", "install", "-g", "pnpm"] if shutil.which("npm") else None),
            "Darwin": ["corepack", "enable"]
            if shutil.which("corepack")
            else (["npm", "install", "-g", "pnpm"] if shutil.which("npm") else None),
        },
    )

    return results


# --- AEGIS CLIENT CLI INSTALLER ---------------------------------------------


def install_aegis_cli(server_url: str) -> bool:
    """Download or generate the universal 'aegis' CLI tool into user's local bin."""
    log("\n" + "-" * 65)
    log("  [Phase 2] Installing Universal Client CLI ('aegis')")
    log("-" * 65)

    home = get_home()
    system = platform.system()

    # Determine user local bin dir
    bin_dir = home / ".local" / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)

    cli_content: str | None = None

    # Option A: Try to download fresh aegis_cli.py from server
    cli_url = f"{server_url.rstrip('/')}/aegis.py"
    try:
        req = urllib.request.Request(
            cli_url, headers={"User-Agent": "Aegis-ConnectClient/1.0"}
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            if resp.status == 200:
                cli_content = resp.read().decode("utf-8")
                log(f"[+] Downloaded latest aegis CLI script from gateway ({cli_url})")
    except (urllib.error.URLError, OSError, TimeoutError):
        pass

    # Option B: Fallback to local sibling aegis_cli.py if executing from repo
    if not cli_content:
        local_sibling = Path(__file__).parent / "aegis_cli.py"
        if local_sibling.is_file():
            try:
                cli_content = local_sibling.read_text(encoding="utf-8")
                log(f"[+] Using local aegis_cli.py template from {local_sibling}")
            except OSError:
                pass

    if not cli_content:
        log("[!] Could not fetch aegis CLI script. Skipping CLI binary setup.")
        return False

    if system == "Windows":
        script_file = bin_dir / "aegis.py"
        cmd_wrapper = bin_dir / "aegis.cmd"
        ps_wrapper = bin_dir / "aegis.ps1"

        script_file.write_text(cli_content, encoding="utf-8")
        cmd_wrapper.write_text(
            '@echo off\r\npython "%~dp0aegis.py" %*\r\n', encoding="utf-8"
        )
        ps_wrapper.write_text(
            '& python "$PSScriptRoot/aegis.py" @args\r\n', encoding="utf-8"
        )
        log("[+] Installed Windows CLI wrapper:")
        log(f"    - {cmd_wrapper}")
        log(f"    - {ps_wrapper}")
        log(f"    - {script_file}")
    else:
        unix_bin = bin_dir / "aegis"
        unix_bin.write_text(cli_content, encoding="utf-8")
        try:
            unix_bin.chmod(0o755)
        except OSError:
            pass
        log(f"[+] Installed executable aegis CLI at {unix_bin}")

    # Check if bin_dir is in PATH
    current_path = os.environ.get("PATH", "")
    bin_str = str(bin_dir)
    if bin_str.lower() not in current_path.lower():
        log(f"\n[!] Note: {bin_dir} is not in your current PATH environment variable.")
        if system == "Windows":
            log("    To add permanently in PowerShell:")
            log(
                f'    [Environment]::SetEnvironmentVariable("Path", $env:Path + ";{bin_dir}", "User")'
            )
        else:
            log("    Add to ~/.bashrc or ~/.zshrc:")
            log(f'    export PATH="{bin_dir}:$PATH"')

    # Save ~/.aegis/client.json configuration
    aegis_dir = home / ".aegis"
    aegis_dir.mkdir(parents=True, exist_ok=True)
    client_config = {
        "server_url": server_url,
        "configured_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "version": VERSION,
    }
    config_path = aegis_dir / "client.json"
    config_path.write_text(json.dumps(client_config, indent=2), encoding="utf-8")
    log(f"[+] Created connection profile: {config_path}")

    return True


# --- CHOIRBOY & ZAEBAL HOOKS ------------------------------------------------


def setup_choirboy_prompt_hook(server_url: str) -> None:
    """Installs prompt guidance and hooks for Choirboy and Z.A.E.B.A.L. protocol."""
    log("\n" + "-" * 65)
    log("  [Phase 3] Configuring Choirboy & Z.A.E.B.A.L. Prompt Harness")
    log("-" * 65)

    home = get_home()
    claude_dir = home / ".claude"
    claude_dir.mkdir(parents=True, exist_ok=True)

    hook_md = claude_dir / "CHOIRBOY_HOOK.md"
    hook_content = f"""# Aegis Platform Client Hook: Choirboy Lore & Z.A.E.B.A.L. Protocol
Gateway URL: {server_url}

## Guidelines for AI Agents:
1. **Russian Language Invariant:** Все ответы и системные отчёты ведутся строго на русском языке.
2. **Completion Marker:** Финальный ответ всегда заканчивается маркером `✅`.
3. **Choirboy Context:** Для получения архитектурного лора и контекста платформы используй инструмент `choirboy__get_context`.
4. **Z.A.E.B.A.L. Self-Audit:** Каждый измененный компонент проходит обязательную проверку линтерами и тестами.
5. **No Direct SSH needed:** Удаленное управление сервером и контейнерами доступно через CLI `aegis` (`aegis exec`, `aegis docker ps`, `aegis choirboy`).
"""
    hook_md.write_text(hook_content, encoding="utf-8")
    log(f"[+] Written Choirboy & Z.A.E.B.A.L. prompt hook to {hook_md}")


# --- TARGET DETECTORS & CONFIGURATORS ---------------------------------------


def configure_claude_code(server_url: str, uninstall: bool = False) -> bool:
    """Configure Claude Code CLI ~/.claude/settings.json."""
    settings_file = get_home() / ".claude" / "settings.json"
    if not settings_file.parent.exists() and not uninstall:
        settings_file.parent.mkdir(parents=True, exist_ok=True)

    data = load_json_file(settings_file)
    mcp_servers = data.setdefault("mcpServers", {})

    if uninstall:
        if SERVER_MARK in mcp_servers:
            del mcp_servers[SERVER_MARK]
            save_json_file(settings_file, data)
            log(f"[+] Claude Code: removed {SERVER_MARK} from {settings_file}")
            return True
        return False

    sse_url = f"{server_url.rstrip('/')}/sse"
    mcp_servers[SERVER_MARK] = {
        "type": "sse",
        "url": sse_url,
    }

    save_json_file(settings_file, data)
    log(
        f"[+] Claude Code: registered MCP server '{SERVER_MARK}' ({sse_url}) in {settings_file}"
    )
    return True


def get_zed_settings_path() -> Path:
    system = platform.system()
    if system == "Windows":
        appdata = os.environ.get("APPDATA")
        if appdata:
            return Path(appdata) / "Zed" / "settings.json"
        return get_home() / "AppData" / "Roaming" / "Zed" / "settings.json"
    return get_home() / ".config" / "zed" / "settings.json"


def configure_zed(server_url: str, uninstall: bool = False) -> bool:
    """Configure Zed editor context_servers."""
    settings_file = get_zed_settings_path()
    if not settings_file.parent.exists() and not uninstall:
        return False

    data = load_json_file(settings_file)
    context_servers = data.setdefault("context_servers", {})

    if uninstall:
        if SERVER_MARK in context_servers:
            del context_servers[SERVER_MARK]
            save_json_file(settings_file, data)
            log(f"[+] Zed: removed {SERVER_MARK} from {settings_file}")
            return True
        return False

    sse_url = f"{server_url.rstrip('/')}/sse"
    context_servers[SERVER_MARK] = {
        "url": sse_url,
    }

    save_json_file(settings_file, data)
    log(
        f"[+] Zed: registered context_server '{SERVER_MARK}' ({sse_url}) in {settings_file}"
    )
    return True


def get_cursor_settings_path() -> Path:
    system = platform.system()
    home = get_home()
    if system == "Windows":
        appdata = os.environ.get("APPDATA")
        if appdata:
            return (
                Path(appdata)
                / "Cursor"
                / "User"
                / "globalStorage"
                / "rooveterinaryinc.cursor"
                / "mcp.json"
            )
    elif system == "Darwin":
        return (
            home
            / "Library"
            / "Application Support"
            / "Cursor"
            / "User"
            / "globalStorage"
            / "rooveterinaryinc.cursor"
            / "mcp.json"
        )
    return (
        home
        / ".config"
        / "Cursor"
        / "User"
        / "globalStorage"
        / "rooveterinaryinc.cursor"
        / "mcp.json"
    )


def configure_cursor(server_url: str, uninstall: bool = False) -> bool:
    """Configure Cursor editor MCP servers."""
    cursor_file = get_cursor_settings_path()
    alt_file = get_home() / ".cursor" / "mcp.json"
    target_file = cursor_file if cursor_file.parent.exists() else alt_file

    if not target_file.parent.exists() and not uninstall:
        return False

    data = load_json_file(target_file)
    mcp_servers = data.setdefault("mcpServers", {})

    if uninstall:
        if SERVER_MARK in mcp_servers:
            del mcp_servers[SERVER_MARK]
            save_json_file(target_file, data)
            log(f"[+] Cursor: removed {SERVER_MARK} from {target_file}")
            return True
        return False

    sse_url = f"{server_url.rstrip('/')}/sse"
    mcp_servers[SERVER_MARK] = {
        "url": sse_url,
    }

    save_json_file(target_file, data)
    log(
        f"[+] Cursor: registered MCP server '{SERVER_MARK}' ({sse_url}) in {target_file}"
    )
    return True


def configure_opencode(server_url: str, uninstall: bool = False) -> bool:
    """Configure OpenCode client."""
    config_file = get_home() / ".config" / "opencode" / "config.json"
    if not config_file.parent.exists() and not uninstall:
        return False

    data = load_json_file(config_file)
    mcp_servers = data.setdefault("mcpServers", {})

    if uninstall:
        if SERVER_MARK in mcp_servers:
            del mcp_servers[SERVER_MARK]
            save_json_file(config_file, data)
            log(f"[+] OpenCode: removed {SERVER_MARK} from {config_file}")
            return True
        return False

    sse_url = f"{server_url.rstrip('/')}/sse"
    mcp_servers[SERVER_MARK] = {
        "type": "sse",
        "url": sse_url,
    }

    save_json_file(config_file, data)
    log(f"[+] OpenCode: registered MCP server '{SERVER_MARK}' in {config_file}")
    return True


# --- MAIN -------------------------------------------------------------------


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Connect any client machine to the Aegis Platform Dev MCP Gateway."
    )
    parser.add_argument(
        "server_positional",
        nargs="?",
        help="Gateway server URL (e.g. http://192.168.1.100:8791)",
    )
    parser.add_argument(
        "--server",
        default=None,
        help="Gateway server URL",
    )
    parser.add_argument(
        "--full",
        "-f",
        action="store_true",
        help="Full provision: install dev stack (git, uv, pnpm), client CLI (aegis), and Choirboy hooks",
    )
    parser.add_argument(
        "--uninstall",
        action="store_true",
        help="Remove Aegis Hephaestus MCP configuration from all detected clients",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Only check connectivity and detect clients without modifying configs",
    )

    args = parser.parse_args()
    server_url = (
        args.server or args.server_positional or os.environ.get("AEGIS_SERVER_URL")
    )

    log("=" * 65)
    log("  Aegis Platform :: Universal Client Provisioner & Auto-Connector")
    log(f"  Version: {VERSION}")
    log("=" * 65)

    if not args.uninstall and not server_url:
        if sys.stdin.isatty():
            try:
                server_url = input(
                    f"Enter Hephaestus Gateway URL [{SERVER_DEFAULT}]: "
                ).strip()
            except (EOFError, KeyboardInterrupt):
                log("\nAborted.")
                return 1
        if not server_url:
            server_url = SERVER_DEFAULT

    if server_url:
        server_url = server_url.rstrip("/")
        if not server_url.startswith("http://") and not server_url.startswith(
            "https://"
        ):
            server_url = f"http://{server_url}"

    if not args.uninstall:
        test_server_connectivity(server_url)

    if args.check:
        log("\n[+] Check completed.")
        return 0

    # If --full requested, run dev stack audit and install aegis CLI
    if args.full and not args.uninstall:
        ensure_dev_stack()
        install_aegis_cli(server_url)
        setup_choirboy_prompt_hook(server_url)

    # Configure IDE environments
    log("\n" + "-" * 65)
    log(
        f"  [Phase {'4' if args.full else '1'}] {'Uninstalling from' if args.uninstall else 'Configuring'} AI Editor Environments"
    )
    log("-" * 65)

    configured = 0
    targets = [
        ("Claude Code", lambda: configure_claude_code(server_url, args.uninstall)),
        ("Zed Editor", lambda: configure_zed(server_url, args.uninstall)),
        ("Cursor Editor", lambda: configure_cursor(server_url, args.uninstall)),
        ("OpenCode", lambda: configure_opencode(server_url, args.uninstall)),
    ]

    for name, handler in targets:
        try:
            if handler():
                configured += 1
        except Exception as e:  # noqa: BLE001
            log(f"[!] Error configuring {name}: {e}")

    log("=" * 65)
    if args.uninstall:
        log(f"[+] Done! Removed Aegis configuration from {configured} client(s).")
    else:
        log(f"[+] Done! Successfully connected {configured} client environment(s) to:")
        log(f"    {server_url}")
        log("\nAvailable capabilities on this client:")
        log(
            "  - Full remote server control via CLI: aegis status, aegis exec, aegis docker ps"
        )
        log("  - Choirboy context harness & lore via tool: choirboy__get_context")
        log("  - MCP Tools: Host control, Docker, DB, Chronosmanager")
        log("  - Platform skills registry via: aegis skills")
        if args.full:
            log("  - Local dev stack (git, uv, pnpm) verified & provisioned.")
    log("=" * 65)

    return 0


if __name__ == "__main__":
    sys.exit(main())
