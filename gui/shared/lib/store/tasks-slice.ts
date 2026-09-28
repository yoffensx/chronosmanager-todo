import type { Label, Subtask, Task } from "@/shared/lib/types"
import { uid } from "@/shared/lib/utils"
import { translate } from "@/shared/lib/i18n"
import { getStoredLocale } from "@/shared/lib/theme"
import { guard, reportError } from "@/shared/lib/errors"
import { computeNextDue } from "@/shared/lib/recurrence"
import type { PersistFn } from "./persist"
import type { Slice, StoreGet, StoreSet } from "./types"

export function createTasksSlice(
  set: StoreSet,
  get: StoreGet,
  persist: PersistFn,
): Slice<
  | "addTask"
  | "addFocusTime"
  | "updateTask"
  | "toggleTaskComplete"
  | "deleteTask"
  | "archiveTask"
  | "restoreTask"
  | "purgeTask"
  | "moveTasks"
  | "moveTasksLocally"
  | "createLabel"
  | "deleteLabel"
  | "setTaskLabels"
  | "addSubtask"
  | "toggleSubtask"
  | "updateSubtaskTitle"
  | "setSubtaskDueDate"
  | "reorderSubtasks"
  | "promoteSubtask"
  | "deleteSubtask"
> {
  return {
    // tasks
    addTask: async ({ columnId, boardId, title, priority, dueDate, hasDueTime, recurrence, dependencyIds }) => {
      const position = get().tasks.filter((t) => t.columnId === columnId).length
      const s = get().storage!
      const task = await s.createTask({
        columnId,
        boardId,
        title,
        priority,
        dueDate,
        hasDueTime,
        recurrence,
        position,
        dependencyIds,
      })
      set((prev) => {
        const tasks = [...prev.tasks, task]
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
    },
    addFocusTime: (id, seconds) => {
      const task = get().tasks.find((t) => t.id === id)
      if (!task || seconds <= 0) return
      const focusSeconds = task.focusSeconds + seconds
      set((prev) => {
        const tasks = prev.tasks.map((t) => (t.id === id ? { ...t, focusSeconds } : t))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateTask(id, { focusSeconds }))
    },
    updateTask: (id, patch) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateTask(id, patch))
    },
    toggleTaskComplete: (id) => {
      const task = get().tasks.find((t) => t.id === id)
      if (!task) return
      const completedAt = task.completedAt ? null : new Date().toISOString()
      if (completedAt) {
        const blockers = (task.dependencyIds ?? []).map(depId => get().tasks.find(t => t.id === depId)).filter(t => t && !t.completedAt)
        if (blockers.length > 0) {
          reportError(translate("taskDependencyBlocked", getStoredLocale()))
          return
        }
      }
      set((prev) => {
        const tasks = prev.tasks.map((t) => (t.id === id ? { ...t, completedAt } : t))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateTask(id, { completedAt }))

      const next = completedAt && task ? computeNextDue(task) : null
      if (completedAt && task && next) {
        let nextEnd: string | null = null
        if (task.dueEnd && task.dueDate) {
          const deltaMs = next.getTime() - new Date(task.dueDate).getTime()
          nextEnd = new Date(new Date(task.dueEnd).getTime() + deltaMs).toISOString()
        }
        const nextCount = task.recurrenceCount != null ? task.recurrenceCount - 1 : null
        const position = get().tasks.filter((t) => t.columnId === task.columnId).length
        guard(
          () =>
            s
              .createTask({
                columnId: task.columnId,
                boardId: task.boardId,
                title: task.title,
                description: task.description,
                priority: task.priority,
                dueDate: next.toISOString(),
                hasDueTime: task.hasDueTime,
                dueEnd: nextEnd,
                recurrence: task.recurrence,
                recurrenceDays: task.recurrenceDays,
                recurrenceInterval: task.recurrenceInterval,
                recurrenceEnd: task.recurrenceEnd,
                recurrenceCount: nextCount,
                position,
              })
              .then(async (created) => {
                if (task.labelIds.length > 0) {
                  await s.setTaskLabels(created.id, task.labelIds)
                  created = { ...created, labelIds: [...task.labelIds] }
                }
                set((prev) => {
                  const tasks = [...prev.tasks, created]
                  return {
                    tasks,
                    activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
                  }
                })
              }),
          { message: translate("errCreateRecurring", getStoredLocale()) },
        )
      }
    },
    deleteTask: (id) => {
      const deletedAt = new Date().toISOString()
      set((prev) => {
        const tasks = prev.tasks.map((t) => (t.id === id ? { ...t, deletedAt } : t))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateTask(id, { deletedAt }))
    },
    archiveTask: (id) => {
      const archivedAt = new Date().toISOString()
      set((prev) => {
        const tasks = prev.tasks.map((t) => (t.id === id ? { ...t, archivedAt } : t))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateTask(id, { archivedAt }))
    },
    restoreTask: (id) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) =>
          t.id === id ? { ...t, archivedAt: null, deletedAt: null } : t,
        )
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateTask(id, { archivedAt: null, deletedAt: null }))
    },
    purgeTask: (id) => {
      set((prev) => {
        const tasks = prev.tasks.filter((t) => t.id !== id)
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.deleteTask(id))
    },
    moveTasks: (updated) => {
      const currentTasks = get().tasks
      const currentColumns = get().columns
      let movedTask: Task | null = null

      for (const t of updated) {
        const oldTask = currentTasks.find(ot => ot.id === t.id)
        if (oldTask && oldTask.columnId !== t.columnId) {
          movedTask = t
          break
        }
      }

      if (movedTask) {
        // Enforce blocker check
        const blockers = (movedTask.dependencyIds ?? []).map(depId => currentTasks.find(ct => ct.id === depId)).filter(ct => ct && !ct.completedAt)
        if (blockers.length > 0) {
          reportError(translate("taskDependencyBlocked", getStoredLocale()))
          return
        }

        // Enforce WIP limit check
        const destColumn = currentColumns.find((c) => c.id === movedTask!.columnId)
        if (destColumn && destColumn.wipLimit != null) {
          const count = currentTasks.filter(ct => ct.columnId === destColumn.id && ct.id !== movedTask!.id && !ct.archivedAt && !ct.deletedAt).length
          if (count >= destColumn.wipLimit) {
            reportError(translate("wipLimitBlockedMsg", getStoredLocale()))
            return
          }
        }
      }

      const byId = new Map(updated.map((t) => [t.id, t]))
      set((prev) => {
        const tasks = prev.tasks.map((t) => byId.get(t.id) ?? t)
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.saveTaskPositions(updated))
    },
    moveTasksLocally: (updated) => {
      const byId = new Map(updated.map((t) => [t.id, t]))
      set((prev) => {
        const tasks = prev.tasks.map((t) => byId.get(t.id) ?? t)
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
    },

    // labels
    createLabel: async (name, color) => {
      const label: Label = { id: uid(), name, color }
      set((prev) => ({ labels: [...prev.labels, label] }))
      const s = get().storage!
      await s.createLabel(label)
      return label.id
    },
    deleteLabel: (id) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) => ({
          ...t,
          labelIds: t.labelIds.filter((lid) => lid !== id),
        }))
        return {
          labels: prev.labels.filter((l) => l.id !== id),
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.deleteLabel(id))
    },
    setTaskLabels: (taskId, labelIds) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) =>
          t.id === taskId ? { ...t, labelIds: [...labelIds] } : t,
        )
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.setTaskLabels(taskId, labelIds))
    },

    // subtasks
    addSubtask: (taskId, title) => {
      const task = get().tasks.find((t) => t.id === taskId)
      const position = task ? task.subtasks.length : 0
      const subtask: Subtask = {
        id: uid(),
        taskId,
        title,
        done: false,
        position,
        dueDate: null,
      }
      set((prev) => {
        const tasks = prev.tasks.map((t) =>
          t.id === taskId ? { ...t, subtasks: [...t.subtasks, subtask] } : t,
        )
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.createSubtask(subtask))
    },
    toggleSubtask: (subtaskId, done) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) => ({
          ...t,
          subtasks: t.subtasks.map((st) =>
            st.id === subtaskId ? { ...st, done } : st,
          ),
        }))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateSubtask(subtaskId, { done }))
    },
    updateSubtaskTitle: (subtaskId, title) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) => ({
          ...t,
          subtasks: t.subtasks.map((st) =>
            st.id === subtaskId ? { ...st, title } : st,
          ),
        }))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateSubtask(subtaskId, { title }))
    },
    setSubtaskDueDate: (subtaskId, dueDate) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) => ({
          ...t,
          subtasks: t.subtasks.map((st) =>
            st.id === subtaskId ? { ...st, dueDate } : st,
          ),
        }))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateSubtask(subtaskId, { dueDate }))
    },
    reorderSubtasks: (taskId, orderedIds) => {
      const posById = new Map(orderedIds.map((id, i) => [id, i]))
      set((prev) => {
        const tasks = prev.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                subtasks: t.subtasks
                  .map((st) => ({
                    ...st,
                    position: posById.get(st.id) ?? st.position,
                  }))
                  .sort((a, b) => a.position - b.position),
              }
            : t,
        )
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() =>
        Promise.all(orderedIds.map((id, i) => s.updateSubtask(id, { position: i }))),
      )
    },
    promoteSubtask: async (subtaskId) => {
      const parent = get().tasks.find((t) =>
        t.subtasks.some((st) => st.id === subtaskId),
      )
      const subtask = parent?.subtasks.find((st) => st.id === subtaskId)
      if (!parent || !subtask) return

      const position = get().tasks.filter((t) => t.columnId === parent.columnId).length
      const s = get().storage!
      const created = await s.createTask({
        columnId: parent.columnId,
        boardId: parent.boardId,
        title: subtask.title,
        dueDate: subtask.dueDate,
        position,
      })
      set((prev) => {
        const tasks = [
          ...prev.tasks.map((t) =>
            t.id === parent.id
              ? { ...t, subtasks: t.subtasks.filter((st) => st.id !== subtaskId) }
              : t,
          ),
          created,
        ]
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      persist(() => s.deleteSubtask(subtaskId))
    },
    deleteSubtask: (subtaskId) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) => ({
          ...t,
          subtasks: t.subtasks.filter((st) => st.id !== subtaskId),
        }))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.deleteSubtask(subtaskId))
    },
  }
}
