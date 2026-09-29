import type { Label, Subtask, Task } from "@/shared/lib/types"
import { isActiveTask } from "@/shared/lib/types"
import { DONE_KEEP_VISIBLE, staleDoneTaskIds } from "@/shared/lib/archive"
import { findMoveBlock } from "@/shared/lib/move-guards"
import { uid } from "@/shared/lib/utils"
import { translate } from "@/shared/lib/i18n"
import { getStoredLocale } from "@/shared/lib/theme"
import { guard, reportError } from "@/shared/lib/errors"
import { computeNextDue } from "@/shared/lib/recurrence"
import type { PersistFn } from "./persist"
import type { MoveSourceState, Slice, StoreGet, StoreSet } from "./types"

/**
 * Продолжить рекуррентную цепочку: создать следующее появление задачи в
 * fromColumnId (для автозавершения перетаскиванием цепочка продолжается в
 * колонке-источнике, а не в Done). Ничего не делает для не-рекуррентных задач.
 */
function spawnNextRecurrence(
  task: Task,
  fromColumnId: string,
  get: StoreGet,
  set: StoreSet,
): void {
  const next = computeNextDue(task)
  if (!next) return
  const s = get().storage!
  let nextEnd: string | null = null
  if (task.dueEnd && task.dueDate) {
    const deltaMs = next.getTime() - new Date(task.dueDate).getTime()
    nextEnd = new Date(new Date(task.dueEnd).getTime() + deltaMs).toISOString()
  }
  const nextCount = task.recurrenceCount != null ? task.recurrenceCount - 1 : null
  const position = get().tasks.filter((t) => t.columnId === fromColumnId).length
  guard(
    () =>
      s
        .createTask({
          columnId: fromColumnId,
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
              activeTasks: tasks.filter(isActiveTask),
            }
          })
        }),
    { message: translate("errCreateRecurring", getStoredLocale()) },
  )
}

/**
 * Авто-архив: завершённые задачи в done-kind колонках сверх последних
 * DONE_KEEP_VISIBLE на доску получают archivedAt (окно по completedAt,
 * новейшие остаются). Модульная функция, а не вызов действия из get(): харнес
 * тестов собирает стор без действий — так же, как spawnNextRecurrence.
 * Восстановление — через страницу «Архив»; в undo-историю не попадает
 * (действие в SKIP_ACTIONS, вложенные вызовы сливаются с родительским действием).
 */
