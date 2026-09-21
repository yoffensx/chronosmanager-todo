#!/usr/bin/env python3
"""aegis — Universal Client CLI for Aegis Platform & Hephaestus Tools.

Allows client machines to inspect and control dedicated servers, execute remote commands,
manage Docker containers, query Chronosmanager tasks, and fetch Choirboy lore via the
Hephaestus Dev Gateway (:8791).

Usage:
  aegis ping                          Test connectivity to platform gateway
  aegis status                        Show platform health, servers, and uptime
  aegis exec "<command>"              Execute a remote command on the server
  aegis docker ps                     List Docker containers on the server
  aegis docker logs <container>       Get recent logs for a container
  aegis choirboy [research_id]        Fetch Choirboy lore or specific research document
  aegis skills                        List all registered skills on the gateway
  aegis tools                         List all available MCP tools
  aegis config                        Show current client connection profile
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

CONFIG_PATH = Path.home() / ".aegis" / "client.json"


def load_config() -> dict[str, Any]:
    if not CONFIG_PATH.is_file():
        return {
            "server_url": os.environ.get("AEGIS_SERVER_URL", "http://localhost:8791"),
            "api_token": os.environ.get("AEGIS_API_TOKEN"),
        }
    try:
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError) as e:
        print(f"[!] Warning reading {CONFIG_PATH}: {e}", file=sys.stderr)
        return {"server_url": "http://localhost:8791"}


def api_request(
    server_url: str,
    path: str,
    method: str = "GET",
    body: dict[str, Any] | None = None,
    api_token: str | None = None,
    timeout: int = 15,
) -> dict[str, Any]:
    url = f"{server_url.rstrip('/')}/{path.lstrip('/')}"
    headers = {
        "User-Agent": "Aegis-ClientCLI/1.0",
        "Accept": "application/json",
    }
    if api_token:
        headers["Authorization"] = f"Bearer {api_token}"

    data_bytes = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data_bytes = json.dumps(body).encode("utf-8")

    req = urllib.request.Request(url, data=data_bytes, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            if not raw:
                return {}
            return json.loads(raw)
    except urllib.error.HTTPError as e:
        err_msg = e.read().decode("utf-8", errors="replace")
        try:
            return json.loads(err_msg)
        except json.JSONDecodeError:
            return {"error": f"HTTP {e.code}: {e.reason}", "detail": err_msg}
    except (urllib.error.URLError, OSError, TimeoutError) as e:
        return {"error": "Connection failed", "detail": str(e)}


def call_tool(
    server_url: str,
    tool_name: str,
    args: dict[str, Any],
    api_token: str | None = None,
) -> dict[str, Any]:
    return api_request(
        server_url,
        f"/api/tools/{tool_name}/call",
        method="POST",
        body={"arguments": args},
        api_token=api_token,
    )


# --- COMMAND HANDLERS -------------------------------------------------------


def cmd_ping(server_url: str, api_token: str | None) -> int:
    res = api_request(server_url, "/health", api_token=api_token)
    if "error" in res:
        print(f"[-] Ping failed: {res.get('error')} ({res.get('detail')})")
        return 1
    print(f"[+] Pong! Gateway is active at {server_url}")
    print(f"    Status:  {res.get('status', 'unknown')}")
    print(f"    Version: {res.get('version', '0.1.0')}")
    return 0


def cmd_status(server_url: str, api_token: str | None) -> int:
    res = api_request(server_url, "/health", api_token=api_token)
    if "error" in res:
        print(f"[-] Failed to fetch status: {res.get('detail')}")
        return 1

    print("=" * 60)
    print(f"  Aegis Platform :: Gateway Status ({server_url})")
    print("=" * 60)
    print(f"Gateway:    {res.get('status', 'ok').upper()}")
    print(f"Version:    {res.get('version', '0.1.0')}")
    print(f"Uptime:     {res.get('uptimeSeconds', 0):.1f}s")
    print(f"Timestamp:  {res.get('timestamp')}")

    upstreams = res.get("upstreams", {})
    print(f"\nUpstream Servers ({len(upstreams)}):")
    for s_name, s_data in upstreams.items():
        st = s_data.get("status", "unknown")
        tools_cnt = s_data.get("toolsCount", 0)
        indicator = "[+]" if st in ("Connected", "Ready") else "[-]"
        print(f"  {indicator} {s_name:<20} | {st:<12} | {tools_cnt} tool(s)")

    skills = res.get("skills", {})
    print(
        f"\nSkills: {skills.get('total', 0)} registered ({skills.get('builtin', 0)} builtin)"
    )
    print("=" * 60)
    return 0


def cmd_exec(server_url: str, api_token: str | None, command: str) -> int:
    print(f"[*] Executing on server: {command}")
    res = call_tool(server_url, "host__bash_exec", {"command": command}, api_token)
    if "error" in res:
        print(f"[-] Execution error: {res.get('detail', res.get('message'))}")
        return 1

    tool_res = res.get("result", {})
    content = tool_res.get("content", [])
    for item in content:
        if isinstance(item, dict) and "text" in item:
            print(item["text"])
        else:
            print(item)
    return 0 if not tool_res.get("isError") else 1


def cmd_docker(
    server_url: str, api_token: str | None, subcmd: str, arg: str | None
) -> int:
    if subcmd == "ps":
        res = call_tool(server_url, "host__docker_ps", {"all": True}, api_token)
        if "error" in res:
            print(f"[-] Docker ps failed: {res.get('detail')}")
            return 1
        content = res.get("result", {}).get("content", [])
        for item in content:
            print(item.get("text", item))
        return 0

    if subcmd == "logs":
        if not arg:
            print("[-] Container ID or name required for docker logs")
            return 1
        res = call_tool(
            server_url,
            "host__bash_exec",
            {"command": f"docker logs --tail 100 {arg}"},
            api_token,
        )
        content = res.get("result", {}).get("content", [])
        for item in content:
            print(item.get("text", item))
        return 0

    print(f"[-] Unknown docker command: {subcmd}. Use: ps, logs <container>")
    return 1


def cmd_choirboy(
    server_url: str, api_token: str | None, research_id: str | None
) -> int:
    args: dict[str, Any] = {"format": "plain"}
    if research_id:
        args["include_research"] = [research_id]

    res = call_tool(server_url, "choirboy__get_context", args, api_token)
    if "error" in res:
        print(f"[-] Failed to fetch Choirboy context: {res.get('detail')}")
        return 1

    content = res.get("result", {}).get("content", [])
    for item in content:
        print(item.get("text", item))
    return 0


def cmd_skills(server_url: str, api_token: str | None) -> int:
    res = api_request(server_url, "/api/skills", api_token=api_token)
    if "error" in res:
        print(f"[-] Failed to fetch skills: {res.get('detail')}")
        return 1

    skills = res.get("items", [])
    print(f"\nRegistered Skills ({len(skills)}):")
    for s in skills:
        meta = s.get("metadata", {})
        name = meta.get("name", "unnamed")
        title = meta.get("title", "")
        desc = meta.get("description", "")
        print(f"  * {name:<24} - {title or desc[:60]}")
    print()
    return 0


def cmd_tools(server_url: str, api_token: str | None) -> int:
    res = api_request(server_url, "/api/tools", api_token=api_token)
    if "error" in res:
        print(f"[-] Failed to fetch tools: {res.get('detail')}")
        return 1

    tools = res.get("items", [])
    print(f"\nAvailable Tools ({len(tools)}):")
    for t in tools:
        name = t.get("name", "unnamed")
        server = t.get("serverName", "unknown")
        desc = t.get("description", "")
        print(f"  * {name:<32} [{server}] - {desc[:50]}...")
    print()
    return 0


def cmd_config() -> int:
    print("=" * 60)
    print(f"  Client Connection Profile: {CONFIG_PATH}")
    print("=" * 60)
    if CONFIG_PATH.is_file():
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            print(f.read().strip())
    else:
        print("  No client configuration found. Run connect-client.py to setup.")
    print("=" * 60)
    return 0


def main(argv: list[str] | None = None) -> int:
    if argv is None:
        argv = sys.argv[1:]

    cfg = load_config()
    server_url = cfg.get("server_url", "http://localhost:8791")
    api_token = cfg.get("api_token")

    parser = argparse.ArgumentParser(
        prog="aegis",
        description="Aegis Platform Client Control CLI",
    )
    parser.add_argument(
        "--server",
        default=server_url,
        help=f"Override gateway server URL (current: {server_url})",
    )

    subparsers = parser.add_subparsers(dest="command")

    subparsers.add_parser("ping", help="Test connectivity to gateway")
    subparsers.add_parser("status", help="Show platform health and upstreams")
    subparsers.add_parser("skills", help="List registered skills")
    subparsers.add_parser("tools", help="List all available MCP tools")
    subparsers.add_parser("config", help="Show current client configuration")

    exec_parser = subparsers.add_parser(
        "exec", help="Run remote bash command on server"
    )
    exec_parser.add_argument("cmd", help="Command to execute on server")

    docker_parser = subparsers.add_parser(
        "docker", help="Manage server Docker containers"
    )
    docker_parser.add_argument(
        "subcommand", choices=["ps", "logs"], help="Docker action"
    )
    docker_parser.add_argument(
        "container", nargs="?", help="Container name or ID (for logs)"
    )

    choirboy_parser = subparsers.add_parser(
        "choirboy", help="Fetch Choirboy lore and research"
    )
    choirboy_parser.add_argument(
        "research", nargs="?", help="Optional research ID (e.g. 11, 21)"
    )

    args = parser.parse_args(argv)
    if not args.command:
        parser.print_help()
        return 0

    s_url = args.server

    if args.command == "ping":
        return cmd_ping(s_url, api_token)
    elif args.command == "status":
        return cmd_status(s_url, api_token)
    elif args.command == "skills":
        return cmd_skills(s_url, api_token)
    elif args.command == "tools":
        return cmd_tools(s_url, api_token)
    elif args.command == "config":
        return cmd_config()
    elif args.command == "exec":
        return cmd_exec(s_url, api_token, args.cmd)
    elif args.command == "docker":
        return cmd_docker(s_url, api_token, args.subcommand, args.container)
    elif args.command == "choirboy":
        return cmd_choirboy(s_url, api_token, args.research)

    return 0


if __name__ == "__main__":
    sys.exit(main())
