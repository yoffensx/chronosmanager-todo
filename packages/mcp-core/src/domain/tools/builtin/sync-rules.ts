/** sync-rules.ts — синхронизация единых правил AI-агентов (Cross-IDE).

Источник истины — config/GLOBAL_AGENT_RULES.md. Правила с авто-заголовком
пишутся в глобальные конфиги IDE-агентов (Antigravity, Claude Code, OpenCode),
для Zed — сниппет подключения к mcp-gateway. Один и тот же код работает как
MCP-инструмент gateway__sync_rules и как CLI-скрипт scripts/sync-agent-rules.ts.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { ToolDefinition, ToolExecutionResult } from "../types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_RULES_PATH = path.resolve(
  __dirname,
  "../../../..",
  "config",
  "GLOBAL_AGENT_RULES.md"
);

export const DEFAULT_SERVERS_CONFIG_PATH = path.resolve(
  __dirname,
  "../../../..",
  "config",
  "default-servers.json"
);

export const DEFAULT_BUILTIN_SKILLS_DIR = path.resolve(
  __dirname,
  "../../../..",
  "builtin-skills"
);

/** Числа upstream'ов из конфига — чтобы правила не врали про «26 серверов». */
export function countUpstreamServers(serversConfigPath: string): { total: number; enabled: number } {
  try {
    const data = JSON.parse(fs.readFileSync(serversConfigPath, "utf-8")) as {
      servers?: Record<string, { enabled?: boolean }>;
    };
    const servers = Object.values(data.servers || {});
    return {
      total: servers.length,
      enabled: servers.filter((s) => s.enabled !== false).length,
    };
  } catch {
    return { total: 0, enabled: 0 };
  }
}

/** Число уникальных имён скиллов (subdir/SKILL.md + *.md, без README). */
export function countSkills(builtinSkillsDir: string, userSkillsDir?: string): number {
  const names = new Set<string>();
  const scan = (dir: string): void => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && fs.existsSync(path.join(dir, entry.name, "SKILL.md"))) {
        names.add(entry.name);
      } else if (entry.isFile() && entry.name.endsWith(".md") && entry.name !== "README.md") {
        names.add(entry.name.replace(/\.md$/, ""));
      }
    }
  };
  scan(builtinSkillsDir);
  if (userSkillsDir) scan(userSkillsDir);
  return names.size;
}

/** Подстановка фактических чисел вместо хардкодов в тексте правил. */
export function injectCounts(
  rules: string,
  counts: { upstreamTotal: number; upstreamEnabled: number; skillCount: number }
): string {
  return rules
    .replaceAll("{{UPSTREAM_TOTAL}}", String(counts.upstreamTotal))
    .replaceAll("{{UPSTREAM_ENABLED}}", String(counts.upstreamEnabled))
    .replaceAll("{{SKILL_COUNT}}", String(counts.skillCount));
}

interface SyncTarget {
  name: string;
  targetPath: string;
  format: "markdown" | "json_snippet";
}

export function buildSyncTargets(homeDir: string): SyncTarget[] {
  return [
    {
      name: "Antigravity (Global)",
      targetPath: path.join(homeDir, ".gemini", "config", "AGENTS.md"),
      format: "markdown",
    },
    {
      name: "Claude Code (Global)",
      targetPath: path.join(homeDir, ".claude", "CLAUDE.md"),
      format: "markdown",
    },
    {
      name: "OpenCode (Global)",
      targetPath: path.join(homeDir, ".opencode", "AGENTS.md"),
      format: "markdown",
    },
    {
      name: "Zed Settings Snippet",
      targetPath: path.join(homeDir, ".config", "zed", "mcp-gateway-snippet.json"),
      format: "json_snippet",
    },
  ];
}

export interface SyncRulesResult {
  source: string;
  successCount: number;
  total: number;
  targets: Array<{ name: string; path: string; status: "ok" | "error"; error?: string }>;
}

export function executeSyncRules(options: {
  homeDir?: string;
  rulesPath?: string;
  serversConfigPath?: string;
  builtinSkillsDir?: string;
  userSkillsDir?: string;
} = {}): SyncRulesResult {
  const homeDir = options.homeDir || os.homedir();
  const rulesPath = options.rulesPath || DEFAULT_RULES_PATH;

  if (!fs.existsSync(rulesPath)) {
    throw new Error(`Файл источника правил не найден: ${rulesPath}`);
  }

  const rawRules = injectCounts(fs.readFileSync(rulesPath, "utf-8"), {
    upstreamTotal: countUpstreamServers(
      options.serversConfigPath || DEFAULT_SERVERS_CONFIG_PATH
    ).total,
    upstreamEnabled: countUpstreamServers(
      options.serversConfigPath || DEFAULT_SERVERS_CONFIG_PATH
    ).enabled,
    skillCount: countSkills(options.builtinSkillsDir || DEFAULT_BUILTIN_SKILLS_DIR, options.userSkillsDir),
  });
  const timestamp = new Date().toISOString();
  const rulesWithHeader = `<!-- АВТОГЕНЕРИРУЕМЫЙ ФАЙЛ: НЕ РЕДАКТИРУЙТЕ ВРУЧНУЮ -->\n<!-- Источник: apps/mcp-gateway/config/GLOBAL_AGENT_RULES.md -->\n<!-- Синхронизировано: ${timestamp} -->\n\n${rawRules}`;

  const zedSnippet = JSON.stringify(
    {
      context_servers: {
        "aegis-gateway": {
          transport: "sse",
          url: "http://localhost:8790/sse",
          description: "Aegis MCP Gateway — Unified Hub",
        },
      },
    },
    null,
    2
  );

  const targets = buildSyncTargets(homeDir);
  const results: SyncRulesResult["targets"] = [];

  for (const target of targets) {
    try {
      const dir = path.dirname(target.targetPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const content = target.format === "json_snippet" ? zedSnippet : rulesWithHeader;
      fs.writeFileSync(target.targetPath, content, "utf-8");
      results.push({ name: target.name, path: target.targetPath, status: "ok" });
    } catch (err: unknown) {
      results.push({
        name: target.name,
        path: target.targetPath,
        status: "error",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    source: rulesPath,
    successCount: results.filter((r) => r.status === "ok").length,
    total: results.length,
    targets: results,
  };
}

export const syncRulesToolDefinition: ToolDefinition = {
  name: "gateway__sync_rules",
  originalName: "sync_rules",
  serverName: "mcp-gateway-internal",
  category: "development",
  description:
    "Синхронизирует единые правила AI-агентов (config/GLOBAL_AGENT_RULES.md) в глобальные конфиги IDE-агентов: Antigravity, Claude Code, OpenCode (AGENTS.md/CLAUDE.md) и Zed (сниппет подключения к mcp-gateway). Запускай после изменения правил.",
  inputSchema: {
    type: "object",
    properties: {},
    required: [],
  },
};

export function executeSyncRulesTool(args: Record<string, unknown>): ToolExecutionResult {
  const result = executeSyncRules();
  return {
    content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
  };
}
