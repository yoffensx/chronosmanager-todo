import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  adrCreateToolDefinition,
  generateAdrDocument,
  executeAdrCreate,
  VALID_ADR_STATUSES,
} from "../src/domain/tools/builtin/adr-generator.js";

describe("ADR Generator Tool", () => {
  const tmpDir = path.join(os.tmpdir(), `test-adr-${Date.now()}`);
  // Инструмент пишет только в каталог …/adr (guard targetDir).
  const adrDir = path.join(tmpDir, "docs", "adr");

  it("should have valid tool definition", () => {
    assert.equal(adrCreateToolDefinition.name, "gateway__adr_create");
    assert.equal(adrCreateToolDefinition.originalName, "adr_create");
    assert.equal(adrCreateToolDefinition.category, "development");
  });

  it("should declare tradeOffs and adrNumber in inputSchema", () => {
    const props = adrCreateToolDefinition.inputSchema.properties as Record<string, unknown>;
    assert.ok(props.tradeOffs, "tradeOffs must be declared in inputSchema");
    assert.ok(props.adrNumber, "adrNumber must be declared in inputSchema");
  });

  it("should generate standardized ADR markdown", () => {
    const res = generateAdrDocument(
      {
        title: "Использование mcp-gateway для AI-агентов",
        status: "Accepted",
        context: "Необходимо централизовать вызовы 26 upstream-серверов без перегрузки контекста",
        decision: "Внедрить единый шлюз mcp-gateway на порту 8790",
        tradeOffs: {
          pros: ["Чистый контекст модели", "Единый аудит"],
          cons: ["Дополнительный hop по сети"],
        },
        consequences: ["Все агенты подключаются к SSE-эндпоинту"],
        targetDir: adrDir,
      }
    );

    assert.equal(res.adrNumber, 1);
    assert.ok(fs.existsSync(res.filePath));
    assert.ok(res.content.includes("# ADR-0001: Использование mcp-gateway"));
    assert.ok(res.content.includes("* **Статус:** Accepted"));
    assert.ok(res.content.includes("➕ Чистый контекст модели"));
    assert.ok(res.content.includes("➖ Дополнительный hop по сети"));
    assert.ok(res.content.includes("$AEGIS_DATA"));
    assert.ok(res.content.includes("Заморозка GUI"));
  });

  it("should increment next ADR number automatically", () => {
    const res2 = generateAdrDocument(
      {
        title: "Второй архитектурный шаг",
        context: "Контекст второго решения",
        decision: "Решение второго шага",
        targetDir: adrDir,
      }
    );

    assert.equal(res2.adrNumber, 2);
    assert.ok(res2.fileName.startsWith("ADR-0002"));
  });

  it("should execute via executeAdrCreate", () => {
    const res = executeAdrCreate({
      title: "Третий шаг через execution",
      context: "Контекст",
      decision: "Решение",
      targetDir: adrDir,
    });

    assert.ok(Array.isArray(res.content));
    const parsed = JSON.parse(res.content[0].text || "{}");
    assert.equal(parsed.adrNumber, 3);
  });

  it("should accept tradeOffs and explicit adrNumber via executeAdrCreate", () => {
    const explicitDir = path.join(tmpDir, "other", "adr");
    const res = executeAdrCreate({
      title: "Явный номер и trade-offs",
      context: "Контекст",
      decision: "Решение",
      tradeOffs: { pros: ["Явная нумерация"], cons: [] },
      adrNumber: 10,
      targetDir: explicitDir,
    });

    const parsed = JSON.parse(res.content[0].text || "{}");
    assert.equal(parsed.adrNumber, 10);
    assert.ok(parsed.fileName.startsWith("ADR-0010"));
    assert.ok(parsed.content.includes("➕ Явная нумерация"));
  });

  it("should reject invalid status", () => {
    assert.throws(
      () =>
        executeAdrCreate({
          title: "Плохой статус",
          context: "Контекст",
          decision: "Решение",
          status: "Draft",
          targetDir: adrDir,
        }),
      /Invalid status/
    );
  });

  it("should reject empty tradeOffs object", () => {
    assert.throws(
      () =>
        executeAdrCreate({
          title: "Пустые trade-offs",
          context: "Контекст",
          decision: "Решение",
          tradeOffs: {},
          targetDir: adrDir,
        }),
      /tradeOffs/
    );
  });

  it("should reject non-adr targetDir", () => {
    assert.throws(
      () =>
        executeAdrCreate({
          title: "Чужой каталог",
          context: "Контекст",
          decision: "Решение",
          targetDir: path.join(tmpDir, "not-adr"),
        }),
      /targetDir/
    );
  });

  it("should export allowed statuses used by schema enum", () => {
    const props = adrCreateToolDefinition.inputSchema.properties as {
      status?: { enum?: string[] };
    };
    assert.deepEqual(props.status?.enum, [...VALID_ADR_STATUSES]);
  });
});
