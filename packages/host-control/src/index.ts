/**
 * Host Control Engine for Hephaestus Tools.
 *
 * Provides execution plane tools for Autonomous AI Agents and IDEs:
 * - Filesystem operations (read, write, list, search)
 * - Bash execution on host (with configurable timeout & sudo support)
 * - Docker platform management (ps, logs, compose)
 */

import { exec } from "node:child_process"
import { promises as fs } from "node:fs"
import * as path from "node:path"
import { promisify } from "node:util"
import { truncateConsoleOutput } from "./output-truncator.js"
import { readTaskState, writeTaskState, clearTaskState } from "./task-state.js"
import { buildDockerSandboxCommand, DEFAULT_SANDBOX_IMAGE } from "./docker-sandbox.js"
import { runSelfReflectiveGate } from "./quality-gate.js"
import {
  ensureFeatureBranch,
  getCurrentBranch,
  preventMainDirectCommit,
  mergeFeatureBranch,
} from "./branch-guard.js"

const execAsync = promisify(exec)

export interface HostToolDefinition {
  name: string
  description: string
  inputSchema: {
    type: "object"
    properties: Record<string, any>
    required?: string[]
  }
}

export const hostControlTools: HostToolDefinition[] = [
  {
    name: "host__fs_read",
    description: "Read file contents from the host filesystem with optional offset and line limits.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path to file on host" },
        offset: { type: "number", description: "Byte offset to start reading from" },
        limit: { type: "number", description: "Maximum number of bytes to read" },
      },
      required: ["path"],
    },
  },
  {
    name: "host__fs_write",
    description: "Write content to a file on the host filesystem. For files >100 lines, targeted patching via host__fs_patch is enforced unless forceLargeOverwrite is true.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path to file on host" },
        content: { type: "string", description: "Text or code content to write" },
        overwrite: { type: "boolean", description: "Whether to overwrite existing file (default: true)" },
        forceLargeOverwrite: { type: "boolean", description: "Explicitly force full overwrite for files >100 lines (default: false)" },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "host__fs_patch",
    description: "Apply targeted string replacement to a file instead of full overwrite to economize tokens.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path to file on host" },
        targetContent: { type: "string", description: "Exact target substring to replace" },
        replacementContent: { type: "string", description: "Replacement content" },
        allowMultiple: { type: "boolean", description: "Whether to replace multiple occurrences (default: false)" },
      },
      required: ["path", "targetContent", "replacementContent"],
    },
  },
  {
    name: "host__fs_list",
    description: "List directory contents on host filesystem.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Directory path on host" },
        recursive: { type: "boolean", description: "Whether to list recursively (default: false)" },
      },
      required: ["path"],
    },
  },
  {
    name: "host__bash_exec",
    description: "Execute a bash shell command on the host system with timeout and stdout/stderr capture.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "Shell command line string to execute" },
        cwd: { type: "string", description: "Working directory on host" },
        timeoutSeconds: { type: "number", description: "Timeout in seconds (default: 60)" },
        maxOutputLines: { type: "number", description: "Maximum lines of stdout/stderr to retain (default: 50) to save tokens" },
        useSandbox: { type: "boolean", description: "Execute inside isolated Docker Linux container (default: false)" },
        sandboxImage: { type: "string", description: "Docker image for sandbox execution (default: node:20-alpine)" },
        sandboxNetwork: { type: "string", enum: ["none", "bridge", "host"], description: "Network isolation mode for sandbox (default: none)" },
      },
      required: ["command"],
    },
  },
  {
    name: "host__sandbox_exec",
    description: "Execute a command inside an isolated Docker Linux sandbox with workspace volume mounted to protect host OS.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "Command to execute inside sandbox" },
        workspaceDir: { type: "string", description: "Host workspace directory to mount into /workspace" },
        image: { type: "string", description: "Sandbox Docker image (default: node:20-alpine)" },
        network: { type: "string", enum: ["none", "bridge", "host"], description: "Network isolation (default: none)" },
        timeoutSeconds: { type: "number", description: "Timeout in seconds (default: 60)" },
        maxOutputLines: { type: "number", description: "Maximum output lines to retain (default: 50)" },
      },
      required: ["command", "workspaceDir"],
    },
  },
  {
    name: "host__docker_ps",
    description: "List running and stopped Docker containers on the host.",
    inputSchema: {
      type: "object",
      properties: {
        all: { type: "boolean", description: "Show all containers including stopped (default: true)" },
      },
    },
  },
  {
    name: "host__docker_compose",
    description: "Execute docker compose actions (up, down, restart, logs, build) in a target project directory.",
    inputSchema: {
      type: "object",
      properties: {
        projectDir: { type: "string", description: "Path to directory containing docker-compose.yml / compose.yaml" },
        action: { type: "string", description: "Action: 'up -d', 'down', 'restart', 'build', 'ps', 'logs --tail=100'" },
      },
      required: ["projectDir", "action"],
    },
  },
  {
    name: "host__task_state_read",
    description: "Read the persistent task scratchpad state (.task-state.json) from project directory.",
    inputSchema: {
      type: "object",
      properties: {
        projectDir: { type: "string", description: "Path to project root directory" },
      },
      required: ["projectDir"],
    },
  },
  {
    name: "host__task_state_update",
    description: "Update the persistent task scratchpad state (.task-state.json) to survive context resets.",
    inputSchema: {
      type: "object",
      properties: {
        projectDir: { type: "string", description: "Path to project root directory" },
        taskId: { type: "string", description: "Active Obsidian task ID" },
        taskTitle: { type: "string", description: "Task title" },
        activeStep: { type: "string", description: "Current step in progress" },
        activeFiles: { type: "array", items: { type: "string" }, description: "Files currently being edited" },
        completedSteps: { type: "array", items: { type: "string" }, description: "Steps completed so far" },
        knownErrors: { type: "array", items: { type: "string" }, description: "Known errors or warnings" },
        contextNotes: { type: "string", description: "Key contracts, interfaces, or architectural notes" },
      },
      required: ["projectDir"],
    },
  },
  {
    name: "host__quality_gate_run",
    description: "Run Self-Reflective Quality Gate (make check && make test or auto-detected stack) and determine if subtask can be safely finalized.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceDir: { type: "string", description: "Target workspace path" },
        command: { type: "string", description: "Explicit verification command (default: auto-detect)" },
        autoDetectStack: { type: "boolean", description: "Auto-detect language and test stack (default: true)" },
        timeoutSeconds: { type: "number", description: "Timeout in seconds (default: 120)" },
        maxOutputLines: { type: "number", description: "Max output lines to return (default: 50)" },
      },
      required: ["workspaceDir"],
    },
  },
  {
    name: "host__git_branch_ensure",
    description: "Ensure that current git workspace is switched to an isolated feature branch (feat/<taskId>-<slug>) to protect main/master.",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string", description: "Path to git repository workspace" },
        taskId: { type: "string", description: "Task ID (e.g. from Obsidian)" },
        title: { type: "string", description: "Task title for branch slug generation" },
        baseBranch: { type: "string", description: "Base branch to branch off (default: current/main)" },
      },
      required: ["workspace", "taskId", "title"],
    },
  },
  {
    name: "host__git_branch_merge",
    description: "Merge an approved feature branch into target branch (main/master) with approval audit log.",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string", description: "Path to git repository workspace" },
        featureBranch: { type: "string", description: "Feature branch to merge" },
        targetBranch: { type: "string", description: "Target branch to merge into (default: main)" },
        approvedBy: { type: "string", description: "Operator or approval token authorizing the merge" },
      },
      required: ["workspace", "featureBranch", "approvedBy"],
    },
  },
]

