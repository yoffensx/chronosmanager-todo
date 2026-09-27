/**
 * index.ts
 *
 * MCP-инструмент `gateway__repo_map` (`repo_map`): текстовая структурная
 * карта каталога/репозитория для быстрой ориентации агента без чтения
 * десятков файлов. Единственный адаптер I/O здесь — скан файловой системы;
 * классификация и рендер живут в чистом модуле `spec.ts`.
 *
 * Скан ограничен глубиной `maxDepth` и лимитом узлов `maxEntries`; служебные
 * каталоги (node_modules, .git, dist, build, ...) пропускаются политикой
 * `isIgnoredName`.
 */

import fs from "node:fs";
import path from "node:path";
import { resolveWorkspaceRoot } from "../../../../config/workspace-root.js";
import { ToolDefinition, ToolExecutionResult } from "../../types.js";
import {
  type DirectoryMarkers,
  type RepoMapNode,
  isIgnoredName,
  normalizeRepoMapArgs,
  renderRepoMap,
} from "./spec.js";

/** Собирает маркеры каталога одним readdirSync — без лишних existsSync. */
function readMarkers(dir: string, name: string): DirectoryMarkers | undefined {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const fileNames = entries.filter((e) => e.isFile()).map((e) => e.name);
  const dirNames = entries.filter((e) => e.isDirectory()).map((e) => e.name);
  return {
    name,
    hasContainerfile: fileNames.some((f) => /^containerfile$/i.test(f) || /^dockerfile$/i.test(f)),
    hasPackageJson: fileNames.includes("package.json"),
    hasPyproject: fileNames.includes("pyproject.toml"),
    hasGoMod: fileNames.includes("go.mod"),
    hasMigrations: dirNames.includes("migrations"),
    hasSrc: dirNames.includes("src"),
  };
}

/** Рекурсивный обход каталога с политикой игнорирования и лимитами. */
function scanTree(
  absRoot: string,
  spec: ReturnType<typeof normalizeRepoMapArgs>,
): { nodes: RepoMapNode[]; ignored: string[] } {
  const nodes: RepoMapNode[] = [];
  const ignored: string[] = [];

  const walk = (dir: string, relPath: string, depth: number): void => {
    if (nodes.length >= spec.maxEntries) return;

    const entries = fs.readdirSync(dir, { withFileTypes: true });
    let fileCount = 0;
    let dirCount = 0;
    const subdirs: fs.Dirent[] = [];

    for (const entry of entries) {
      if (entry.isFile()) {
        fileCount += 1;
      } else if (entry.isDirectory()) {
        if (isIgnoredName(entry.name)) {
          ignored.push(relPath ? `${relPath}/${entry.name}` : entry.name);
          continue;
        }
        dirCount += 1;
        subdirs.push(entry);
      }
    }

    const markers = relPath === "" ? readMarkers(dir, ".") : readMarkers(dir, relPath.split("/").pop() || ".");
    nodes.push({ relPath, depth, fileCount, dirCount, markers });

    if (depth >= spec.maxDepth) return;
    for (const sub of subdirs) {
      if (nodes.length >= spec.maxEntries) return;
      const childRel = relPath ? `${relPath}/${sub.name}` : sub.name;
      walk(path.join(dir, sub.name), childRel, depth + 1);
    }
  };

  walk(absRoot, "", 0);
  return { nodes, ignored };
}

export const repoMapToolDefinition: ToolDefinition = {
  name: "gateway__repo_map",
  originalName: "repo_map",
  serverName: "mcp-gateway-internal",
  category: "development",
  description:
    "Структурная карта репозитория/каталога: дерево каталогов с классификацией по форме компонента Aegis (service/package/tool/bot), счётчиками файлов и маркерами (Containerfile, migrations/, go.mod). Экономит токены при первичной ориентации в незнакомом коде.",
  inputSchema: {
    type: "object",
    properties: {
      rootPath: {
        type: "string",
        description:
          "Корень обхода (абсолютный или относительный путь). По умолчанию — корень aegis-workspace.",
      },
      maxDepth: {
        type: "number",
        description: "Глубина рекурсии 1..6 (по умолчанию 3).",
        default: 3,
      },
      maxEntries: {
        type: "number",
        description: "Максимальное число каталогов в карте (по умолчанию 400).",
        default: 400,
      },
    },
    required: [],
  },
};

export function executeRepoMap(args: Record<string, unknown>): ToolExecutionResult {
  const fallbackRoot = resolveWorkspaceRoot(process.cwd());
  const spec = normalizeRepoMapArgs(args, fallbackRoot);
  const absRoot = path.resolve(spec.rootPath);

  if (!fs.existsSync(absRoot)) {
    throw new Error(`rootPath does not exist: ${absRoot}`);
  }
  if (!fs.statSync(absRoot).isDirectory()) {
    throw new Error(`rootPath is not a directory: ${absRoot}`);
  }

  const { nodes, ignored } = scanTree(absRoot, spec);
  const { map, renderedNodes } = renderRepoMap(absRoot, nodes, spec.maxEntries);

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({ ...spec, rootPath: absRoot, ignored, renderedNodes, map }, null, 2),
      },
    ],
  };
}
