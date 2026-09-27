/**
 * index.ts
 *
 * MCP-инструмент `gateway__changelog` (`changelog`): дайджест чейнджлога
 * репозитория — последние записи без чтения всего файла агентом. Адаптер
 * I/O: поиск файла-чейнджлога по кандидатурам и чтение; парсер и рендер —
 * в чистом модуле `core.ts`.
 *
 * Кандидаты (первый найденный): `filePath` из аргументов, затем
 * `docs/CHANGELOG.md`, `CHANGELOG.md`, `docs/changelog.md`, `changelog.md`
 * относительно `repoPath` (по умолчанию — корень aegis-workspace).
 */

import fs from "node:fs";
import path from "node:path";
import { resolveWorkspaceRoot } from "../../../../config/workspace-root.js";
import { ToolDefinition, ToolExecutionResult } from "../../types.js";
import { buildChangelogDigest } from "./core.js";

/** Порядок поиска чейнджлога относительно корня репозитория. */
export const CHANGELOG_CANDIDATES: readonly string[] = [
  "docs/CHANGELOG.md",
  "CHANGELOG.md",
  "docs/changelog.md",
  "changelog.md",
];

/** Находит существующий файл чейнджлога; explicit путь имеет приоритет. */
export function locateChangelog(repoPath: string, explicit?: string): string | null {
  if (explicit) {
    const abs = path.resolve(repoPath, explicit);
    return fs.existsSync(abs) ? abs : null;
  }
  for (const candidate of CHANGELOG_CANDIDATES) {
    const abs = path.join(repoPath, candidate);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return abs;
  }
  return null;
}

export const changelogToolDefinition: ToolDefinition = {
  name: "gateway__changelog",
  originalName: "changelog",
  serverName: "mcp-gateway-internal",
  category: "development",
  description:
    "Дайджест чейнджлога репозитория: последние записи из docs/CHANGELOG.md (или CHANGELOG.md) с датами и пунктами. Позволяет агенту сориентироваться в недавних изменениях без чтения всего файла.",
  inputSchema: {
    type: "object",
    properties: {
      repoPath: {
        type: "string",
        description:
          "Корень репозитория (абсолютный или относительный). По умолчанию — корень aegis-workspace.",
      },
      filePath: {
        type: "string",
        description: "Явный путь к файлу чейнджлога (относительно repoPath или абсолютный).",
      },
      limit: {
        type: "number",
        description: "Сколько последних записей показать (по умолчанию 5, максимум 50).",
        default: 5,
      },
    },
    required: [],
  },
};

export function executeChangelog(args: Record<string, unknown>): ToolExecutionResult {
  const rawRepo = typeof args.repoPath === "string" ? args.repoPath.trim() : "";
  const repoPath = path.resolve(rawRepo || resolveWorkspaceRoot(process.cwd()));
  if (!fs.existsSync(repoPath) || !fs.statSync(repoPath).isDirectory()) {
    throw new Error(`repoPath does not exist or is not a directory: ${repoPath}`);
  }

  const explicit = typeof args.filePath === "string" && args.filePath.trim() ? args.filePath.trim() : undefined;
  const located = locateChangelog(repoPath, explicit);
  if (!located) {
    throw new Error(
      `Changelog not found under ${repoPath} (candidates: ${CHANGELOG_CANDIDATES.join(", ")}). ` +
        `Pass 'filePath' explicitly.`,
    );
  }

  const rawLimit = Number(args.limit ?? 5);
  const limit = Math.min(50, Math.max(1, Math.floor(Number.isFinite(rawLimit) ? rawLimit : 5)));

  const raw = fs.readFileSync(located, "utf-8");
  const digest = buildChangelogDigest(raw, limit);

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({ source: located.replace(/\\/g, "/"), ...digest }, null, 2),
      },
    ],
  };
}
