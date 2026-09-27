/**
 * Self-Reflective Quality Gate (Инвариант 4.2).
 *
 * Автоматический скрипт-барьер перед отправкой отчета воркера:
 * 1. Проверяет чистоту кода и тестов (make check && make test или авто-определенный стек).
 * 2. Категорически блокирует закрытие подзадачи при красных тестах (canFinalize: false).
 * 3. Формирует рефлексивную подсказку с анализом ошибки компилятора/теста для исправления.
 */

import { exec } from "node:child_process"
import { promises as fs } from "node:fs"
import * as path from "node:path"
import { promisify } from "node:util"
import { truncateConsoleOutput } from "./output-truncator.js"

const execAsync = promisify(exec)

export interface QualityGateOptions {
  workspaceDir: string
  command?: string
  autoDetectStack?: boolean
  timeoutSeconds?: number
  maxOutputLines?: number
}

export interface QualityGateResult {
  passed: boolean
  canFinalize: boolean
  command: string
  exitCode: number
  output: string
  truncated: boolean
  reflectionAdvice?: string
  durationMs: number
}

/**
 * Автоматически определяет команду верификации качества на основе структуры проекта.
 */
export async function detectQualityCommand(workspaceDir: string): Promise<string> {
  const dir = path.resolve(workspaceDir)

  // 1. Проверяем Makefile с таргетами test/check
  try {
    const makefilePath = path.join(dir, "Makefile")
    const content = await fs.readFile(makefilePath, "utf-8")
    if (content.includes("test:") || content.includes("check:")) {
      return "make check && make test"
    }
  } catch {
    // Makefile отсутствует
  }

  // 2. Node / TypeScript (package.json)
  try {
    const pkgPath = path.join(dir, "package.json")
    const raw = await fs.readFile(pkgPath, "utf-8")
    const pkg = JSON.parse(raw)
    const scripts = pkg.scripts || {}

    if (scripts.check && scripts.test) {
      return "pnpm check && pnpm test"
    }
    if (scripts.test) {
      return "pnpm test"
    }
  } catch {
    // package.json отсутствует
  }

  // 3. Python (pyproject.toml)
  try {
    const pyprojectPath = path.join(dir, "pyproject.toml")
    await fs.access(pyprojectPath)
    return "uv run pytest"
  } catch {
    // pyproject.toml отсутствует
  }

  // 4. Rust (Cargo.toml)
  try {
    const cargoPath = path.join(dir, "Cargo.toml")
    await fs.access(cargoPath)
    return "cargo test"
  } catch {
    // Cargo.toml отсутствует
  }

  // Fallback по умолчанию
  return "make check && make test"
}

/**
 * Запускает проверку качества и выносит вердикт о допустимости закрытия подзадачи.
 */
export async function runSelfReflectiveGate(
  options: QualityGateOptions,
  customExec?: typeof execAsync
): Promise<QualityGateResult> {
  const startedAt = Date.now()
  const workspaceDir = path.resolve(options.workspaceDir)
  const maxLines = options.maxOutputLines || 50
  const timeout = (options.timeoutSeconds || 120) * 1000
  const execFn = customExec || execAsync

  let cmd = options.command
  if (!cmd && options.autoDetectStack !== false) {
    cmd = await detectQualityCommand(workspaceDir)
  }
  if (!cmd) {
    cmd = "make check && make test"
  }

  try {
    const { stdout, stderr } = await execFn(cmd, {
      cwd: workspaceDir,
      timeout,
      maxBuffer: 10 * 1024 * 1024,
    })
    const output = (stdout + "\n" + stderr).trim()
    const truncated = truncateConsoleOutput(output, maxLines)

    return {
      passed: true,
      canFinalize: true,
      command: cmd,
      exitCode: 0,
      output: truncated.text,
      truncated: truncated.isTruncated,
      durationMs: Date.now() - startedAt,
    }
  } catch (err: any) {
    const exitCode = typeof err.code === "number" ? err.code : 1
    const rawOutput = (err.stdout || "") + "\n" + (err.stderr || err.message || "")
    const truncated = truncateConsoleOutput(rawOutput.trim(), maxLines)

    const reflectionAdvice = [
      `🚨 [QUALITY GATE FAILED] Команда проверки '${cmd}' завершилась с кодом ${exitCode}.`,
      "Категорически запрещено закрывать подзадачу (canFinalize: false) при красных тестах!",
      "Необходимо проанализировать приведенные выше ошибки компилятора/тестов,",
      "внести исправления точечным патчем и повторно запустить Quality Gate.",
    ].join("\n")

    return {
      passed: false,
      canFinalize: false,
      command: cmd,
      exitCode,
      output: truncated.text,
      truncated: truncated.isTruncated,
      reflectionAdvice,
      durationMs: Date.now() - startedAt,
    }
  }
}
