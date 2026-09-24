/**
 * index.ts
 *
 * MCP-инструмент `gateway__project_init` — генератор проектов зонтика Aegis.
 *
 * Назначение: по нормализованной спецификации (ответы интервью агента с
 * пользователем) детерминированно создаёт скелет нового репозитория:
 * AGENTS.md, README, docs/ (architecture, adr, engineering rules), гейты
 * формы и контрактов, скелет кода по стеку, Containerfile/migrations/manifest.
 *
 * Разделение ответственности (гексагональность): интервью ведёт LLM-агент,
 * нормализация и генерация — чистое ядро (spec.ts, generator.ts, templates.ts),
 * запись на диск — единственный адаптер (writer.ts). Инструмент не переписывает
 * существующие проекты и не принимает произвольных путей файлов.
 */

import path from "node:path";
import { ToolDefinition, ToolExecutionResult } from "../../types.js";
import { GeneratedProject, generateProjectFiles } from "./generator.js";
import { normalizeProjectSpec } from "./spec.js";
import { writeProjectFiles } from "./writer.js";

export const projectInitToolDefinition: ToolDefinition = {
  name: "gateway__project_init",
  originalName: "project_init",
  serverName: "mcp-gateway-internal",
  category: "development",
  description:
    "Генератор проектов зонтика Aegis: по спецификации (имя, форма service/package/tool/bot, стек, порт, БД, границы контрактов) детерминированно создаёт скелет нового репозитория — AGENTS.md, README, docs/architecture, docs/adr (TEMPLATE + ADR-0001), docs/engineering.md, гейты формы (tools/arch/component-layout.py) и контрактов (tests/test_architecture_contracts.py), скелет кода по стеку, Containerfile/migrations/manifest.yaml. Проводить интервью (вопросы пользователю) — задача агента; инструмент лишь записывает согласованный результат. Перезапись существующих каталогов запрещена.",
  inputSchema: {
    type: "object",
    properties: {
      name: {
        type: "string",
        description:
          "Имя проекта: kebab-case, начинается с буквы; запрещены слова common/shared/core/kit/utils/helpers/misc/base",
      },
      kind: {
        type: "string",
        enum: ["service", "package", "tool", "bot"],
        description: "Форма компонента по матрице платформы",
      },
      stack: {
        type: "string",
        enum: ["typescript", "python", "go"],
        description: "Основной стек реализации",
      },
      description: {
        type: "string",
        description: "Назначение компонента одним-двумя предложениями (попадает в README/AGENTS.md/ADR)",
      },
      port: {
        type: "integer",
        minimum: 1,
        maximum: 65535,
        description: "Сетевой порт (для kind=service; опционально — сервис может быть фоновым)",
      },
      hasDatabase: {
        type: "boolean",
        description: "Владеет ли компонент собственной БД (порождает migrations/ и правила владельца данных)",
      },
      dependenciesOut: {
        type: "array",
        items: { type: "string" },
        description: "Имена сервисов/контрактов, которые компонент потребляет по сети",
      },
      exposes: {
        type: "array",
        items: { type: "string" },
        description: "Контракты, которые компонент экспортирует наружу (read-only)",
      },
      needsBrowserAutomation: {
        type: "boolean",
        description: "true — включить полную секцию mirage + patched-chromium-154 + netfp в AGENTS.md",
      },
      botCategory: {
        type: "string",
        enum: ["autoreger", "autoauth", "parser", "monitor", "notifier"],
        description: "Категория бота — обязательна для kind=bot",
      },
      owner: {
        type: "string",
        description: "Ответственный за компонент (опционально)",
      },
      decisions: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: { type: "string", description: "Название решения" },
            context: { type: "string", description: "Контекст: проблема и предпосылки" },
            decision: { type: "string", description: "Суть принятого решения" },
          },
          required: ["title", "context", "decision"],
        },
        description: "Ключевые архитектурные решения для ADR-0001 (опционально)",
      },
      targetDir: {
        type: "string",
        description:
          "Путь к корню нового проекта (каталог должен не существовать или быть пустым; перезапись запрещена)",
      },
    },
    required: ["name", "kind", "stack", "description", "targetDir"],
  },
};

/**
 * Выполняет генерацию проекта: нормализация входа → чистая генерация → запись.
 *
 * @param args сырые аргументы MCP-вызова (см. inputSchema).
 * @returns JSON-отчёт: корень проекта, список записанных файлов (путь + размер),
 *          следующие шаги для агента.
 * @throws Error при невалидной спеке или занятом целевом каталоге.
 */
export function executeProjectInit(args: Record<string, unknown>): ToolExecutionResult {
  const targetDirRaw = String(args.targetDir ?? "").trim();
  if (!targetDirRaw) {
    throw new Error("Parameter 'targetDir' is required: путь к корню нового проекта.");
  }

  const spec = normalizeProjectSpec(args);
  const project: GeneratedProject = generateProjectFiles(spec);
  const projectRoot = path.resolve(targetDirRaw);
  const written = writeProjectFiles(targetDirRaw, project.files);

  const report = {
    projectRoot,
    name: project.name,
    kind: spec.kind,
    stack: spec.stack,
    fileCount: project.files.length,
    files: project.files.map((file, index) => ({
      path: file.path,
      bytes: Buffer.byteLength(file.content, "utf-8"),
      absolute: written[index],
    })),
    nextSteps: project.nextSteps,
  };

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(report, null, 2),
      },
    ],
  };
}
