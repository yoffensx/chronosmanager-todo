/**
 * @aegis/mcp-core
 *
 * Core library for Aegis Platform MCP Gateways (Dev & Runtime).
 * Provides domain models, audit logging, skills storage/management,
 * upstream connections, MCP server factories, and HTTP/SSE transports.
 */

// Configuration
export * from "./config/index.js";

// Domain
export * from "./domain/audit/logger.js";
export * from "./domain/skills/manager.js";
export * from "./domain/skills/types.js";
export * from "./domain/tools/builtin/project-init/index.js";
export * from "./domain/tools/builtin/sync-rules.js";
export * from "./domain/tools/types.js";

// Infrastructure
export * from "./infrastructure/storage/skills-storage.js";
export * from "./infrastructure/upstream/internal-tools.js";
export * from "./infrastructure/upstream/manager.js";
export * from "./infrastructure/upstream/types.js";
export * from "./interfaces/http/app.js";
export * from "./interfaces/http/mcp-sse-handler.js";
export * from "./interfaces/http/mcp-streamable-handler.js";
// Interfaces
export * from "./interfaces/mcp/server.js";
