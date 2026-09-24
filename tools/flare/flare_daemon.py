#!/usr/bin/env python3
"""
Flare Headless MCP Daemon Manager.

Provides headless execution, monitoring, and lifecycle control for the Flare
architecture & codebase graph inspector MCP server.

GUI suppression contract (GUI Freeze invariant: MCP/CLI only, zero UI layers):
- Windows: Flare.exe is spawned detached (DETACHED_PROCESS | CREATE_NO_WINDOW),
  and every top-level window of every Flare process is force-hidden via Win32
  ShowWindow(SW_HIDE) with repeated passes — Electron creates its BrowserWindow
  asynchronously, so a single hide is not enough. Hiding (unlike closing) does
  not trigger Electron's window-all-closed shutdown: the process keeps serving
  MCP with zero visible windows.
- Linux: launches via xvfb-run (virtual framebuffer) or headless Electron flags.

Endpoints provided by Flare:
- MCP JSON-RPC / SSE: http://127.0.0.1:{port}/mcp/{slug}
"""

import argparse
import json
import os
import platform
import re
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

DEFAULT_PORT = int(os.environ.get("FLARE_PORT", "7345"))
DEFAULT_HOST = os.environ.get("FLARE_HOST", "127.0.0.1")

# Имя образа процесса Flare (для обнаружения и подавления окон).
FLARE_IMAGE_NAME = "Flare.exe"
# Win32 ShowWindow command: полное скрытие окна (исчезает и из Alt-Tab).
_SW_HIDE = 0


def get_default_project_root() -> Path:
    """Find Aegis workspace or fallback to current working directory."""
    for env_var in ("AEGIS_ROOT", "AEGIS_PLATFORM_DIR", "WORKSPACE_ROOT"):
        val = os.environ.get(env_var)
        if val and Path(val).is_dir():
            return Path(val).resolve()

    # Try parent directory if we are inside hephaestus-tools/tools/flare
    current = Path(__file__).resolve().parent
    for p in [current] + list(current.parents):
        if (
            (p / "aegis-platform").is_dir()
            or (p.parent / "aegis-platform").is_dir()
        ):
            return (p / "aegis-platform").resolve()
        if p.name == "aegis-platform":
            return p.resolve()
        if (
            (p / "services").is_dir()
            and (p / "packages").is_dir()
            and p.name != "hephaestus-tools"
        ):
            return p.resolve()

    # Fallback to current working directory
    return Path.cwd().resolve()


def get_project_slug(project_path: Path) -> str:
    """Derive project slug matching Flare's internal slug generator."""
    name = project_path.resolve().name
    slug = re.sub(r"[^a-zA-Z0-9_-]", "-", name.lower()).strip("-")
    return slug or "default"


def flare_pids(image_name: str = FLARE_IMAGE_NAME) -> list:
    """Collects PIDs of all processes running the Flare image.

    Контракт:
        args:
            image_name: имя образа процесса (без пути).
        returns:
            Список int-PID; пустой список, если Flare не запущен или платформа
            не распознана (fail-soft: подавление — best effort).
    """
    system = platform.system()
    try:
        if system == "Windows":
            flags = (
                subprocess.CREATE_NO_WINDOW
                if hasattr(subprocess, "CREATE_NO_WINDOW")
                else 0
            )
            out = subprocess.check_output(
                ["tasklist", "/FI", f"IMAGENAME eq {image_name}", "/FO", "CSV", "/NH"],
                creationflags=flags,
                stderr=subprocess.DEVNULL,
            )
            pids = []
            for line in out.decode("utf-8", errors="ignore").splitlines():
                cells = [c.strip().strip('"') for c in line.split('","')]
                if len(cells) >= 2 and cells[1].isdigit():
                    pids.append(int(cells[1]))
            return pids
        if system in ("Linux", "Darwin"):
            exact_name = image_name.replace(".exe", "")
            out = subprocess.check_output(
                ["pgrep", "-x", exact_name],
                stderr=subprocess.DEVNULL,
            )
            return [int(p) for p in out.decode().split() if p.strip().isdigit()]
    except (subprocess.SubprocessError, OSError, ValueError):
        return []
    return []


