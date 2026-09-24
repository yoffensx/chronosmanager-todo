/**
 * upstream-internal-tools.test.ts
 *
 * Юнит-тесты InternalToolRegistry — реестра встроенных инструментов гейтвея
 * (serverName `mcp-gateway-internal`) и диспетчеризации их выполнения.
 *
 * Фиксируемые контракты:
 *  - реестр содержит полный набор встроенных инструментов; registerInto
 *    кладёт каждое определение под двумя ключами (name `gateway__<tool>` и
 *    originalName `<tool>`) — инструменты доступны и по каноническому, и по
 *    короткому имени;
 *  - все определения помечены serverName "mcp-gateway-internal" и валидной
 *    категорией из справочника upstream-категорий;
 *  - execute диспетчеризует по originalName на соответствующую execute-функцию
 *    (prompt_enhance, get_context, search_tools, call_tool, code_skeleton,
 *    adr_create) и пишет событие аудита tool_call со статусом success и
 *    details.server = "mcp-gateway-internal";
 *  - неизвестный инструмент и ошибка внутри инструмента дают throw и событие
 *    аудита со статусом error (аудит пишется и на успех, и на провал);
 *  - search_tools/call_tool работают через GatewayFacade (ленивый поиск по
 *    списку инструментов гейтвея и проксирование вызова), а не замыкаются на
 *    конкретные инструменты.
 *
 * Побочные эффекты изолированы: code_skeleton читает tmp-файл, adr_create
 * пишет ADR только в tmp-каталог …/adr (защита «basename === adr»); sync_rules
 * в execute() не вызывается — он синхронизирует реальные конфиги IDE на
 * домашнем каталоге и тестируется на уровне контракта определения.
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { InternalToolRegistry } from "../src/infrastructure/upstream/internal-tools.js";
import type { GatewayFacade } from "../src/infrastructure/upstream/internal-tools.js";
import { VALID_CATEGORIES } from "../src/infrastructure/upstream/types.js";
import type { ToolDefinition, ToolExecutionResult } from "../src/domain/tools/types.js";
import type { AuditLogEntry } from "../src/domain/audit/logger.js";

/** Логгер-двойник: собирает события аудита вместо записи JSONL. */
interface AuditSpy {
  entries: AuditLogEntry[];
  logger: { log(entry: Omit<AuditLogEntry, "timestamp">): void };
}

function spyAudit(): AuditSpy {
  const entries: AuditLogEntry[] = [];
  return {
    entries,
    logger: {
      log(entry: Omit<AuditLogEntry, "timestamp">) {
        entries.push({ timestamp: "test", ...entry });
      },
    },
  };
}

/** Требование первого аудит-события (падение теста, если аудит не записан). */
function firstEntry(entries: AuditLogEntry[]): AuditLogEntry {
  assert.ok(entries.length > 0, "аудит-событие записано");
  return entries[0];
}

/** Фасад-двойник менеджера для прокси-инструментов (search_tools/call_tool). */
function fakeFacade(
  tools: ToolDefinition[] = [],
  onExecute?: (name: string, args: Record<string, unknown>) => ToolExecutionResult
): GatewayFacade {
  return {
    listTools: (categories?: string[]) =>
      categories && categories.length > 0
        ? tools.filter((t) => categories.includes(t.category))
        : tools,
    executeTool: async (toolName, args) => {
      if (onExecute) return onExecute(toolName, args);
      return { content: [{ type: "text", text: `executed:${toolName}` }] };
    },
  };
}

/** Собирает внутренние инструменты в карту, как это делает менеджер. */
function buildCache(): Map<string, ToolDefinition> {
  const cache = new Map<string, ToolDefinition>();
  new InternalToolRegistry().registerInto(cache);
  return cache;
}

