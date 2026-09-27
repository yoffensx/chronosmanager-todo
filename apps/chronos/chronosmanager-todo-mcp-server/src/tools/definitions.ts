import { Tool } from "@modelcontextprotocol/sdk/types.js";

export const toolsDefinitions: Tool[] = [
  {
    name: "list_boards",
    description: "Retrieve all Kanban boards",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "create_board",
    description: "Create a new Kanban board",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "The name of the board" },
        color: { type: "string", description: "Color hex code or class name (optional)" },
        position: { type: "number", description: "Position index for sorting (optional)" },
      },
      required: ["name"],
    },
  },
  {
    name: "list_columns",
    description: "Retrieve columns. Optionally filter by board ID.",
    inputSchema: {
      type: "object",
      properties: {
        boardId: {
          type: "string",
          description: "Optional board ID to filter columns",
        },
      },
    },
  },
  {
    name: "create_column",
    description: "Create a new Kanban column under a board",
    inputSchema: {
      type: "object",
      properties: {
        boardId: { type: "string", description: "The board ID to place this column in" },
        name: { type: "string", description: "The name of the column" },
        position: { type: "number", description: "Sorting position (optional)" },
      },
      required: ["boardId", "name"],
    },
  },
  {
    name: "list_tasks",
    description: "Retrieve active tasks. Optionally filter by column ID.",
    inputSchema: {
      type: "object",
      properties: {
        columnId: {
          type: "string",
          description: "Optional column ID to filter tasks",
        },
      },
    },
  },
  {
    name: "create_task",
    description: "Create a new task on a board under a column.",
    inputSchema: {
      type: "object",
      properties: {
        boardId: { type: "string", description: "The board ID" },
        columnId: { type: "string", description: "The column ID" },
        title: { type: "string", description: "The task title" },
        description: { type: "string", description: "Optional description / Markdown notes" },
        priority: {
          type: "string",
          enum: ["low", "medium", "high"],
          description: "Task priority (default: medium)",
        },
        dueDate: { type: "string", description: "Optional start/due ISO datetime (e.g. 2026-07-20T12:00:00.000Z)" },
        hasDueTime: { type: "boolean", description: "Whether the task has a specific time associated with due date" },
        dueEnd: { type: "string", description: "Optional end ISO datetime" },
        recurrence: {
          type: "string",
          enum: ["none", "daily", "weekly", "monthly"],
          description: "Recurrence pattern",
        },
        position: { type: "number", description: "Position index for sorting" },
      },
      required: ["boardId", "columnId", "title"],
    },
  },
  {
    name: "update_task",
    description: "Update an existing task's fields.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "The task ID to update" },
        boardId: { type: "string", description: "Move task to another board" },
        columnId: { type: "string", description: "Move task to another column" },
        title: { type: "string", description: "Update title" },
        description: { type: "string", description: "Update description" },
        priority: { type: "string", enum: ["low", "medium", "high"] },
        dueDate: { type: "string", nullable: true },
        hasDueTime: { type: "boolean" },
        dueEnd: { type: "string", nullable: true },
        recurrence: { type: "string", enum: ["none", "daily", "weekly", "monthly"] },
        position: { type: "number" },
        completedAt: { type: "string", nullable: true, description: "Set completion ISO datetime (or null to reopen)" },
        archivedAt: { type: "string", nullable: true, description: "Set archive ISO datetime (or null to unarchive)" },
        deletedAt: { type: "string", nullable: true, description: "Set deletion ISO datetime (or null to restore)" },
      },
      required: ["id"],
    },
  },
  {
    name: "delete_task",
    description: "Delete a task by ID. Performs a soft delete by default.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "The task ID to delete" },
        hardDelete: { type: "boolean", description: "Set to true to physically purge from the database" },
      },
      required: ["id"],
    },
  },
  {
    name: "list_labels",
    description: "Retrieve all task labels",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "create_label",
    description: "Create a new task label",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "The label name" },
        color: { type: "string", description: "The label hex/RGB/HSL color code" },
      },
      required: ["name", "color"],
    },
  },
  {
    name: "delete_label",
    description: "Delete an existing task label",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "The label ID" },
      },
      required: ["id"],
    },
  },
  {
    name: "set_task_labels",
    description: "Associate a set of labels with a specific task",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "The task ID" },
        labelIds: {
          type: "array",
          items: { type: "string" },
          description: "Array of label IDs to assign",
        },
      },
      required: ["taskId", "labelIds"],
    },
  },
  {
    name: "list_subtasks",
    description: "Retrieve subtasks. Optionally filter by task ID.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "Filter subtasks belonging to a specific task" },
      },
    },
  },
  {
    name: "create_subtask",
    description: "Create a subtask under a specific task",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "The parent task ID" },
        title: { type: "string", description: "The subtask title" },
        done: { type: "boolean", description: "Completion state (default: false)" },
        position: { type: "number", description: "Subtask sorting position" },
        dueDate: { type: "string", description: "Optional subtask due date ISO string" },
      },
      required: ["taskId", "title"],
    },
  },
  {
    name: "update_subtask",
    description: "Update fields of an existing subtask",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "The subtask ID" },
        title: { type: "string", description: "Update subtask title" },
        done: { type: "boolean", description: "Update completion state" },
        position: { type: "number", description: "Update sorting position" },
        dueDate: { type: "string", nullable: true, description: "Update subtask due date" },
      },
      required: ["id"],
    },
  },
  {
    name: "delete_subtask",
    description: "Delete a subtask by ID",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "The subtask ID" },
      },
      required: ["id"],
    },
  },
  {
    name: "list_templates",
    description: "Retrieve all task or board templates",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "create_template",
    description: "Create a template for tasks or boards",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "The template name" },
        kind: { type: "string", enum: ["task", "board"], description: "The template kind" },
        payload: { type: "object", description: "The template contents (task schema or board configuration)" },
      },
      required: ["name", "kind", "payload"],
    },
  },
  {
    name: "delete_template",
    description: "Delete a template by ID",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "The template ID" },
      },
      required: ["id"],
    },
  },
  {
    name: "suggest_subtasks",
    description: "AI capability: Suggest a set of logical subtasks based on a task title and description using high-accuracy pattern heuristics.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "The title of the task" },
        description: { type: "string", description: "Optional description of the task" },
      },
      required: ["title"],
    },
  },
  {
    name: "prioritize_board",
    description: "AI capability: Analyze and organize all tasks on a board by priority and due date, with optional automatic database application.",
    inputSchema: {
      type: "object",
      properties: {
        boardId: { type: "string", description: "The board ID to prioritize" },
        applyChanges: { type: "boolean", description: "Set to true to directly update priorities in the database" },
      },
      required: ["boardId"],
    },
  },
  {
    name: "generate_board_template",
    description: "AI capability: Automatically generate a full board structure with optimized columns, custom labels, and initial onboarding tasks based on a professional theme.",
    inputSchema: {
      type: "object",
      properties: {
        boardName: { type: "string", description: "The name of the new board" },
        theme: {
          type: "string",
          enum: ["software_development", "content_creation", "bug_tracking", "personal_todo", "marketing_campaign"],
          description: "The template theme/domain to generate"
        },
      },
      required: ["boardName", "theme"],
    },
  },
];