def _enumerate_flare_windows(pids: set, hide: bool) -> int:
    """Обходит top-level окна системы и скрывает (hide=True) или считает окна Flare.

    Контракт:
        args:
            pids: множество PID процессов Flare;
            hide: True — ShowWindow(SW_HIDE) для каждого видимого окна.
        returns:
            Число обработанных видимых окон. Только Windows; на прочих ОС — 0.
        invariant:
            Окна скрываются, но не закрываются: Electron не получает
            window-all-closed и продолжает обслуживать MCP-эндпоинт.
    """
    if platform.system() != "Windows" or not pids:
        return 0
    try:
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        affected = 0

        def _enum_callback(hwnd, lparam):
            nonlocal affected
            owner_pid = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner_pid))
            if owner_pid.value in pids and user32.IsWindowVisible(hwnd):
                affected += 1
                if hide:
                    user32.ShowWindow(hwnd, _SW_HIDE)
            return True

        user32.EnumWindows(WNDENUMPROC(_enum_callback), 0)
        return affected
    except (OSError, AttributeError, ValueError):
        return 0


def hide_flare_windows() -> int:
    """Скрывает все видимые top-level окна всех процессов Flare (Win32 SW_HIDE).

    Контракт:
        returns:
            Число скрытых окон при данном проходе; 0 на не-Windows или если
            видимых окон нет. Процессы не завершаются — MCP-эндпоинт живёт.
    """
    return _enumerate_flare_windows(set(flare_pids()), hide=True)


def count_visible_flare_windows() -> int:
    """Считает текущие видимые top-level окна процессов Flare (для status/гейтов)."""
    return _enumerate_flare_windows(set(flare_pids()), hide=False)


def suppress_flare_gui(duration: float = 15.0, interval: float = 1.0) -> int:
    """Подавляет GUI Flare повторными проходами скрытия в течение duration секунд.

    Контракт:
        args:
            duration: общая длительность наблюдения (Electron создаёт
                BrowserWindow асинхронно и может пересоздавать окно);
            interval: пауза между проходами.
        returns:
            Суммарное число скрытых окон за все проходы.
        invariant:
            Стартовое окно, всплывающие диалоги и пересозданные окна — всё
            скрывается; MCP-процессы продолжают работу.
    """
    deadline = time.time() + duration
    total = 0
    while True:
        total += hide_flare_windows()
        if time.time() >= deadline:
            break
        time.sleep(interval)
    return total


def get_state_dir() -> Path:
    """Determine state directory for PID and log files per Aegis standards.

    Контракт:
        Порядок резолвинга: env `AEGIS_DATA` → `~/.aegis/data` (вне исходников)
        — runtime-файлы никогда не пишутся внутрь репозитория (инвариант №6).
    """
    aegis_data = os.environ.get("AEGIS_DATA")
    if aegis_data and Path(aegis_data).is_dir():
        state_dir = Path(aegis_data) / "flare"
    else:
        state_dir = Path.home() / ".aegis" / "data" / "flare"

    state_dir.mkdir(parents=True, exist_ok=True)
    return state_dir


def find_flare_binary() -> Path | None:
    """Auto-detect Flare executable across Windows and Linux platforms."""
    # 1. User override via environment
    env_bin = os.environ.get("FLARE_BIN")
    if env_bin and Path(env_bin).is_file():
        return Path(env_bin).resolve()

    system = platform.system()
    if system == "Windows":
        candidates = [
            Path(os.path.expandvars(r"%LOCALAPPDATA%\Programs\Flare\Flare.exe")),
            Path(os.path.expandvars(r"%PROGRAMFILES%\Flare\Flare.exe")),
            Path(os.path.expandvars(r"%PROGRAMFILES(X86)%\Flare\Flare.exe")),
        ]
        for c in candidates:
            if c.is_file():
                return c.resolve()

        # Check PATH
        which_flare = shutil.which("Flare.exe") or shutil.which("flare")
        if which_flare:
            return Path(which_flare).resolve()

    elif system == "Linux":
        which_flare = shutil.which("flare") or shutil.which("Flare")
        if which_flare:
            return Path(which_flare).resolve()

        candidates = [
            Path("/usr/bin/flare"),
            Path("/usr/local/bin/flare"),
            Path("/opt/flare/flare"),
            Path(os.path.expanduser("~/.local/bin/flare")),
        ]
        for c in candidates:
            if c.is_file() and os.access(c, os.X_OK):
                return c.resolve()

    return None


def get_pid_file() -> Path:
    return get_state_dir() / "flare.pid"


def get_log_file() -> Path:
    return get_state_dir() / "flare.log"


def read_pid() -> int | None:
    pid_file = get_pid_file()
    if not pid_file.exists():
        return None
    try:
        content = pid_file.read_text(encoding="utf-8").strip()
        if content:
            return int(content)
    except (ValueError, OSError):
        pass
    return None


def write_pid(pid: int) -> None:
    get_pid_file().write_text(str(pid), encoding="utf-8")


