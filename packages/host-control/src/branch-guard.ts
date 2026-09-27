/**
 * Git Branch Guard & Feature Branch Isolation (Инвариант 1.1).
 *
 * Обеспечивает изоляцию правок планов и задач в выделенных feature-ветках:
 * 1. Автоматическое создание и переключение на ветку `feat/<taskId>-<slug>`.
 * 2. Защитный барьер от случайных прямых коммитов в `main`/`master`.
 * 3. Контролируемое слияние в целевую ветку ТОЛЬКО при наличии явного согласования (approvedBy).
 */

import { exec } from "node:child_process"
import * as path from "node:path"
import { promisify } from "node:util"

const execAsync = promisify(exec)

export const PROTECTED_BRANCHES = ["main", "master", "prod", "production"]

export interface FeatureBranchOptions {
  workspace: string
  taskId: string
  title: string
  baseBranch?: string
}

export interface FeatureBranchResult {
  branchName: string
  baseBranch: string
  created: boolean
}

export interface MergeBranchOptions {
  workspace: string
  featureBranch: string
  targetBranch?: string
  approvedBy: string
}

export interface MergeBranchResult {
  success: boolean
  mergeCommit?: string
  targetBranch: string
  featureBranch: string
  error?: string
}

/**
 * Генерирует чистое имя ветки из ID и заголовка задачи.
 */
export function sanitizeBranchName(taskId: string, title: string): string {
  const shortId = taskId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8) || "task"
  const slug = title
    .toLowerCase()
    .replace(/[\[\]()]/g, "")
    .replace(/[^a-zA-Z0-9а-яА-ЯёЁ]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30)
    .replace(/-+$/, "")

  return `feat/${shortId}-${slug || "work"}`
}

/**
 * Получает текущую активную ветку Git в репозитории.
 */
export async function getCurrentBranch(
  workspace: string,
  customExec?: typeof execAsync
): Promise<string> {
  const execFn = customExec || execAsync
  const dir = path.resolve(workspace)
  const { stdout } = await execFn("git rev-parse --abbrev-ref HEAD", { cwd: dir })
  return stdout.trim()
}

/**
 * Гарантирует, что работа над задачей ведется в выделенной feature-ветке.
 */
export async function ensureFeatureBranch(
  options: FeatureBranchOptions,
  customExec?: typeof execAsync
): Promise<FeatureBranchResult> {
  const execFn = customExec || execAsync
  const dir = path.resolve(options.workspace)
  const current = await getCurrentBranch(dir, execFn)
  const targetBranchName = sanitizeBranchName(options.taskId, options.title)

  if (current === targetBranchName) {
    return {
      branchName: targetBranchName,
      baseBranch: options.baseBranch || current,
      created: false,
    }
  }

  // Проверяем, существует ли уже такая ветка
  let branchExists = false
  try {
    await execFn(`git show-ref --verify --quiet refs/heads/${targetBranchName}`, { cwd: dir })
    branchExists = true
  } catch {
    branchExists = false
  }

  if (branchExists) {
    await execFn(`git checkout ${targetBranchName}`, { cwd: dir })
    return {
      branchName: targetBranchName,
      baseBranch: current,
      created: false,
    }
  }

  // Создаем новую ветку от текущего состояния
  await execFn(`git checkout -b ${targetBranchName}`, { cwd: dir })
  return {
    branchName: targetBranchName,
    baseBranch: current,
    created: true,
  }
}

/**
 * Проверяет, заблокирован ли прямой коммит в защищенную ветку (main/master).
 */
export async function preventMainDirectCommit(
  workspace: string,
  activeTaskId?: string,
  customExec?: typeof execAsync
): Promise<{ blocked: boolean; currentBranch: string; reason?: string }> {
  const currentBranch = await getCurrentBranch(workspace, customExec)
  const isProtected = PROTECTED_BRANCHES.includes(currentBranch.toLowerCase())

  if (isProtected && activeTaskId) {
    return {
      blocked: true,
      currentBranch,
      reason: `[Branch Guard] Прямые коммиты в защищенную ветку '${currentBranch}' запрещены во время выполнения плана (Задача: ${activeTaskId}). Все изменения должны изолироваться в feature-ветке.`,
    }
  }

  return {
    blocked: false,
    currentBranch,
  }
}

/**
 * Выполняет безопасное слияние feature-ветки в целевую ветку с фиксацией аппрува.
 */
export async function mergeFeatureBranch(
  options: MergeBranchOptions,
  customExec?: typeof execAsync
): Promise<MergeBranchResult> {
  const execFn = customExec || execAsync
  const dir = path.resolve(options.workspace)
  const target = options.targetBranch || "main"

  try {
    // 1. Переключаемся на целевую ветку
    await execFn(`git checkout ${target}`, { cwd: dir })

    // 2. Выполняем слияние без fast-forward для сохранения истории задачи
    const mergeMsg = `merge(plan): merge '${options.featureBranch}' into '${target}' [approved-by: ${options.approvedBy}]`
    await execFn(`git merge --no-ff "${options.featureBranch}" -m "${mergeMsg}"`, { cwd: dir })

    // 3. Получаем хэш коммита слияния
    const { stdout: hash } = await execFn("git rev-parse HEAD", { cwd: dir })

    return {
      success: true,
      mergeCommit: hash.trim(),
      targetBranch: target,
      featureBranch: options.featureBranch,
    }
  } catch (err: any) {
    return {
      success: false,
      targetBranch: target,
      featureBranch: options.featureBranch,
      error: `Ошибка слияния ветки '${options.featureBranch}' в '${target}': ${err.message || String(err)}`,
    }
  }
}
