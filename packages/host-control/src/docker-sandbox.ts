/**
 * Docker Sandbox Execution Engine for Ephemeral Task Workers (Инвариант 4.1).
 *
 * Переводит исполнение консольных команд воркера и сборки в изолированные
 * легковесные контейнеры с монтированием рабочей директории.
 * Защищает хостовую ОС от деструктивных действий (rm -rf, повреждение системных файлов).
 */

import * as path from "node:path"

export interface DockerSandboxOptions {
  workspaceDir: string
  image?: string
  network?: "none" | "bridge" | "host"
  readOnlyRoot?: boolean
  memoryLimit?: string
  cpuLimit?: string
  env?: Record<string, string>
  timeoutSeconds?: number
}

export interface SandboxCommandBuild {
  dockerCommand: string
  normalizedWorkspace: string
  image: string
}

export const DEFAULT_SANDBOX_IMAGE = "node:20-alpine"

/**
 * Нормализует путь хоста для Docker volume mount (включая Windows path -> Docker POSIX path).
 */
export function normalizeMountPath(hostPath: string): string {
  if (hostPath.startsWith("/")) {
    return hostPath
  }
  const resolved = path.resolve(hostPath)
  if (/^[a-zA-Z]:[\\/]/.test(resolved)) {
    const driveLetter = resolved[0].toLowerCase()
    const rest = resolved.slice(2).replace(/\\/g, "/")
    return `/${driveLetter}${rest.startsWith("/") ? "" : "/"}${rest}`
  }
  return resolved.replace(/\\/g, "/")
}

/**
 * Формирует аргументы и команду docker run для безопасного запуска в песочнице.
 */
export function buildDockerSandboxCommand(
  rawCommand: string,
  options: DockerSandboxOptions
): SandboxCommandBuild {
  const image = options.image || DEFAULT_SANDBOX_IMAGE
  const mountPath = normalizeMountPath(options.workspaceDir)
  const network = options.network || "none"
  const memLimit = options.memoryLimit ? `--memory=${options.memoryLimit}` : "--memory=1g"
  const cpuLimit = options.cpuLimit ? `--cpus=${options.cpuLimit}` : "--cpus=2.0"
  const readOnly = options.readOnlyRoot ? "--read-only" : ""

  const envFlags: string[] = []
  if (options.env) {
    for (const [k, v] of Object.entries(options.env)) {
      envFlags.push(`-e ${k}=${JSON.stringify(v)}`)
    }
  }

  // Экранирование команды для sh -c
  const escapedCmd = rawCommand.replace(/"/g, '\\"')

  const parts = [
    "docker run --rm",
    `-v "${mountPath}:/workspace"`,
    "-w /workspace",
    `--net=${network}`,
    memLimit,
    cpuLimit,
    readOnly,
    ...envFlags,
    image,
    `sh -c "${escapedCmd}"`,
  ].filter(Boolean)

  return {
    dockerCommand: parts.join(" "),
    normalizedWorkspace: mountPath,
    image,
  }
}