describe("InternalToolRegistry — реестр", () => {
  it("registerInto кладёт каждый инструмент под именем и оригинальным именем", () => {
    const cache = buildCache();
    // Карта хранит каждое определение под двумя ключами — уникализируем по ссылке.
    const definitions = [...new Set(cache.values())];

    for (const tool of definitions) {
      assert.ok(cache.has(tool.name), `${tool.name} зарегистрирован`);
      assert.ok(cache.has(tool.originalName), `${tool.originalName} зарегистрирован`);
      assert.equal(cache.get(tool.originalName), cache.get(tool.name), "оба ключа указывают на одно определение");
    }

    assert.equal(cache.size, 16, "8 инструментов × 2 ключа (name + originalName)");
    assert.equal(definitions.length, 8, "определений — 8 (по одному на инструмент)");
    assert.deepEqual(
      definitions
        .filter((t) => t.name.startsWith("gateway__"))
        .map((t) => t.originalName)
        .sort(),
      ["adr_create", "call_tool", "code_skeleton", "get_context", "project_init", "prompt_enhance", "search_tools", "sync_rules"]
    );
  });

  it("все встроенные инструменты принадлежат серверу mcp-gateway-internal и валидным категориям", () => {
    for (const tool of buildCache().values()) {
      assert.equal(tool.serverName, "mcp-gateway-internal");
      assert.ok(
        (VALID_CATEGORIES as readonly string[]).includes(tool.category),
        `категория ${tool.category} входит в справочник upstream-категорий`
      );
      assert.equal(tool.inputSchema.type, "object", "схема входа — JSON-объект");
      assert.ok(tool.description && tool.description.length > 0, "описание инструмента заполнено");
    }
  });
});

