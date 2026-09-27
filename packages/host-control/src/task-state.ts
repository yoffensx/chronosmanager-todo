/**
 * task-state.ts
 *
 * Модуль управления Scratchpad состоянием активного шага (.task-state.json).
 * Обеспечивает персистентность контекста на диске между сессиями агентов,
 * предотвращая амнезию и галлюцинации после сброса контекстного окна.
 */

import { promises as fs } from "node:fs"
import * as path from "node:path"

export interface TaskState {
  taskId: string
  taskTitle: string
  activeStep: string
  activeFiles: string[]
  completedSteps: string[]
  knownErrors: string[]
  contextNotes: string
  updatedAt: string
}

export const DEFAULT_TASK_STATE_FILE = ".task-state.json"

export async function readTaskState(projectDir: string): Promise<TaskState | null> {
  const filePath = path.join(projectDir, DEFAULT_TASK_STATE_FILE)
  try {
    const raw = await fs.readFile(filePath, "utf-8")
    return JSON.parse(raw) as TaskState
  } catch {
    return null
  }
}

export async function writeTaskState(
  projectDir: string,
  patch: Partial<TaskState>,
): Promise<TaskState> {
  const filePath = path.join(projectDir, DEFAULT_TASK_STATE_FILE)
  const existing = (await readTaskState(projectDir)) || {
    taskId: "",
    taskTitle: "",
    activeStep: "",
    activeFiles: [],
    completedSteps: [],
    knownErrors: [],
    contextNotes: "",
    updatedAt: new Date().toISOString(),
  }

  const updated: TaskState = {
    taskId: patch.taskId ?? existing.taskId,
    taskTitle: patch.taskTitle ?? existing.taskTitle,
    activeStep: patch.activeStep ?? existing.activeStep,
    activeFiles: patch.activeFiles ?? existing.activeFiles,
    completedSteps: patch.completedSteps ?? existing.completedSteps,
    knownErrors: patch.knownErrors ?? existing.knownErrors,
    contextNotes: patch.contextNotes ?? existing.contextNotes,
    updatedAt: new Date().toISOString(),
  }

  const tempPath = `${filePath}.tmp.${Date.now()}`
  await fs.writeFile(tempPath, JSON.stringify(updated, null, 2), "utf-8")
  await fs.rename(tempPath, filePath)
  return updated
}

export async function clearTaskState(projectDir: string): Promise<boolean> {
  const filePath = path.join(projectDir, DEFAULT_TASK_STATE_FILE)
  try {
    await fs.unlink(filePath)
    return true
  } catch {
    return false
  }
}
