import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config/index.js";
import { AuditLogger } from "./domain/audit/logger.js";
import { SkillsStorage } from "./infrastructure/storage/skills-storage.js";
import { SkillsManager } from "./domain/skills/manager.js";
import { UpstreamManager } from "./infrastructure/upstream/manager.js";
import { createMcpServer } from "./interfaces/mcp/server.js";

async function main(): Promise<void> {
  // Redirect console.log to stderr so stdout is strictly for MCP JSON-RPC protocol
  const originalLog = console.log;
  console.log = (...args: any[]) => {
    console.error("[mcp-gateway:stdio]", ...args);
  };

  const config = loadConfig();
  const auditLogger = new AuditLogger(config.auditLogPath);
  const skillsStorage = new SkillsStorage(config.skillsDir, config.builtinSkillsDir);
  const skillsManager = new SkillsManager(skillsStorage, auditLogger);
  const upstreamManager = new UpstreamManager(config.serversConfigPath, auditLogger);

  await upstreamManager.init().catch((err) => {
    console.error("[mcp-gateway:stdio] Warning during upstream init:", err.message);
  });

  const server = createMcpServer(skillsManager, upstreamManager);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[mcp-gateway:stdio] Connected via stdio transport!");
}

main().catch((err) => {
  console.error("[mcp-gateway:stdio] Fatal error:", err);
  process.exit(1);
});
