import { DbClient } from "../db/types.js";
import { suggestSubtasksHeuristic } from "./heuristics.js";
import { McpError, ErrorCode } from "@modelcontextprotocol/sdk/types.js";

export async function handleToolCall(name: string, args: any, dbClient: DbClient) {
  switch (name) {
    case "list_boards": {
      const boards = await dbClient.listBoards();
      return {
        content: [{ type: "text", text: JSON.stringify(boards, null, 2) }],
      };
    }

    case "create_board": {
      const board = await dbClient.createBoard(args as any);
      return {
        content: [
          {
            type: "text",
            text: `Successfully created board: ${JSON.stringify(board, null, 2)}`,
          },
        ],
      };
    }

    case "list_columns": {
      const { boardId } = (args || {}) as { boardId?: string };
      const columns = await dbClient.listColumns(boardId);
      return {
        content: [{ type: "text", text: JSON.stringify(columns, null, 2) }],
      };
    }

    case "create_column": {
      const col = await dbClient.createColumn(args as any);
      return {
        content: [
          {
            type: "text",
            text: `Successfully created column: ${JSON.stringify(col, null, 2)}`,
          },
        ],
      };
    }

    case "list_tasks": {
      const { columnId } = (args || {}) as { columnId?: string };
      const tasks = await dbClient.listTasks(columnId);
      return {
        content: [{ type: "text", text: JSON.stringify(tasks, null, 2) }],
      };
    }

    case "create_task": {
      const task = await dbClient.createTask(args as any);
      return {
        content: [
          {
            type: "text",
            text: `Successfully created task: ${JSON.stringify(task, null, 2)}`,
          },
        ],
      };
    }

    case "update_task": {
      const { id, ...patch } = args as { id: string; [key: string]: any };
      await dbClient.updateTask(id, patch);
      return {
        content: [{ type: "text", text: `Successfully updated task ${id}` }],
      };
    }

    case "delete_task": {
      const { id, hardDelete } = args as { id: string; hardDelete?: boolean };
      await dbClient.deleteTask(id, !!hardDelete);
      return {
        content: [
          {
            type: "text",
            text: `Successfully deleted task ${id} (hard: ${!!hardDelete})`,
          },
        ],
      };
    }

    case "list_labels": {
      const labels = await dbClient.listLabels();
      return {
        content: [{ type: "text", text: JSON.stringify(labels, null, 2) }],
      };
    }

    case "create_label": {
      const label = await dbClient.createLabel(args as any);
      return {
        content: [{ type: "text", text: `Successfully created label: ${JSON.stringify(label, null, 2)}` }],
      };
    }

    case "delete_label": {
      const { id } = args as { id: string };
      await dbClient.deleteLabel(id);
      return {
        content: [{ type: "text", text: `Successfully deleted label ${id}` }],
      };
    }

    case "set_task_labels": {
      const { taskId, labelIds } = args as { taskId: string; labelIds: string[] };
      await dbClient.setTaskLabels(taskId, labelIds);
      return {
        content: [{ type: "text", text: `Successfully updated labels for task ${taskId}` }],
      };
    }

    case "list_subtasks": {
      const { taskId } = (args || {}) as { taskId?: string };
      const subtasks = await dbClient.listSubtasks(taskId);
      return {
        content: [{ type: "text", text: JSON.stringify(subtasks, null, 2) }],
      };
    }

    case "create_subtask": {
      const subtask = await dbClient.createSubtask(args as any);
      return {
        content: [{ type: "text", text: `Successfully created subtask: ${JSON.stringify(subtask, null, 2)}` }],
      };
    }

    case "update_subtask": {
      const { id, ...patch } = args as { id: string; [key: string]: any };
      await dbClient.updateSubtask(id, patch);
      return {
        content: [{ type: "text", text: `Successfully updated subtask ${id}` }],
      };
    }

    case "delete_subtask": {
      const { id } = args as { id: string };
      await dbClient.deleteSubtask(id);
      return {
        content: [{ type: "text", text: `Successfully deleted subtask ${id}` }],
      };
    }

    case "list_templates": {
      const templates = await dbClient.listTemplates();
      return {
        content: [{ type: "text", text: JSON.stringify(templates, null, 2) }],
      };
    }

    case "create_template": {
      const template = await dbClient.createTemplate(args as any);
      return {
        content: [{ type: "text", text: `Successfully created template: ${JSON.stringify(template, null, 2)}` }],
      };
    }

    case "delete_template": {
      const { id } = args as { id: string };
      await dbClient.deleteTemplate(id);
      return {
        content: [{ type: "text", text: `Successfully deleted template ${id}` }],
      };
    }

    case "suggest_subtasks": {
      const { title, description } = args as { title: string; description?: string };
      const suggestions = suggestSubtasksHeuristic(title, description || "");
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              title,
              suggestions,
            }, null, 2),
          },
        ],
      };
    }

    case "prioritize_board": {
      const { boardId, applyChanges } = args as { boardId: string; applyChanges?: boolean };
      const columns = await dbClient.listColumns(boardId);
      const recommendations: any[] = [];

      for (const col of columns) {
        const tasks = await dbClient.listTasks(col.id);
        for (const task of tasks) {
          const subtasks = await dbClient.listSubtasks(task.id);
          const totalSubtasks = subtasks.length;
          const completedSubtasks = subtasks.filter((s: any) => s.done || s.completed).length;

          let proposedPriority: "low" | "medium" | "high" | undefined;
          let reason = "";

          const dueDateVal = task.due_date || task.dueDate;
          if (dueDateVal) {
            const dueTime = new Date(dueDateVal).getTime();
            const nowTime = Date.now();
            const oneDayMs = 24 * 60 * 60 * 1000;

            if (dueTime < nowTime) {
              proposedPriority = "high";
              reason = "Task is overdue";
            } else if (dueTime - nowTime < oneDayMs) {
              proposedPriority = "high";
              reason = "Task is due within 24 hours";
            }
          }

          if (!proposedPriority && totalSubtasks > 0) {
            const pending = totalSubtasks - completedSubtasks;
            if (pending > 3) {
              proposedPriority = "high";
              reason = `Task has ${pending} pending subtasks`;
            } else if (pending === 0) {
              proposedPriority = "low";
              reason = "All subtasks completed";
            }
          }

          const currentPriority = task.priority;
          if (proposedPriority && proposedPriority !== currentPriority) {
            recommendations.push({
              taskId: task.id,
              title: task.title,
              currentPriority,
              proposedPriority,
              reason,
            });

            if (applyChanges) {
              await dbClient.updateTask(task.id, { priority: proposedPriority });
            }
          }
        }
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              message: applyChanges
                ? "Successfully analyzed and updated board task priorities"
                : "Completed board analysis with priority recommendations",
              applied: !!applyChanges,
              recommendations,
            }, null, 2),
          },
        ],
      };
    }

    case "generate_board_template": {
      const { boardName, theme } = args as {
        boardName: string;
        theme: "software_development" | "content_creation" | "bug_tracking" | "personal_todo" | "marketing_campaign";
      };

      const board = await dbClient.createBoard({ name: boardName, color: "#3B82F6" });
      const boardId = board.id;

      let colNames: string[] = [];
      let labelsToCreate: { name: string; color: string }[] = [];
      let initialTasks: { colIdx: number; title: string; description: string; priority: "low" | "medium" | "high"; subtasks?: string[] }[] = [];

      switch (theme) {
        case "software_development":
          colNames = ["Backlog", "Ready for Dev", "In Progress", "Code Review", "Done"];
          labelsToCreate = [
            { name: "Feature", color: "#3B82F6" },
            { name: "Bug", color: "#EF4444" },
            { name: "Documentation", color: "#10B981" },
          ];
          initialTasks = [
            {
              colIdx: 1,
              title: "Set up repository & CI/CD",
              description: "Initialize git repo, write Dockerfile, and configure GitHub Actions.",
              priority: "high",
              subtasks: ["Initialize git repo", "Create Dockerfile", "Setup GitHub Actions workflow"],
            },
            {
              colIdx: 2,
              title: "Implement user authentication",
              description: "Create JWT-based secure signup and login API endpoints.",
              priority: "medium",
              subtasks: ["Design authentication schema", "Implement JWT token utility", "Create auth endpoints"],
            },
          ];
          break;
        case "content_creation":
          colNames = ["Idea Pipeline", "Writing", "Review", "Published"];
          labelsToCreate = [
            { name: "Blog Post", color: "#8B5CF6" },
            { name: "Social Media", color: "#06B6D4" },
            { name: "Newsletter", color: "#F59E0B" },
          ];
          initialTasks = [
            {
              colIdx: 0,
              title: "AI Tools Overview blog post",
              description: "Write an introductory article about Model Context Protocol features.",
              priority: "medium",
              subtasks: ["Outline key topics", "Draft introduction", "Gather screenshots/code snippets"],
            },
          ];
          break;
        case "bug_tracking":
          colNames = ["Reported", "Triaged", "In Progress", "Verifying", "Resolved"];
          labelsToCreate = [
            { name: "P0 - Blocker", color: "#B91C1C" },
            { name: "P1 - High", color: "#EF4444" },
            { name: "P2 - Low", color: "#10B981" },
          ];
          initialTasks = [
            {
              colIdx: 0,
              title: "Fix app crash on empty login input",
              description: "Application throws unhandled exception when user submits login without entering username.",
              priority: "high",
              subtasks: ["Locate input submit handler", "Add empty validation checks", "Verify bug fix"],
            },
          ];
          break;
        case "personal_todo":
          colNames = ["Inbox", "This Week", "Today", "Completed"];
          labelsToCreate = [
            { name: "Personal", color: "#EC4899" },
            { name: "Work", color: "#3B82F6" },
            { name: "Errand", color: "#F59E0B" },
          ];
          initialTasks = [
            {
              colIdx: 2,
              title: "Buy groceries",
              description: "Get milk, eggs, bread, and fruits from local store.",
              priority: "low",
            },
          ];
          break;
        case "marketing_campaign":
          colNames = ["Brainstorming", "Planning", "Execution", "Completed"];
          labelsToCreate = [
            { name: "Email Campaign", color: "#F59E0B" },
            { name: "Ad Creative", color: "#EF4444" },
            { name: "PR", color: "#8B5CF6" },
          ];
          initialTasks = [
            {
              colIdx: 1,
              title: "Plan product launch email sequence",
              description: "Design and schedule a 3-part email campaign introducing the new Kanban feature.",
              priority: "high",
              subtasks: ["Write email 1: Teaser", "Write email 2: Launch Announcement", "Write email 3: Feature Highlight"],
            },
          ];
          break;
      }

      const colIds: string[] = [];
      for (let i = 0; i < colNames.length; i++) {
        const col = await dbClient.createColumn({
          boardId,
          name: colNames[i],
          position: i,
        });
        colIds.push(col.id);
      }

      const labelMap: { [name: string]: string } = {};
      for (const lbl of labelsToCreate) {
        const label = await dbClient.createLabel(lbl);
        labelMap[lbl.name] = label.id;
      }

      const createdTasks: any[] = [];
      for (const t of initialTasks) {
        const colId = colIds[t.colIdx] || colIds[0];
        const task = await dbClient.createTask({
          boardId,
          columnId: colId,
          title: t.title,
          description: t.description,
          priority: t.priority,
          position: 0,
        });

        if (t.subtasks) {
          for (let i = 0; i < t.subtasks.length; i++) {
            await dbClient.createSubtask({
              taskId: task.id,
              title: t.subtasks[i],
              done: false,
              position: i,
            });
          }
        }

        createdTasks.push({
          id: task.id,
          title: task.title,
          column: colNames[t.colIdx],
        });
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              message: `Successfully generated template board for theme '${theme}'`,
              boardId,
              boardName,
              columns: colNames,
              labels: labelsToCreate.map(l => l.name),
              tasks: createdTasks,
            }, null, 2),
          },
        ],
      };
    }

    default:
      throw new McpError(
        ErrorCode.MethodNotFound,
        `Unknown tool: ${name}`
      );
  }
}