function sweepAutoArchive(get: StoreGet, set: StoreSet, persist: PersistFn): void {
  const ids = staleDoneTaskIds(get().tasks, get().columns, DONE_KEEP_VISIBLE)
  if (ids.length === 0) return
  const archivedAt = new Date().toISOString()
  set((prev) => {
    const stale = new Set(ids)
    const tasks = prev.tasks.map((t) =>
      stale.has(t.id) && !t.archivedAt ? { ...t, archivedAt } : t,
    )
    return {
      tasks,
      activeTasks: tasks.filter(isActiveTask),
    }
  })
  const s = get().storage!
  persist(() => Promise.all(ids.map((id) => s.updateTask(id, { archivedAt }))))
}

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
  | "autoArchiveStaleDone"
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
          activeTasks: tasks.filter(isActiveTask),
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
          activeTasks: tasks.filter(isActiveTask),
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
          activeTasks: tasks.filter(isActiveTask),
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
          activeTasks: tasks.filter(isActiveTask),
        }
      })
      const s = get().storage!
      persist(() => s.updateTask(id, { completedAt }))

      if (completedAt && task) spawnNextRecurrence(task, task.columnId, get, set)

      // Завершение могло раздуть Done сверх окна видимости — свип сразу.
      sweepAutoArchive(get, set, persist)
    },
    deleteTask: (id) => {
      const deletedAt = new Date().toISOString()
      set((prev) => {
        const tasks = prev.tasks.map((t) => (t.id === id ? { ...t, deletedAt } : t))
        return {
          tasks,
          activeTasks: tasks.filter(isActiveTask),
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
          activeTasks: tasks.filter(isActiveTask),
        }
      })
      const s = get().storage!
      persist(() => s.updateTask(id, { archivedAt }))
    },
    /**
     * Действие-обёртка для внешних вызовов (App: свип на старте и по таймеру);
     * внутри слайса завершения зовут sweepAutoArchive напрямую.
     */
    autoArchiveStaleDone: () => sweepAutoArchive(get, set, persist),
    restoreTask: (id) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) =>
          t.id === id ? { ...t, archivedAt: null, deletedAt: null } : t,
        )
        return {
          tasks,
          activeTasks: tasks.filter(isActiveTask),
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
          activeTasks: tasks.filter(isActiveTask),
        }
      })
      const s = get().storage!
      persist(() => s.deleteTask(id))
    },
    moveTasks: (updated, sourceState) => {
      const currentTasks = get().tasks
      const currentColumns = get().columns

      // Источник переноса: снимок на старте drag (drag-превью уже успевает
      // поменять columnId в сторе до drop) либо живое состояние (bulk-move
      // и другие вызовы без превью).
      const sourceOf = (id: string): Pick<Task, "columnId" | "completedAt"> | null => {
        const snap = sourceState?.get(id)
        if (snap) return snap
        return currentTasks.find((ot) => ot.id === id) ?? null
      }
      const kindOf = (columnId: string) =>
        currentColumns.find((c) => c.id === columnId)?.kind

      // kind-роли колонок (ADR-0006) управляют фактом завершённости при смене
      // колонки: вход в done завершает задачу, выход из done переоткрывает.
      // Реордер внутри колонки и колонки без ролей факты не трогают.
      const now = new Date().toISOString()
      const completedNow: { task: Task; fromColumnId: string }[] = []
      const patched = updated.map((t) => {
        const src = sourceOf(t.id)
        if (!src || src.columnId === t.columnId) return t
        if (kindOf(t.columnId) === "done" && !t.completedAt) {
          const completed = { ...t, completedAt: now }
          completedNow.push({ task: completed, fromColumnId: src.columnId })
          return completed
        }
        if (kindOf(t.columnId) !== "done" && kindOf(src.columnId) === "done" && t.completedAt) {
          return { ...t, completedAt: null }
        }
        return t
      })

      let movedTask: Task | null = null
      for (const t of patched) {
        const src = sourceOf(t.id)
        if (src && src.columnId !== t.columnId) {
          movedTask = t
          break
        }
      }

      if (movedTask) {
        // Единое правило перемещения (зависимости-блокеры + WIP-лимит).
        const destColumn = currentColumns.find((c) => c.id === movedTask!.columnId)
        const block = findMoveBlock(movedTask, destColumn, currentTasks)
        if (block === "dependencyBlocked") {
          reportError(translate("taskDependencyBlocked", getStoredLocale()))
          return
        }
        if (block === "wipLimit") {
          reportError(translate("wipLimitBlockedMsg", getStoredLocale()))
          return
        }
      }

      const byId = new Map(patched.map((t) => [t.id, t]))
      set((prev) => {
        const tasks = prev.tasks.map((t) => byId.get(t.id) ?? t)
        return {
          tasks,
          activeTasks: tasks.filter(isActiveTask),
        }
      })
      const s = get().storage!
      persist(() => s.saveTaskPositions(patched))

      // completed_at не входит в saveTaskPositions — изменившийся факт
      // завершённости пишется отдельно.
      for (const t of patched) {
        const before = sourceOf(t.id)?.completedAt ?? null
        if ((t.completedAt ?? null) !== (before ?? null)) {
          persist(() => s.updateTask(t.id, { completedAt: t.completedAt ?? null }))
        }
      }

      // Рекуррентные цепочки продолжаются и при автозавершении переносом.
      for (const { task, fromColumnId } of completedNow) {
        spawnNextRecurrence(task, fromColumnId, get, set)
      }

      // Завершение могло раздуть Done сверх окна видимости — свип сразу.
      sweepAutoArchive(get, set, persist)
    },
    moveTasksLocally: (updated) => {
      const byId = new Map(updated.map((t) => [t.id, t]))
      set((prev) => {
        const tasks = prev.tasks.map((t) => byId.get(t.id) ?? t)
        return {
          tasks,
          activeTasks: tasks.filter(isActiveTask),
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
          activeTasks: tasks.filter(isActiveTask),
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
          activeTasks: tasks.filter(isActiveTask),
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
          activeTasks: tasks.filter(isActiveTask),
        }
      })
      const s = get().storage!
      persist(() => s.createSubtask(subtask))
    },
    toggleSubtask: (subtaskId, done) => {
      set((prev) => {
        const owner = prev.tasks.find((t) => t.subtasks.some((st) => st.id === subtaskId))
        if (!owner) return prev
        // Клонируется только задача-владелец: безусловный map по всем задачам
        // здесь ломал memo всех карточек и аллоцировал n объектов на один чекбокс.
        const tasks = prev.tasks.map((t) =>
          t.id === owner.id
            ? { ...t, subtasks: t.subtasks.map((st) => (st.id === subtaskId ? { ...st, done } : st)) }
            : t,
        )
        return {
          tasks,
          activeTasks: tasks.filter(isActiveTask),
        }
      })
      const s = get().storage!
      persist(() => s.updateSubtask(subtaskId, { done }))
    },
    updateSubtaskTitle: (subtaskId, title) => {
      set((prev) => {
        const owner = prev.tasks.find((t) => t.subtasks.some((st) => st.id === subtaskId))
        if (!owner) return prev
        const tasks = prev.tasks.map((t) =>
          t.id === owner.id
            ? { ...t, subtasks: t.subtasks.map((st) => (st.id === subtaskId ? { ...st, title } : st)) }
            : t,
        )
        return {
          tasks,
          activeTasks: tasks.filter(isActiveTask),
        }
      })
      const s = get().storage!
      persist(() => s.updateSubtask(subtaskId, { title }))
    },
    setSubtaskDueDate: (subtaskId, dueDate) => {
      set((prev) => {
        const owner = prev.tasks.find((t) => t.subtasks.some((st) => st.id === subtaskId))
        if (!owner) return prev
        const tasks = prev.tasks.map((t) =>
          t.id === owner.id
            ? { ...t, subtasks: t.subtasks.map((st) => (st.id === subtaskId ? { ...st, dueDate } : st)) }
            : t,
        )
        return {
          tasks,
          activeTasks: tasks.filter(isActiveTask),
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
          activeTasks: tasks.filter(isActiveTask),
        }
      })
      const s = get().storage!
      persist(() =>
        s.saveSubtaskPositions
          ? // Один батч/транзакция вместо N последовательных updateSubtask.
            s.saveSubtaskPositions(orderedIds.map((id, i) => ({ id, position: i })))
          : Promise.all(orderedIds.map((id, i) => s.updateSubtask(id, { position: i }))),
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
          activeTasks: tasks.filter(isActiveTask),
        }
      })
      persist(() => s.deleteSubtask(subtaskId))
    },
    deleteSubtask: (subtaskId) => {
      set((prev) => {
        const owner = prev.tasks.find((t) => t.subtasks.some((st) => st.id === subtaskId))
        if (!owner) return prev
        const tasks = prev.tasks.map((t) =>
          t.id === owner.id
            ? { ...t, subtasks: t.subtasks.filter((st) => st.id !== subtaskId) }
            : t,
        )
        return {
          tasks,
          activeTasks: tasks.filter(isActiveTask),
        }
      })
      const s = get().storage!
      persist(() => s.deleteSubtask(subtaskId))
    },
  }
}
