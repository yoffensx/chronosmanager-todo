#!/usr/bin/env node
/**
 * @aegis/obsidian-todo-mcp — STDIO MCP proxy over talos.connectors.mcp.server
 *
 * Тонкий прокси: spawn Python MCP-сервера и прозрачно транслирует JSON-RPC
 * через stdin/stdout. Нужен агентам и инструментам, которые конфигурируют
 * MCP-серверы через node-бинари (Antigravity, Claude Code, OpenCode, Zed).
 *
 * Архитектура:
 *   stdin  → proxy → python -m talos.connectors.mcp.server stdin
 *   stdout ← proxy ← python -m talos.connectors.mcp.server stdout
 *   stderr ← proxy ← python -m talos.connectors.mcp.server stderr (forwarded)
 *
 * Конфигурация (env):
 *   TALOS_PYTHON     — путь к Python-интерпретатору (default: "python")
 *   TALOS_VAULT_ROOT — корень Obsidian Vault (прокидывается в env Python)
 *   TALOS_DEBUG      — "1" для verbose-лога stderr о жизненном цикле прокси
 */

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import process from "node:process";

// ---------------------------------------------------------------------------
// Конфигурация из окружения
// ---------------------------------------------------------------------------

const PYTHON = process.env["TALOS_PYTHON"] ?? "python";
const DEBUG = process.env["TALOS_DEBUG"] === "1";

function log(msg: string): void {
  if (DEBUG) {
    process.stderr.write(`[obsidian-todo-mcp] ${msg}\n`);
  }
}

// ---------------------------------------------------------------------------
// Запуск Python MCP-сервера
// ---------------------------------------------------------------------------

function spawnMcpServer(): ChildProcessWithoutNullStreams {
  const args = ["-X", "utf8", "-m", "talos.connectors.mcp.server"];

  // PYTHONPATH: добавляем apps/talos/src относительно package root
  const pkgRoot = new URL("../../", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
  const srcPath = `${pkgRoot}apps/talos/src`;

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PYTHONIOENCODING: "utf-8",
    PYTHONPATH: [srcPath, process.env["PYTHONPATH"] ?? ""].filter(Boolean).join(
      process.platform === "win32" ? ";" : ":"
    ),
  };

  log(`spawn: ${PYTHON} ${args.join(" ")}`);
  log(`PYTHONPATH: ${env["PYTHONPATH"]}`);

  return spawn(PYTHON, args, {
    stdio: ["pipe", "pipe", "pipe"],
    env,
    windowsHide: true,
  });
}

// ---------------------------------------------------------------------------
// Основной прокси-цикл
// ---------------------------------------------------------------------------

function main(): void {
  const child = spawnMcpServer();

  // stdin → child.stdin
  process.stdin.pipe(child.stdin);

  // child.stdout → stdout (JSON-RPC ответы)
  child.stdout.pipe(process.stdout);

  // child.stderr → stderr (ошибки Python видны в консоли агента)
  child.stderr.on("data", (chunk: Buffer) => {
    process.stderr.write(chunk);
  });

  // Жизненный цикл
  child.on("spawn", () => log("Python MCP server spawned"));

  child.on("error", (err: Error) => {
    process.stderr.write(`[obsidian-todo-mcp] spawn error: ${err.message}\n`);
    process.exit(1);
  });

  child.on("exit", (code: number | null, signal: NodeJS.Signals | null) => {
    log(`Python MCP server exited: code=${code} signal=${signal}`);
    process.exit(code ?? (signal ? 1 : 0));
  });

  // Сигналы — корректное завершение
  const shutdown = (sig: NodeJS.Signals): void => {
    log(`received ${sig}, forwarding to child`);
    child.kill(sig);
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  // stdin EOF → EOF в child
  process.stdin.on("end", () => {
    child.stdin.end();
  });
}

main();