def clear_pid() -> None:
    pid_file = get_pid_file()
    if pid_file.exists():
        try:
            pid_file.unlink()
        except OSError:
            pass


def is_process_alive(pid: int) -> bool:
    """Check if process with PID is currently running."""
    if pid <= 0:
        return False
    if platform.system() == "Windows":
        try:
            import ctypes

            PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
            SYNCHRONIZE = 0x00100000
            handle = ctypes.windll.kernel32.OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, False, pid
            )
            if not handle:
                return False
            exit_code = ctypes.c_ulong()
            ctypes.windll.kernel32.GetExitCodeProcess(handle, ctypes.byref(exit_code))
            ctypes.windll.kernel32.CloseHandle(handle)
            STILL_ACTIVE = 259
            return exit_code.value == STILL_ACTIVE
        except Exception:  # noqa: BLE001 — Win32 API может бросить произвольное; фолбэк через tasklist
            try:
                out = subprocess.check_output(
                    ["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                    creationflags=subprocess.CREATE_NO_WINDOW
                    if hasattr(subprocess, "CREATE_NO_WINDOW")
                    else 0,
                    stderr=subprocess.DEVNULL,
                )
                return str(pid).encode("ascii") in out
            except subprocess.SubprocessError:
                return False
    else:
        try:
            os.kill(pid, 0)
            return True
        except (OSError, ProcessLookupError):
            return False


def probe_mcp_health(
    host: str, port: int, slug: str, timeout: float = 5.0
) -> tuple[bool, dict[str, Any] | None]:
    """Probe Flare MCP server over HTTP and query tools count."""
    url = f"http://{host}:{port}/mcp/{slug}"
    req_body = json.dumps(
        {"jsonrpc": "2.0", "id": "healthcheck", "method": "tools/list", "params": {}}
    ).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=req_body,
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            content_type = resp.headers.get("Content-Type", "")
            data = resp.read()
            if "text/event-stream" in content_type:
                # SSE response format: data: {...}
                text = data.decode("utf-8", errors="ignore")
                for line in text.splitlines():
                    if line.startswith("data:"):
                        payload = json.loads(line[5:].strip())
                        return True, payload
                return True, {"raw": text[:200]}
            else:
                payload = json.loads(data.decode("utf-8", errors="ignore"))
                return True, payload
    except (
        urllib.error.URLError,
        urllib.error.HTTPError,
        TimeoutError,
        json.JSONDecodeError,
        OSError,
    ):
        return False, None


def start_daemon(
    project: Path,
    port: int,
    flare_bin: Path | None = None,
    wait_ready: bool = True,
    host: str = DEFAULT_HOST,
) -> int:
    """Start Flare in headless mode in the background."""
    bin_path = flare_bin or find_flare_binary()
    if not bin_path or not bin_path.exists():
        sys.stderr.write(
            "[-] Error: Flare executable not found. Set FLARE_BIN env var or install Flare.\n"
        )
        return 1

    project = project.resolve()
    if not project.is_dir():
        sys.stderr.write(
            f"[-] Error: Target project directory does not exist: {project}\n"
        )
        return 1

    slug = get_project_slug(project)
    pid = read_pid()

    if pid and is_process_alive(pid):
        is_healthy, _ = probe_mcp_health(host, port, slug, timeout=1.0)
        status_msg = (
            "healthy & responsive"
            if is_healthy
            else "running but waiting for MCP ready"
        )
        print(f"[*] Flare daemon is already running (PID {pid}, status: {status_msg})")
        print(f"[*] Endpoint: http://{host}:{port}/mcp/{slug}")
        if platform.system() == "Windows":
            # Подавляем GUI и у уже запущенного (в т.ч. вручную) экземпляра:
            # инвариант MCP-only распространяется на любой процесс Flare.
            hidden = suppress_flare_gui(duration=5.0, interval=1.0)
            visible = count_visible_flare_windows()
            print(
                f"[+] GUI suppression: {hidden} window(s) hidden, {visible} still visible"
            )
        return 0

    # Ensure stale PID file is cleaned up
    clear_pid()

    env = os.environ.copy()
    env["FLARE_PROJECT"] = str(project)

    system = platform.system()
    log_path = get_log_file()
    log_fp = open(log_path, "a", encoding="utf-8")  # noqa: SIM115 — лог живёт дольше функции (stdout/stderr демона)

    cmd = []
    creationflags = 0
    start_new_session = False

    if system == "Windows":
        cmd = [str(bin_path), "--no-sandbox", "--disable-gpu"]
        # Windows background execution: zero console window, detached process
        DETACHED_PROCESS = 0x00000008
        CREATE_NO_WINDOW = 0x08000000
        creationflags = DETACHED_PROCESS | CREATE_NO_WINDOW
    elif system == "Linux":
        has_display = bool(os.environ.get("DISPLAY"))
        xvfb_bin = shutil.which("xvfb-run")

        if not has_display and xvfb_bin:
            # Headless Linux with Xvfb
            cmd = ["xvfb-run", "-a", str(bin_path), "--no-sandbox", "--disable-gpu"]
        else:
            # Either DISPLAY exists or using Chromium headless flags
            cmd = [str(bin_path), "--headless=new", "--no-sandbox", "--disable-gpu"]

        start_new_session = True
    else:
        cmd = [str(bin_path), "--no-sandbox"]
        start_new_session = True

    print("[*] Starting Flare Headless Daemon...")
    print(f"    Binary:  {bin_path}")
    print(f"    Project: {project} (slug: {slug})")
    print(f"    Port:    {port}")
    print(f"    Logs:    {log_path}")

    proc = subprocess.Popen(
        cmd,
        env=env,
        stdout=log_fp,
        stderr=log_fp,
        stdin=subprocess.DEVNULL,
        creationflags=creationflags,
        start_new_session=start_new_session,
    )

    write_pid(proc.pid)
    print(f"[+] Flare process spawned with PID {proc.pid}")

    if wait_ready:
        print(
            f"[*] Waiting for MCP endpoint to become ready at http://{host}:{port}/mcp/{slug}..."
        )
        ready = False
        tools_count = 0
        for _ in range(20):  # Wait up to 10 seconds (0.5s intervals)
            time.sleep(0.5)
            if not is_process_alive(proc.pid):
                sys.stderr.write(
                    f"[-] Error: Flare process died prematurely. Check logs at {log_path}\n"
                )
                clear_pid()
                return 1
            ok, payload = probe_mcp_health(host, port, slug, timeout=1.0)
            if ok:
                ready = True
                if payload and "result" in payload and "tools" in payload["result"]:
                    tools_count = len(payload["result"]["tools"])
                break

        if ready:
            print(f"[+] Flare MCP server is READY! Loaded {tools_count} tools.")
            print(f"[+] MCP Endpoint: http://{host}:{port}/mcp/{slug}")
        else:
            print(
                f"[!] Flare spawned (PID {proc.pid}), but MCP health check timed out. Daemon may still be indexing."
            )
            print(f"[!] Check logs: {log_path}")

    if platform.system() == "Windows":
        # MCP-only контракт: Electron создаёт BrowserWindow асинхронно после
        # спавна, поэтому окна скрываются повторными проходами, а не однократно.
        hidden = suppress_flare_gui(duration=15.0, interval=1.0)
        visible = count_visible_flare_windows()
        print(
            f"[+] GUI suppression: {hidden} window(s) hidden, {visible} still visible"
        )

    return 0


def stop_daemon() -> int:
    """Terminate Flare daemon and ALL Flare processes (GUI never survives)."""
    pid = read_pid()
    tracked_alive = bool(pid and is_process_alive(pid))

    if tracked_alive:
        print(f"[*] Stopping Flare daemon (PID {pid})...")
        system = platform.system()

        if system == "Windows":
            try:
                subprocess.run(
                    ["taskkill", "/F", "/T", "/PID", str(pid)],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    check=False,
                )
            except subprocess.SubprocessError:
                pass
        else:
            try:
                os.kill(pid, signal.SIGTERM)
                time.sleep(1.0)
                if is_process_alive(pid):
                    os.kill(pid, signal.SIGKILL)
            except OSError:
                pass

        # Wait for process exit
        for _ in range(10):
            if not is_process_alive(pid):
                break
            time.sleep(0.3)

    # Image sweep: экземпляры, запущенные вне демона (вручную), тоже снимаются —
    # иначе остался бы живой GUI-процесс, нарушающий контракт MCP-only.
    remaining = flare_pids()
    if remaining:
        print(f"[*] Sweeping remaining Flare processes: {remaining}")
        if platform.system() == "Windows":
            subprocess.run(
                ["taskkill", "/F", "/T", "/IM", FLARE_IMAGE_NAME],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
            )
        else:
            for leftover_pid in remaining:
                try:
                    os.kill(leftover_pid, signal.SIGKILL)
                except OSError:
                    pass
        for _ in range(10):
            if not flare_pids():
                break
            time.sleep(0.3)

    clear_pid()
    if not tracked_alive and not remaining:
        print("[-] Flare daemon is not currently running.")
        return 0
    print("[+] Flare daemon stopped: all Flare processes terminated.")
    return 0


def get_status(project: Path, port: int, host: str = DEFAULT_HOST) -> dict[str, Any]:
    """Retrieve structured daemon status."""
    pid = read_pid()
    project = project.resolve()
    slug = get_project_slug(project)
    alive = is_process_alive(pid) if pid else False

    is_healthy, payload = (
        probe_mcp_health(host, port, slug, timeout=2.0) if alive else (False, None)
    )
    tools = []
    if payload and isinstance(payload, dict):
        res = payload.get("result", {})
        if "tools" in res and isinstance(res["tools"], list):
            tools = [
                t.get("name")
                for t in res["tools"]
                if isinstance(t, dict) and "name" in t
            ]

    return {
        "running": alive,
        "pid": pid if alive else None,
        "healthy": is_healthy,
        "project": str(project),
        "slug": slug,
        "port": port,
        "endpoint": f"http://{host}:{port}/mcp/{slug}",
        "tools_count": len(tools),
        "tools": tools,
        "visible_windows": count_visible_flare_windows(),
        "log_file": str(get_log_file()),
        "flare_bin": str(find_flare_binary() or "Not found"),
    }


def print_status(status_info: dict[str, Any], json_output: bool = False) -> None:
    if json_output:
        print(json.dumps(status_info, indent=2, ensure_ascii=False))
        return

    print("=" * 60)
    print(" Flare Headless MCP Daemon Status")
    print("=" * 60)
    status_str = "RUNNING" if status_info["running"] else "STOPPED"
    health_str = (
        "HEALTHY"
        if status_info["healthy"]
        else ("UNRESPONSIVE" if status_info["running"] else "N/A")
    )

    print(f" Status:       {status_str} ({health_str})")
    print(f" PID:          {status_info['pid'] or 'None'}")
    print(f" Flare Binary: {status_info['flare_bin']}")
    print(f" Project:      {status_info['project']}")
    print(f" Slug:         {status_info['slug']}")
    print(f" Endpoint:     {status_info['endpoint']}")
    print(f" Tools count:  {status_info['tools_count']}")
    print(f" Visible GUI:  {status_info['visible_windows']} window(s) (target: 0)")
    if status_info["tools"]:
        sample = ", ".join(status_info["tools"][:6])
        if len(status_info["tools"]) > 6:
            sample += f" ... (+{len(status_info['tools']) - 6} more)"
        print(f" Tools sample: {sample}")
    print(f" Log file:     {status_info['log_file']}")
    print("=" * 60)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Flare Headless MCP Daemon Manager (Aegis Platform)",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "action",
        choices=["start", "stop", "restart", "status", "hide"],
        help="Action to perform: start, stop, restart, status, hide",
    )
    parser.add_argument(
        "--project",
        type=Path,
        default=get_default_project_root(),
        help="Target project directory for Flare (default: Aegis workspace root)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=DEFAULT_PORT,
        help=f"Flare MCP port (default: {DEFAULT_PORT})",
    )
    parser.add_argument(
        "--host",
        default=DEFAULT_HOST,
        help=f"Flare MCP host (default: {DEFAULT_HOST}, env FLARE_HOST)",
    )
    parser.add_argument(
        "--bin",
        type=Path,
        default=None,
        help="Custom path to Flare executable (overrides auto-detection)",
    )
    parser.add_argument(
        "--no-wait",
        action="store_true",
        help="Do not wait for MCP server to become healthy on start",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Output status as JSON",
    )

    args = parser.parse_args()

    if args.action == "start":
        return start_daemon(
            args.project,
            args.port,
            args.bin,
            wait_ready=not args.no_wait,
            host=args.host,
        )
    elif args.action == "stop":
        return stop_daemon()
    elif args.action == "restart":
        stop_daemon()
        time.sleep(1.0)
        return start_daemon(
            args.project,
            args.port,
            args.bin,
            wait_ready=not args.no_wait,
            host=args.host,
        )
    elif args.action == "status":
        status_info = get_status(args.project, args.port, args.host)
        print_status(status_info, json_output=args.json)
        return 0 if status_info["running"] else 1
    elif args.action == "hide":
        # Ручное подавление GUI: для любого запущенного Flare (например,
        # открытого пользователем вручную) окна скрываются, процессы живут.
        hidden = suppress_flare_gui(duration=5.0, interval=1.0)
        visible = count_visible_flare_windows()
        print(
            f"[+] GUI suppression: {hidden} window(s) hidden, {visible} still visible"
        )
        return 0

    return 0


if __name__ == "__main__":
    sys.exit(main())
