# Chronosmanager MCP Server

This is a Model Context Protocol (MCP) server for Chronosmanager. It allows AI assistants (like Claude Desktop or other MCP-capable clients) to inspect and manage your Kanban board, columns, tasks, and labels.

## Supported Modes
1. **Local SQLite Mode (default)**: Directly reads and writes to the local Tauri/Electron SQLite database file.
2. **Supabase Cloud Mode**: Connects directly to your Supabase instance to synchronize changes instantly via the cloud.

---

## Configuration

To add the server to your Claude Desktop config (`~/.config/Claude/claude_desktop_config.json` on Linux/macOS, or `%APPDATA%\Claude\claude_desktop_config.json` on Windows):

### 1. Local SQLite Mode
Make sure to replace `/path/to/chronosmanager-todo` with the actual absolute path to your cloned repository, and `/path/to/todo.db` with your database location.

```json
{
  "mcpServers": {
    "chronosmanager": {
      "command": "node",
      "args": ["/path/to/chronosmanager-todo/chronosmanager-todo-mcp-server/dist/index.js"],
      "env": {
        "SQLITE_PATH": "/home/YOUR_USER/.local/share/com.chronosmanager.todo/todo.db"
      }
    }
  }
}
```

*Note: Default database locations on Linux:*
* **Tauri**: `~/.local/share/com.chronosmanager.todo/todo.db`
* **Electron**: `~/.config/Chronosmanager/chronosmanager.db`

### 2. Supabase Sync Mode
If you want the AI agent to sync tasks through Supabase:

```json
{
  "mcpServers": {
    "chronosmanager": {
      "command": "node",
      "args": ["/path/to/chronosmanager-todo/chronosmanager-todo-mcp-server/dist/index.js"],
      "env": {
        "SUPABASE_URL": "https://mejqrqafdjtsqhmvtpdk.supabase.co",
        "SUPABASE_KEY": "YOUR_SUPABASE_ANON_KEY",
        "SUPABASE_USER_ID": "00000000-0000-0000-0000-000000000000"
      }
    }
  }
}
```

---

## Build & Run

### Prerequisites
Make sure you have built the MCP server:
```bash
cd chronosmanager-todo-mcp-server
npm install
npm run build
```

### Manual Execution
You can test the server manually in standard I/O mode using:
```bash
node dist/index.js
```

---

## Exposed Tools

- `list_boards`: Retrieves all boards.
- `list_columns`: Retrieves all columns on a board.
- `list_tasks`: Retrieves all active tasks.
- `create_task`: Creates a new task (takes `boardId`, `columnId`, `title`, and optional fields like `description`, `priority`, `dueDate`).
- `update_task`: Updates an existing task by ID (supports moving columns/boards, renaming, changing priority, completion status, or deleting).
- `delete_task`: Deletes a task by ID (defaults to soft-delete).
- `list_labels`: Lists all labels.
