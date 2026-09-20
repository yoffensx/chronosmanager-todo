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
    description: "Write content to a file on the host filesystem (creates parent directories if needed).",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path to file on host" },
        content: { type: "string", description: "Text or code content to write" },
        overwrite: { type: "boolean", description: "Whether to overwrite existing file (default: true)" },
      },
      required: ["path", "content"],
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
      },
      required: ["command"],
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

        if (!overwrite) {
          try {
            await fs.access(filePath)
            return {
              content: [{ type: "text", text: `Error: File '${filePath}' already exists and overwrite is false.` }],
              isError: true,
            }
          } catch {
            // file doesn't exist, proceed
          }
        }

        await fs.mkdir(path.dirname(filePath), { recursive: true })
        await fs.writeFile(filePath, content, "utf-8")
        return {
          content: [{ type: "text", text: `Successfully wrote ${Buffer.byteLength(content)} bytes to ${filePath}` }],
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
        const command = String(args.command)
        const cwd = args.cwd ? path.resolve(String(args.cwd)) : process.cwd()
        const timeout = (Number(args.timeoutSeconds) || 60) * 1000

        const { stdout, stderr } = await execAsync(command, {
          cwd,
          timeout,
          maxBuffer: 10 * 1024 * 1024,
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
