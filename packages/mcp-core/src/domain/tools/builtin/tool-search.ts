import { ToolDefinition, ToolExecutionResult, UpstreamToolManager } from "../types.js";

export const searchToolsDefinition: ToolDefinition = {
  name: "gateway__search_tools",
  originalName: "search_tools",
  serverName: "mcp-gateway-internal",
  category: "general",
  description:
    "Ленивый поиск специализированных инструментов по ключевому слову или категории (защита от раздувания контекста). Позволяет агенту запросить точечную схему только нужного инструмента (например 'adb', 'docker', 'loki', 'ast', 'postgres') из всех подключенных upstream-серверов без загрузки сотен схем в контекст.",
  inputSchema: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: "Ключевое слово для поиска (например: adb, logcat, docker, ast-grep, postgres, qdrant, rabbitmq, ruff, clippy)",
      },
      category: {
        type: "string",
        enum: ["general", "development", "process"],
        description: "Опциональная фильтрация по категории серверов",
      },
      limit: {
        type: "number",
        description: "Максимальное количество возвращаемых инструментов (по умолчанию: 10)",
        default: 10,
      },
    },
    required: ["query"],
  },
};

export const callToolProxyDefinition: ToolDefinition = {
  name: "gateway__call_tool",
  originalName: "call_tool",
  serverName: "mcp-gateway-internal",
  category: "general",
  description:
    "Универсальный шлюзовый прокси-вызов любого инструмента подключенных серверов. Принимает каноническое имя инструмента (например 'android-adb__shell', 'docker-ops__list_containers') и аргументы, выполняет команду и возвращает результат.",
  inputSchema: {
    type: "object",
    properties: {
      tool: {
        type: "string",
        description: "Каноническое имя целевого инструмента (например 'android-adb__shell', 'loki-logs__query', 'docker-ops__get_container_logs')",
      },
      arguments: {
        type: "object",
        description: "JSON-объект с аргументами для вызываемого инструмента",
        default: {},
      },
    },
    required: ["tool"],
  },
};

export function executeSearchTools(
  upstreamManager: UpstreamToolManager,
  args: Record<string, unknown>
): ToolExecutionResult {
  const query = String(args.query || "").toLowerCase().trim();
  if (!query) {
    throw new Error("Parameter 'query' is required and cannot be empty.");
  }

  const category = typeof args.category === "string" ? args.category : undefined;
  const limit = typeof args.limit === "number" ? Math.max(1, Math.min(args.limit, 50)) : 10;

  const allTools = upstreamManager.listTools(category ? [category] : undefined);

  const matched = allTools
    .filter((t) => {
      const inName = t.name.toLowerCase().includes(query);
      const inOriginal = t.originalName.toLowerCase().includes(query);
      const inDesc = (t.description || "").toLowerCase().includes(query);
      const inServer = t.serverName.toLowerCase().includes(query);
      return inName || inOriginal || inDesc || inServer;
    })
    .slice(0, limit);

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(
          {
            query,
            category: category || "all",
            found: matched.length,
            tools: matched.map((t) => ({
              canonicalName: t.name,
              serverName: t.serverName,
              category: t.category,
              description: t.description,
              inputSchema: t.inputSchema,
            })),
          },
          null,
          2
        ),
      },
    ],
  };
}

export async function executeCallToolProxy(
  upstreamManager: UpstreamToolManager,
  args: Record<string, unknown>
): Promise<ToolExecutionResult> {
  const toolName = String(args.tool || "").trim();
  if (!toolName) {
    throw new Error("Parameter 'tool' is required and cannot be empty.");
  }

  const toolArgs = (args.arguments as Record<string, unknown>) || {};
  return await upstreamManager.executeTool(toolName, toolArgs);
}
