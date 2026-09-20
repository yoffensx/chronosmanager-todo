export type UpstreamTransportType = "stdio" | "sse" | "http";

export type ServerCategory = "general" | "development" | "process";

export const VALID_CATEGORIES: readonly ServerCategory[] = ["general", "development", "process"];

export interface StdioServerConfig {
  transport: "stdio";
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  description?: string;
  category?: ServerCategory;
  enabled?: boolean;
}

export interface SseServerConfig {
  transport: "sse";
  url: string;
  headers?: Record<string, string>;
  description?: string;
  category?: ServerCategory;
  enabled?: boolean;
}

export interface HttpServerConfig {
  transport: "http";
  url: string;
  headers?: Record<string, string>;
  description?: string;
  category?: ServerCategory;
  enabled?: boolean;
}

export type UpstreamServerConfig = StdioServerConfig | SseServerConfig | HttpServerConfig;

export interface UpstreamServersFile {
  servers: Record<string, UpstreamServerConfig>;
}

export interface UpstreamServerStatus {
  name: string;
  category: ServerCategory;
  transport: UpstreamTransportType;
  connected: boolean;
  toolCount: number;
  description?: string;
  error?: string;
  lastConnectedAt?: string;
}

export interface CategorySummary {
  category: ServerCategory;
  title: string;
  description: string;
  serverCount: number;
  connectedServers: number;
  toolCount: number;
}
