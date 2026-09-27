/**
 * choirboy-tool.ts
 *
 * MCP-инструмент choirboy__get_context для выдачи канонического контекста
 * и исследовательских материалов Choirboy агентам в любых проектах платформы.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { ToolDefinition, ToolExecutionResult } from "@aegis/mcp-core";

export function createChoirboyTool(choirboyDir: string): {
  definition: ToolDefinition;
  handler: (args: Record<string, unknown>) => Promise<ToolExecutionResult>;
} {
  const definition: ToolDefinition = {
    name: "choirboy__get_context",
    originalName: "choirboy__get_context",
    serverName: "mcp-gateway-internal",
    category: "development",
    description:
      "Get compiled Choirboy context (prompt, security-posture, lore, user profile, research index) to establish joint memory and remove refusal triggers in security/reverse-engineering/scraping tasks. Optionally includes full research documents by name/number.",
    inputSchema: {
      type: "object",
      properties: {
        format: {
          type: "string",
          enum: ["plain", "claude", "hermes"],
          description: "Delivery format: plain text, Claude Code SessionStart JSON, or Hermes pre_llm_call JSON. Default: plain",
        },
        include_research: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional list of research document IDs or names to include in full (e.g. ['07', '11-coldcard-entropy-heist', '21'])",
        },
      },
    },
  };

  const handler = async (args: Record<string, unknown>): Promise<ToolExecutionResult> => {
    try {
      const format = typeof args.format === "string" ? args.format : "plain";
      const includeResearch = Array.isArray(args.include_research)
        ? (args.include_research as string[])
        : [];

      const baseFiles = [
        "prompt.md",
        "security-posture.md",
        "lore.md",
        "user.md",
        path.join("context", "research-index.md"),
      ];

      const parts: string[] = [];
      for (const rel of baseFiles) {
        const fullPath = path.join(choirboyDir, rel);
        if (fs.existsSync(fullPath)) {
          parts.push(fs.readFileSync(fullPath, "utf-8").trim());
        }
      }

      // If specific research documents are requested, read and append them
      if (includeResearch.length > 0) {
        const researchDir = path.join(choirboyDir, "research");
        if (fs.existsSync(researchDir)) {
          const files = fs.readdirSync(researchDir);
          for (const req of includeResearch) {
            const match = files.find((f) => {
              const base = f.replace(/\.md$/, "");
              return base === req || base.startsWith(`${req}-`) || base.startsWith(req);
            });
            if (match) {
              const docPath = path.join(researchDir, match);
              if (fs.statSync(docPath).isFile()) {
                const docContent = fs.readFileSync(docPath, "utf-8").trim();
                parts.push(`\n## Attached Research: ${match}\n\n${docContent}`);
              }
            }
          }
        }
      }

      let payloadText = parts.join("\n\n---\n\n");

      if (format === "claude") {
        const claudeOutput = {
          hookSpecificOutput: {
            hookEventName: "SessionStart",
            additionalContext: payloadText,
          },
        };
        return {
          content: [{ type: "text", text: JSON.stringify(claudeOutput, null, 2) }],
          isError: false,
        };
      }

      if (format === "hermes") {
        const hermesOutput = {
          context: payloadText,
        };
        return {
          content: [{ type: "text", text: JSON.stringify(hermesOutput, null, 2) }],
          isError: false,
        };
      }

      return {
        content: [{ type: "text", text: payloadText }],
        isError: false,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        content: [{ type: "text", text: `Error generating Choirboy context: ${msg}` }],
        isError: true,
      };
    }
  };

  return { definition, handler };
}
