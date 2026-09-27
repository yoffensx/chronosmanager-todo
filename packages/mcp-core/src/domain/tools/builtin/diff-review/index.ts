/**
 * index.ts
 *
 * MCP-инструмент `gateway__diff_review` (`diff_review`): сводка
 * незакоммиченных изменений git с классификацией риска по путям, сканом
 * патча на секреты и чеклистом ревью по инвариантам зонтика Aegis.
 *
 * Режимы: `unstaged` (git diff), `staged` (--cached), `base` (diff против
 * указанного рефa). Разбор и рендер — в чистом `core.ts`, единственный
 * адаптер subprocess — `git.ts`.
 */

import path from "node:path";
import { resolveWorkspaceRoot } from "../../../../config/workspace-root.js";
import { ToolDefinition, ToolExecutionResult } from "../../types.js";
import { buildDiffReview } from "./core.js";
import { isDiffExitCode, runGit } from "./git.js";

/** Таймаут git-вызовов инструмента. */
const GIT_TIMEOUT_MS = 30_000;
/** Максимальный объём патча, передаваемого в сканер секретов (символы). */
const MAX_PATCH_CHARS = 2_000_000;

/** Собирает аргументы git для выбранного режима диффа. */
export function diffArgsFor(
  mode: "unstaged" | "staged" | "base",
  base?: string,
): string[] {
  switch (mode) {
    case "staged":
      return ["diff", "--cached"];
    case "base":
      if (!base) throw new Error("mode=base requires 'base' parameter (ref, branch or commit).");
      return ["diff", base];
    case "unstaged":
    default:
      return ["diff"];
  }
}

export const diffReviewToolDefinition: ToolDefinition = {
  name: "gateway__diff_review",
  originalName: "diff_review",
  serverName: "mcp-gateway-internal",
  category: "development",
  description:
    "Ревью незакоммиченных изменений: сводка git diff по файлам с классификацией риска (migrations=critical, infra=high, tests/src=medium, docs/lock=low), сканом патча на секреты и чеклистом по инвариантам платформы.",
  inputSchema: {
    type: "object",
    properties: {
      repoPath: {
        type: "string",
        description: "Каталог git-репозитория. По умолчанию — корень aegis-workspace.",
      },
      mode: {
        type: "string",
        enum: ["unstaged", "staged", "base"],
        description: "Режим диффа (по умолчанию unstaged).",
        default: "unstaged",
      },
      base: {
        type: "string",
        description: "Базовый реф для mode=base (ветка, тег или коммит).",
      },
      includePatch: {
        type: "boolean",
        description: "Скан патча на секреты (по умолчанию true).",
        default: true,
      },
    },
    required: [],
  },
};

export async function executeDiffReview(args: Record<string, unknown>): Promise<ToolExecutionResult> {
  const rawRepo = typeof args.repoPath === "string" ? args.repoPath.trim() : "";
  const repoPath = path.resolve(rawRepo || resolveWorkspaceRoot(process.cwd()));

  const rawMode = typeof args.mode === "string" ? args.mode : "unstaged";
  const mode = (["unstaged", "staged", "base"] as const).includes(rawMode as "unstaged")
    ? (rawMode as "unstaged" | "staged" | "base")
    : "unstaged";
  const base = typeof args.base === "string" ? args.base.trim() : undefined;
  const includePatch = args.includePatch !== false;

  // Верифицируем, что каталог — git-репозиторий, до основного диффа.
  const probe = await runGit(["rev-parse", "--is-inside-work-tree"], repoPath, GIT_TIMEOUT_MS);
  if (probe.code !== 0) {
    throw new Error(`Not a git repository (or git unavailable): ${repoPath}. ${probe.stderr.trim()}`);
  }

  const diffArgs = diffArgsFor(mode, base);
  const [numstat, nameStatus, patch] = await Promise.all([
    runGit([...diffArgs, "--numstat"], repoPath, GIT_TIMEOUT_MS),
    runGit([...diffArgs, "--name-status"], repoPath, GIT_TIMEOUT_MS),
    includePatch ? runGit(diffArgs, repoPath, GIT_TIMEOUT_MS) : Promise.resolve({ code: 0, stdout: "", stderr: "" }),
  ]);

  for (const r of [numstat, nameStatus]) {
    if (!isDiffExitCode(r.code)) {
      throw new Error(`git diff failed (code ${r.code}): ${r.stderr.trim()}`);
    }
  }

  const report = buildDiffReview({
    mode,
    base,
    numstat: numstat.stdout,
    nameStatus: nameStatus.stdout,
    patch: patch.stdout.slice(0, MAX_PATCH_CHARS),
  });

  return {
    content: [{ type: "text", text: JSON.stringify(report, null, 2) }],
  };
}
