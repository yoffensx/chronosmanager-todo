/**
 * index.ts
 *
 * MCP-инструмент `gateway__migration_audit` (`migration_audit`): статический
 * аудит SQL-миграций репозитория на аддитивность и идемпотентность
 * (инвариант №8 зонтика Aegis). Адаптер I/O — сбор каталогов `migrations/`
 * и чтение *.sql; правила — в чистом модуле `core.ts`.
 */

import fs from "node:fs";
import path from "node:path";
import { resolveWorkspaceRoot } from "../../../../config/workspace-root.js";
import { ToolDefinition, ToolExecutionResult } from "../../types.js";
import { auditMigrationSet } from "./core.js";

/** Каталоги, никогда не сканируемые при поиске migrations/. */
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "target",
  ".venv",
  "__pycache__",
  ".DATA-AEGIS",
]);

/** Максимальное число SQL-файлов в аудите — защита от гигантских деревьев. */
const MAX_FILES = 500;

/**
 * Рекурсивно собирает все *.sql из каталогов `migrations/`.
 *
 * @returns Пары {file, content} с путями относительно корня скана.
 */
export function collectMigrations(root: string): Array<{ file: string; content: string }> {
  const out: Array<{ file: string; content: string }> = [];

  const walk = (dir: string, rel: string): void => {
    if (out.length >= MAX_FILES) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const isMigrationDir = path.basename(dir) === "migrations";

    for (const entry of entries) {
      if (out.length >= MAX_FILES) return;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        if (isMigrationDir && entry.name === "migrations") continue;
        walk(path.join(dir, entry.name), childRel);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".sql") && isMigrationDir) {
        try {
          out.push({ file: childRel, content: fs.readFileSync(path.join(dir, entry.name), "utf-8") });
        } catch {
          // Читаем что читается: недоступный файл не должен валить аудит.
        }
      }
    }
  };

  walk(root, "");
  return out;
}

export const migrationAuditToolDefinition: ToolDefinition = {
  name: "gateway__migration_audit",
  originalName: "migration_audit",
  serverName: "mcp-gateway-internal",
  category: "development",
  description:
    "Аудит SQL-миграций репозитория: именование NNN_name_(up|down).sql, парность up/down, идемпотентность (CREATE/ALTER ... IF NOT EXISTS), аддитивность (DROP только с IF EXISTS), опасные операции (TRUNCATE, DROP DATABASE, DELETE без WHERE).",
  inputSchema: {
    type: "object",
    properties: {
      rootPath: {
        type: "string",
        description:
          "Корень скана (репозиторий или каталог). По умолчанию — корень aegis-workspace; рекурсивно ищутся каталоги migrations/.",
      },
    },
    required: [],
  },
};

export function executeMigrationAudit(args: Record<string, unknown>): ToolExecutionResult {
  const rawRoot = typeof args.rootPath === "string" && args.rootPath.trim() ? args.rootPath.trim() : resolveWorkspaceRoot(process.cwd());
  const absRoot = path.resolve(rawRoot);

  if (!fs.existsSync(absRoot) || !fs.statSync(absRoot).isDirectory()) {
    throw new Error(`rootPath does not exist or is not a directory: ${absRoot}`);
  }

  const files = collectMigrations(absRoot);
  if (files.length === 0) {
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            { rootPath: absRoot.replace(/\\/g, "/"), summary: { filesAudited: 0, errors: 0, warnings: 0, verdict: "pass" }, findings: [], note: "SQL-миграции (каталоги migrations/) не найдены." },
            null,
            2,
          ),
        },
      ],
    };
  }

  const result = auditMigrationSet(files);
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({ rootPath: absRoot.replace(/\\/g, "/"), ...result }, null, 2),
      },
    ],
  };
}
