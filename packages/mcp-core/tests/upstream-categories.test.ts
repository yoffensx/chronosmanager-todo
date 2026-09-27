/**
 * upstream-categories.test.ts
 *
 * Юнит-тесты справочника категорий upstream-серверов (categories.ts).
 *
 * Фиксируемые контракты:
 *  - CATEGORY_INFO — исчерпывающий справочник всех допустимых категорий
 *    (general / development / process) с человекочитаемыми title/description;
 *  - summarizeCategories строит сводку строго по справочнику: ровно три
 *    записи в порядке объявления категорий;
 *  - серверы и инструменты распределяются по своим категориям; считаются
 *    общее число серверов и число подключённых (connected) отдельно;
 *  - сущности с категорией вне справочника не попадают ни в одну сводку —
 *    категоризация deny-by-default относительно известного справочника;
 *  - пустые входы дают корректную нулевую сводку по всем трём категориям.
 *
 * Модуль чистый (без I/O) — тестируется на литералах.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CATEGORY_INFO, summarizeCategories } from "../src/infrastructure/upstream/categories.js";
import type { UpstreamServerStatus, ServerCategory } from "../src/infrastructure/upstream/types.js";
import type { ToolDefinition } from "../src/domain/tools/types.js";

/** Фабрика статуса upstream-сервера с явными значениями по умолчанию. */
function serverStatus(overrides: Partial<UpstreamServerStatus> & { name: string }): UpstreamServerStatus {
  return {
    category: "general",
    transport: "stdio",
    connected: false,
    toolCount: 0,
    ...overrides,
  };
}

/** Фабрика определения инструмента (namespaced-имя обязано содержать "__"). */
function toolDef(overrides: Partial<ToolDefinition> & { name: string }): ToolDefinition {
  return {
    originalName: overrides.name.split("__").pop() || overrides.name,
    serverName: "srv",
    category: "general",
    inputSchema: { type: "object" },
    ...overrides,
  };
}

describe("CATEGORY_INFO", () => {
  it("содержит ровно три канонические категории платформы", () => {
    assert.deepEqual(Object.keys(CATEGORY_INFO), ["general", "development", "process"]);
  });

  it("каждая категория имеет непустые title и description", () => {
    for (const cat of Object.keys(CATEGORY_INFO) as ServerCategory[]) {
      assert.ok(CATEGORY_INFO[cat].title.length > 0, `title задан у ${cat}`);
      assert.ok(CATEGORY_INFO[cat].description.length > 0, `description задан у ${cat}`);
    }
  });
});

describe("summarizeCategories", () => {
  it("пустые входы — нулевая сводка по всем категориям", () => {
    const summary = summarizeCategories([], []);
    assert.equal(summary.length, 3);
    for (const entry of summary) {
      assert.deepEqual(
        { category: entry.category, serverCount: entry.serverCount, connectedServers: entry.connectedServers, toolCount: entry.toolCount },
        { category: entry.category, serverCount: 0, connectedServers: 0, toolCount: 0 }
      );
      assert.equal(entry.title, CATEGORY_INFO[entry.category].title);
      assert.equal(entry.description, CATEGORY_INFO[entry.category].description);
    }
  });

  it("серверы и инструменты распределяются по категориям; connected считается отдельно", () => {
    const servers: UpstreamServerStatus[] = [
      serverStatus({ name: "chronos", category: "general", connected: true }),
      serverStatus({ name: "offline-srv", category: "general", connected: false }),
      serverStatus({ name: "git", category: "development", connected: true }),
      serverStatus({ name: "recon", category: "process", connected: true }),
    ];
    const tools: ToolDefinition[] = [
      toolDef({ name: "chronos__list", category: "general" }),
      toolDef({ name: "chronos__call", category: "general" }),
      toolDef({ name: "git__status", category: "development" }),
    ];

    const summary = summarizeCategories(servers, tools);
    const byCat = Object.fromEntries(summary.map((s) => [s.category, s]));

    assert.deepEqual(
      { sc: byCat.general.serverCount, cc: byCat.general.connectedServers, tc: byCat.general.toolCount },
      { sc: 2, cc: 1, tc: 2 }
    );
    assert.deepEqual(
      { sc: byCat.development.serverCount, cc: byCat.development.connectedServers, tc: byCat.development.toolCount },
      { sc: 1, cc: 1, tc: 1 }
    );
    assert.deepEqual(
      { sc: byCat.process.serverCount, cc: byCat.process.connectedServers, tc: byCat.process.toolCount },
      { sc: 1, cc: 1, tc: 0 }
    );
  });

  it("сущности с категорией вне справочника не попадают ни в одну сводку", () => {
    const servers: UpstreamServerStatus[] = [
      serverStatus({ name: "ghost", category: "mystery" as ServerCategory, connected: true }),
    ];
    const tools: ToolDefinition[] = [
      toolDef({ name: "ghost__tool", category: "mystery" as ServerCategory }),
    ];

    const summary = summarizeCategories(servers, tools);
    assert.equal(summary.length, 3);
    for (const entry of summary) {
      assert.equal(entry.serverCount + entry.connectedServers + entry.toolCount, 0);
    }
  });
});
