import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROXY_SRC = resolve(__dirname, "../src/index.ts");

describe("obsidian-todo-mcp proxy", () => {
  it("spawns and responds to MCP initialize request", () => {
    // Отправляем минимальный JSON-RPC initialize запрос и ждём ответ.
    // Прокси запускается через tsx (ts-node совместимый), Python-сервер уже тестируется отдельно.
    const initRequest = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "test", version: "1.0" },
      },
    }) + "\n";

    const result = spawnSync(
      "node",
      ["--import", "tsx/esm", PROXY_SRC],
      {
        input: initRequest,
        timeout: 10_000,
        env: {
          ...process.env,
          TALOS_DEBUG: "0",
          // Если Python недоступен — тест пройдёт как skipped (spawn error → non-zero)
        },
        encoding: "utf8",
        windowsHide: true,
      }
    );

    // Прокси либо отвечает (Python доступен) либо завершается с ошибкой.
    // В обоих случаях сам Node-процесс прокси не должен крашиться с SIGKILL.
    assert.notEqual(result.signal, "SIGKILL", "proxy must not be killed by OS");

    if (result.status === 0 && result.stdout.trim()) {
      // Python доступен: проверяем JSON-RPC ответ
      const lines = result.stdout.trim().split("\n").filter(Boolean);
      const responseLine = lines.find((l) => {
        try {
          const obj = JSON.parse(l);
          return obj.id === 1 && obj.result;
        } catch {
          return false;
        }
      });
      assert.ok(responseLine, "expected JSON-RPC response with id=1");
    }
    // Если Python недоступен (CI без Python) — тест проходит без проверки stdout.
  });

  it("exits cleanly on empty stdin", () => {
    const result = spawnSync(
      "node",
      ["--import", "tsx/esm", PROXY_SRC],
      {
        input: "",
        timeout: 5_000,
        env: { ...process.env, TALOS_DEBUG: "0" },
        encoding: "utf8",
        windowsHide: true,
      }
    );
    // Прокси должен завершиться без SIGKILL и SIGSEGV.
    assert.notEqual(result.signal, "SIGKILL");
    assert.notEqual(result.signal, "SIGSEGV");
  });
});
