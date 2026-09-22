import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

import { resolveWorkspaceRoot } from "./workspace-root.js";

export { resolveWorkspaceRoot } from "./workspace-root.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface GatewayConfig {
  port: number;
  host: string;
  apiToken: string | null;
  dataDir: string;
  skillsDir: string;
  builtinSkillsDir: string;
  serversConfigPath: string;
  auditLogPath: string;
  logLevel: string;
}

export function loadConfig(): GatewayConfig {
  const port = parseInt(process.env.MCP_GATEWAY_PORT || "8790", 10);
  const host = process.env.MCP_GATEWAY_HOST || "0.0.0.0";
  const apiToken = process.env.MCP_GATEWAY_API_TOKEN || null;

  // Follow athena-brain invariant: $ATHENA_DATA/mcp-gateway = ${AEGIS_DATA}/athena/mcp-gateway (ADR-0005).
  // Dev-фолбэк — под корнем aegis-workspace, вне исходников репозитория.
  const baseDataDir =
    process.env.MCP_GATEWAY_DATA_DIR ||
    (process.env.ATHENA_DATA
      ? path.join(process.env.ATHENA_DATA, "mcp-gateway")
      : process.env.AEGIS_DATA
        ? path.join(process.env.AEGIS_DATA, "athena", "mcp-gateway")
        : path.join(resolveWorkspaceRoot(__dirname), ".DATA-AEGIS", "athena", "mcp-gateway"));

  const skillsDir = path.join(baseDataDir, "skills");
  const auditLogPath = path.join(baseDataDir, "audit.log");

  // Root of apps/mcp-gateway package
  const packageRootDir = path.resolve(__dirname, "../..");
  const builtinSkillsDir =
    process.env.MCP_GATEWAY_BUILTIN_SKILLS_DIR ||
    path.join(packageRootDir, "builtin-skills");

  const defaultServersConfig = path.join(packageRootDir, "config", "default-servers.json");
  const serversConfigPath =
    process.env.MCP_GATEWAY_SERVERS_CONFIG ||
    (fs.existsSync(path.join(baseDataDir, "servers.json"))
      ? path.join(baseDataDir, "servers.json")
      : defaultServersConfig);

  const logLevel = process.env.LOG_LEVEL || "info";

  // Ensure data directories exist
  if (!fs.existsSync(baseDataDir)) {
    fs.mkdirSync(baseDataDir, { recursive: true });
  }
  if (!fs.existsSync(skillsDir)) {
    fs.mkdirSync(skillsDir, { recursive: true });
  }

  return {
    port,
    host,
    apiToken,
    dataDir: baseDataDir,
    skillsDir,
    builtinSkillsDir,
    serversConfigPath,
    auditLogPath,
    logLevel,
  };
}
