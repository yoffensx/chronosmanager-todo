import { ServerCategory } from "../../infrastructure/upstream/types.js";

export interface ToolDefinition {
  name: string;
  originalName: string;
  serverName: string;
  category: ServerCategory;
  description?: string;
  inputSchema: {
    type: "object";
    properties?: Record<string, unknown>;
    required?: string[];
    [key: string]: unknown;
  };
}

export interface ToolExecutionResult {
  content: Array<{
    type: "text" | "image" | "resource";
    text?: string;
    data?: string;
    mimeType?: string;
  }>;
  isError?: boolean;
}

export interface UpstreamToolManager {
  listTools(categories?: string[]): ToolDefinition[];
  executeTool(name: string, args: Record<string, unknown>): Promise<ToolExecutionResult>;
}