describe("InternalToolRegistry — диспетчеризация execute", () => {
  let tmpDir: string;
  let cache: Map<string, ToolDefinition>;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "upstream-internal-tools-"));
    cache = buildCache();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("prompt_enhance: возвращает структурированный промпт и пишет аудит успеха", async () => {
    const { entries, logger } = spyAudit();
    const registry = new InternalToolRegistry();
    const tool = cache.get("gateway__prompt_enhance")!;

    const result = await registry.execute(
      tool,
      { prompt: "настрой резервное копирование" },
      fakeFacade(),
      logger
    );

    assert.equal(result.isError, undefined);
    const payload = JSON.parse(result.content[0].text as string) as { enhancedPrompt: string };
    assert.ok(payload.enhancedPrompt.includes("<role>"), "улучшенный промпт содержит ролевую модель");
    assert.ok(payload.enhancedPrompt.includes("настрой резервное копирование"));

    assert.equal(entries.length, 1);
    const entry = firstEntry(entries);
    assert.equal(entry.action, "tool_call");
    assert.equal(entry.status, "success");
    assert.equal(entry.target, "gateway__prompt_enhance");
    assert.equal((entry.details as { server?: string }).server, "mcp-gateway-internal");
  });

  it("get_context: возвращает JSON-контекст окружения без исключений", async () => {
    const { logger } = spyAudit();
    const tool = cache.get("get_context")!; // диспетчеризация по originalName
    const result = await new InternalToolRegistry().execute(tool, { cwd: process.cwd() }, fakeFacade(), logger);
    const parsed = JSON.parse(result.content[0].text as string) as object;
    assert.ok(typeof parsed === "object" && parsed !== null);
  });

  it("search_tools: работает через GatewayFacade и находит инструменты по подстроке", async () => {
    const { logger } = spyAudit();
    const facade = fakeFacade([cache.get("gateway__search_tools")!, cache.get("gateway__prompt_enhance")!]);
    const tool = cache.get("gateway__search_tools")!;

    const result = await new InternalToolRegistry().execute(tool, { query: "prompt" }, facade, logger);
    const payload = JSON.parse(result.content[0].text as string) as {
      found: number;
      tools: Array<{ canonicalName: string }>;
    };
    assert.equal(payload.found, 1);
    assert.equal(payload.tools[0].canonicalName, "gateway__prompt_enhance");
  });

  it("search_tools: пустой запрос — ошибка + аудит со статусом error", async () => {
    const { entries, logger } = spyAudit();
    const tool = cache.get("gateway__search_tools")!;

    await assert.rejects(
      new InternalToolRegistry().execute(tool, { query: "" }, fakeFacade(), logger),
      /query/
    );
    const entry = firstEntry(entries);
    assert.equal(entry.status, "error");
    assert.ok(entry.error, "текст ошибки попал в аудит");
  });

  it("call_tool: проксирует вызов в фасад с переданными аргументами", async () => {
    const { entries, logger } = spyAudit();
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const facade = fakeFacade([], (name, args) => {
      calls.push({ name, args });
      return { content: [{ type: "text", text: `proxy:${name}` }] };
    });
    const tool = cache.get("gateway__call_tool")!;

    const result = await new InternalToolRegistry().execute(
      tool,
      { tool: "chronos__list", arguments: { boardId: "b1" } },
      facade,
      logger
    );
    assert.equal(result.content[0].text, "proxy:chronos__list");
    assert.deepEqual(calls, [{ name: "chronos__list", args: { boardId: "b1" } }]);
    assert.equal(firstEntry(entries).status, "success");
  });

  it("code_skeleton: извлекает скелет TypeScript-файла", async () => {
    const { logger } = spyAudit();
    const filePath = path.join(tmpDir, "sample.ts");
    fs.writeFileSync(filePath, "export function alpha(): number {\n  return 1;\n}\n", "utf-8");
    const tool = cache.get("gateway__code_skeleton")!;

    const result = await new InternalToolRegistry().execute(tool, { filePath }, fakeFacade(), logger);
    const payload = JSON.parse(result.content[0].text as string) as {
      filePath: string;
      language: string;
      skeleton: string;
    };
    assert.equal(payload.language, "TypeScript/JavaScript");
    assert.ok(payload.skeleton.includes("export function alpha"));
  });

  it("code_skeleton: отсутствующий файл — ошибка + аудит error", async () => {
    const { entries, logger } = spyAudit();
    const tool = cache.get("gateway__code_skeleton")!;
    await assert.rejects(
      new InternalToolRegistry().execute(
        tool,
        { filePath: path.join(tmpDir, "missing.ts") },
        fakeFacade(),
        logger
      )
    );
    assert.equal(firstEntry(entries).status, "error");
  });

  it("adr_create: успешная генерация только в каталог …/adr (защита пути)", async () => {
    const { logger } = spyAudit();
    const adrDir = path.join(tmpDir, "docs", "adr");
    const tool = cache.get("gateway__adr_create")!;

    const result = await new InternalToolRegistry().execute(
      tool,
      { title: "Тестовое решение", context: "Контекст", decision: "Решение", targetDir: adrDir },
      fakeFacade(),
      logger
    );
    const payload = JSON.parse(result.content[0].text as string) as { fileName: string; adrNumber: number };
    assert.equal(payload.adrNumber, 1);
    assert.match(payload.fileName, /^ADR-0001-/);
    assert.equal(fs.readdirSync(adrDir).length, 1, "ADR-файл создан в tmp-каталоге");

    await assert.rejects(
      new InternalToolRegistry().execute(
        tool,
        { title: "Т", context: "К", decision: "Р", targetDir: path.join(tmpDir, "not-adr") },
        fakeFacade(),
        logger
      ),
      /targetDir must point to an ADR directory/
    );
  });

  it("adr_create: отсутствующие обязательные поля — ошибка + аудит error", async () => {
    const { entries, logger } = spyAudit();
    const tool = cache.get("gateway__adr_create")!;
    await assert.rejects(
      new InternalToolRegistry().execute(tool, {}, fakeFacade(), logger),
      /Parameter 'title' is required/
    );
    assert.equal(firstEntry(entries).status, "error");
  });

  it("неизвестный инструмент — throw с внятным сообщением и аудит error", async () => {
    const { entries, logger } = spyAudit();
    const unknownTool: ToolDefinition = {
      name: "gateway__bogus",
      originalName: "bogus",
      serverName: "mcp-gateway-internal",
      category: "general",
      inputSchema: { type: "object" },
    };
    await assert.rejects(
      new InternalToolRegistry().execute(unknownTool, {}, fakeFacade(), logger),
      /Unknown internal tool: bogus/
    );
    assert.equal(firstEntry(entries).status, "error");
  });
});