export async function handleHostControlToolCall(
  name: string,
  args: Record<string, any> = {},
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  try {
    switch (name) {
      case "host__fs_read": {
        const filePath = path.resolve(String(args.path))
        const data = await fs.readFile(filePath, "utf-8")
        const offset = Number(args.offset) || 0
        const limit = Number(args.limit) || 100000
        const sliced = data.slice(offset, offset + limit)
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                path: filePath,
                totalBytes: Buffer.byteLength(data),
                offset,
                limit,
                content: sliced,
              }, null, 2),
            },
          ],
        }
      }

      case "host__fs_write": {
        const filePath = path.resolve(String(args.path))
        const content = String(args.content)
        const overwrite = args.overwrite !== false
        const forceLargeOverwrite = Boolean(args.forceLargeOverwrite)

        try {
          const existing = await fs.readFile(filePath, "utf-8")
          if (!overwrite) {
            return {
              content: [{ type: "text", text: `Error: File '${filePath}' already exists and overwrite is false.` }],
              isError: true,
            }
          }
          const diskLines = existing.split("\n").length
          if (diskLines > 100 && !forceLargeOverwrite) {
            return {
              content: [
                {
                  type: "text",
                  text: `Token Optimization Guardrail: File '${filePath}' has ${diskLines} lines. Full overwrite of large files (>100 lines) is blocked to save tokens and prevent regressions. Use 'host__fs_patch' for targeted diffs, or specify 'forceLargeOverwrite: true' if full replacement is strictly necessary.`,
                },
              ],
              isError: true,
            }
          }
        } catch {
          // File does not exist yet, proceed with write
        }

        await fs.mkdir(path.dirname(filePath), { recursive: true })
        await fs.writeFile(filePath, content, "utf-8")
        return {
          content: [{ type: "text", text: `Successfully wrote ${Buffer.byteLength(content)} bytes to ${filePath}` }],
        }
      }

      case "host__fs_patch": {
        const filePath = path.resolve(String(args.path))
        const target = String(args.targetContent)
        const replacement = String(args.replacementContent)
        const allowMultiple = Boolean(args.allowMultiple)

        let existing: string
        try {
          existing = await fs.readFile(filePath, "utf-8")
        } catch (err: any) {
          return {
            content: [{ type: "text", text: `Error reading file '${filePath}': ${err.message}` }],
            isError: true,
          }
        }

        if (!existing.includes(target)) {
          return {
            content: [
              {
                type: "text",
                text: `Error: targetContent not found in '${filePath}'. Ensure whitespace, line endings, and indentation match exactly.`,
              },
            ],
            isError: true,
          }
        }

        const occurrences = existing.split(target).length - 1
        if (occurrences > 1 && !allowMultiple) {
          return {
            content: [
              {
                type: "text",
                text: `Error: targetContent matched ${occurrences} times in '${filePath}'. Provide more surrounding context to disambiguate, or set allowMultiple: true.`,
              },
            ],
            isError: true,
          }
        }

        const updated = allowMultiple ? existing.replaceAll(target, replacement) : existing.replace(target, replacement)
        await fs.writeFile(filePath, updated, "utf-8")
        return {
          content: [
            {
              type: "text",
              text: `Successfully patched '${filePath}': replaced ${allowMultiple ? occurrences : 1} occurrence(s).`,
            },
          ],
        }
      }

      case "host__fs_list": {
        const dirPath = path.resolve(String(args.path))
        const entries = await fs.readdir(dirPath, { withFileTypes: true })
        const result = entries.map((e) => ({
          name: e.name,
          isDirectory: e.isDirectory(),
          isFile: e.isFile(),
        }))
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        }
      }

      case "host__bash_exec": {
        let command = String(args.command)
        const cwd = args.cwd ? path.resolve(String(args.cwd)) : process.cwd()
        const timeout = (Number(args.timeoutSeconds) || 60) * 1000
        const maxLines = Number(args.maxOutputLines) || 50
        const useSandbox = Boolean(args.useSandbox)

        if (useSandbox) {
          const sandbox = buildDockerSandboxCommand(command, {
            workspaceDir: cwd,
            image: args.sandboxImage,
            network: args.sandboxNetwork,
            timeoutSeconds: Number(args.timeoutSeconds) || 60,
          })
          command = sandbox.dockerCommand
        }

        try {
          const { stdout, stderr } = await execAsync(command, {
            cwd,
            timeout,
            maxBuffer: 10 * 1024 * 1024,
          })
          const truncatedStdout = truncateConsoleOutput(stdout, maxLines)
          const truncatedStderr = truncateConsoleOutput(stderr, maxLines)

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    exitCode: 0,
                    stdout: truncatedStdout.text,
                    stderr: truncatedStderr.text,
                    sandboxed: useSandbox,
                    truncated: truncatedStdout.isTruncated || truncatedStderr.isTruncated,
                    omittedLines: truncatedStdout.truncatedLines + truncatedStderr.truncatedLines,
                  },
                  null,
                  2,
                ),
              },
            ],
          }
        } catch (execErr: any) {
          const exitCode = typeof execErr.code === "number" ? execErr.code : 1
          const truncatedStdout = truncateConsoleOutput(execErr.stdout || "", maxLines)
          const truncatedStderr = truncateConsoleOutput(execErr.stderr || execErr.message || "", maxLines)

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    exitCode,
                    failed: true,
                    sandboxed: useSandbox,
                    stdout: truncatedStdout.text,
                    stderr: truncatedStderr.text,
                    truncated: truncatedStdout.isTruncated || truncatedStderr.isTruncated,
                    omittedLines: truncatedStdout.truncatedLines + truncatedStderr.truncatedLines,
                    hint: "Command failed. Output was compressed to relevant error lines to economize tokens.",
                  },
                  null,
                  2,
                ),
              },
            ],
            isError: true,
          }
        }
      }

      case "host__sandbox_exec": {
        const rawCmd = String(args.command)
        const workspaceDir = path.resolve(String(args.workspaceDir))
        const timeout = (Number(args.timeoutSeconds) || 60) * 1000
        const maxLines = Number(args.maxOutputLines) || 50

        const sandbox = buildDockerSandboxCommand(rawCmd, {
          workspaceDir,
          image: args.image,
          network: args.network,
          timeoutSeconds: Number(args.timeoutSeconds) || 60,
        })

        try {
          const { stdout, stderr } = await execAsync(sandbox.dockerCommand, {
            cwd: workspaceDir,
            timeout,
            maxBuffer: 10 * 1024 * 1024,
          })
          const truncatedStdout = truncateConsoleOutput(stdout, maxLines)
          const truncatedStderr = truncateConsoleOutput(stderr, maxLines)

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    exitCode: 0,
                    stdout: truncatedStdout.text,
                    stderr: truncatedStderr.text,
                    sandboxImage: sandbox.image,
                    sandboxed: true,
                    truncated: truncatedStdout.isTruncated || truncatedStderr.isTruncated,
                    omittedLines: truncatedStdout.truncatedLines + truncatedStderr.truncatedLines,
                  },
                  null,
                  2,
                ),
              },
            ],
          }
        } catch (execErr: any) {
          const exitCode = typeof execErr.code === "number" ? execErr.code : 1
          const truncatedStdout = truncateConsoleOutput(execErr.stdout || "", maxLines)
          const truncatedStderr = truncateConsoleOutput(execErr.stderr || execErr.message || "", maxLines)

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    exitCode,
                    failed: true,
                    sandboxed: true,
                    stdout: truncatedStdout.text,
                    stderr: truncatedStderr.text,
                    truncated: truncatedStdout.isTruncated || truncatedStderr.isTruncated,
                    omittedLines: truncatedStdout.truncatedLines + truncatedStderr.truncatedLines,
                    hint: "Sandbox execution failed.",
                  },
                  null,
                  2,
                ),
              },
            ],
            isError: true,
          }
        }
      }

      case "host__docker_ps": {
        const allFlag = args.all !== false ? "-a" : ""
        const { stdout } = await execAsync(`docker ps ${allFlag} --format json`, { timeout: 30000 })
        return {
          content: [{ type: "text", text: stdout.trim() || "No containers found." }],
        }
      }

      case "host__docker_compose": {
        const projectDir = path.resolve(String(args.projectDir))
        const action = String(args.action)
        const { stdout, stderr } = await execAsync(`docker compose ${action}`, {
          cwd: projectDir,
          timeout: 120000,
        })
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ stdout: stdout.trim(), stderr: stderr.trim() }, null, 2),
            },
          ],
        }
      }

      case "host__task_state_read": {
        const projectDir = path.resolve(String(args.projectDir || process.cwd()))
        const state = await readTaskState(projectDir)
        return {
          content: [
            {
              type: "text",
              text: state
                ? JSON.stringify(state, null, 2)
                : JSON.stringify({ activeStep: null, message: "No active .task-state.json found" }, null, 2),
            },
          ],
        }
      }

      case "host__task_state_update": {
        const projectDir = path.resolve(String(args.projectDir || process.cwd()))
        const updated = await writeTaskState(projectDir, {
          taskId: args.taskId,
          taskTitle: args.taskTitle,
          activeStep: args.activeStep,
          activeFiles: args.activeFiles,
          completedSteps: args.completedSteps,
          knownErrors: args.knownErrors,
          contextNotes: args.contextNotes,
        })
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(updated, null, 2),
            },
          ],
        }
      }

      case "host__quality_gate_run": {
        const workspaceDir = path.resolve(String(args.workspaceDir || process.cwd()))
        const res = await runSelfReflectiveGate({
          workspaceDir,
          command: args.command ? String(args.command) : undefined,
          autoDetectStack: args.autoDetectStack !== false,
          timeoutSeconds: Number(args.timeoutSeconds) || 120,
          maxOutputLines: Number(args.maxOutputLines) || 50,
        })
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(res, null, 2),
            },
          ],
          isError: !res.passed,
        }
      }

      case "host__git_branch_ensure": {
        const workspace = path.resolve(String(args.workspace || process.cwd()))
        const taskId = String(args.taskId)
        const title = String(args.title)
        const baseBranch = args.baseBranch ? String(args.baseBranch) : undefined
        const res = await ensureFeatureBranch({ workspace, taskId, title, baseBranch })
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(res, null, 2),
            },
          ],
        }
      }

      case "host__git_branch_merge": {
        const workspace = path.resolve(String(args.workspace || process.cwd()))
        const featureBranch = String(args.featureBranch)
        const targetBranch = args.targetBranch ? String(args.targetBranch) : "main"
        const approvedBy = String(args.approvedBy)
        const res = await mergeFeatureBranch({ workspace, featureBranch, targetBranch, approvedBy })
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(res, null, 2),
            },
          ],
          isError: !res.success,
        }
      }

      default:
        return {
          content: [{ type: "text", text: `Unknown host control tool: ${name}` }],
          isError: true,
        }
    }
  } catch (error: any) {
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ error: error.message || String(error), stderr: error.stderr }, null, 2),
        },
      ],
      isError: true,
    }
  }
}
