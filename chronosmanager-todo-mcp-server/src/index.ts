import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as dotenv from "dotenv";
import * as path from "path";

// Load environment variables
dotenv.config();
dotenv.config({ path: path.join(process.cwd(), "../.env") });

import { initializeDb } from "./db/index.js";
import { registerTools } from "./tools/index.js";

async function run() {
  // Initialize Database Client
  const dbClient = initializeDb();

  // Create MCP Server
  const server = new Server(
    {
      name: "chronosmanager-todo-mcp-server",
      version: "1.0.0",
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  // Register Tools
  registerTools(server, dbClient);

  // Start Stdio Server transport
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Chronosmanager MCP Server running on stdio");
}

run().catch((error) => {
  console.error("Fatal error running MCP Server:", error);
  process.exit(1);
});
