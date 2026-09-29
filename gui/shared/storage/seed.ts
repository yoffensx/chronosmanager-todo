import type { StorageSnapshot } from "./types"
import type { Board, Column, ColumnKind, Label, Task } from "@/shared/lib/types"
import { uid } from "@/shared/lib/utils"
import { translate, getDefaultColumns } from "@/shared/lib/i18n"
import { getStoredLocale } from "@/shared/lib/theme"

/** Build a demo dataset used on first launch, localized to the current locale. */
export function buildSeed(): StorageSnapshot {
  const locale = getStoredLocale()
  const now = new Date()
  const iso = (offsetDays: number) => {
    const d = new Date(now)
    d.setDate(d.getDate() + offsetDays)
    d.setHours(12, 0, 0, 0)
    return d.toISOString()
  }

  const boardId = uid()
  const board: Board = {
    id: boardId,
    name: translate("seedBoardName", locale),
    color: "#ff6b1a",
    position: 0,
    createdAt: now.toISOString(),
    groupName: null,
    archivedAt: null,
  }

  // Колонки демо-доски — по kind, не по позиции: getDefaultColumns возвращает
  // пять канонических колонок (todo/ready/in_progress/blocked/done, ADR-0006).
  const byKind = Object.fromEntries(
    getDefaultColumns().map((c) => [c.kind, c]),
  ) as Record<ColumnKind, { name: string; kind: ColumnKind }>
  const mkCol = (kind: ColumnKind, position: number): Column => ({
    id: uid(),
    boardId,
    name: byKind[kind].name,
    kind,
    position,
  })
  const todo = mkCol("todo", 0)
  const ready = mkCol("ready", 1)
  const doing = mkCol("in_progress", 2)
  const blocked = mkCol("blocked", 3)
  const done = mkCol("done", 4)

  const labels: Label[] = [
    { id: uid(), name: translate("seedLabelDesign", locale), color: "#a78bfa" },
    { id: uid(), name: translate("seedLabelDev", locale), color: "#4c9aff" },
    { id: uid(), name: translate("seedLabelUrgent", locale), color: "#e5484d" },
  ]

  const mkTask = (
    columnId: string,
    position: number,
    data: Partial<Task> & { title: string },
  ): Task => ({
    id: uid(),
    columnId,
    boardId,
    title: data.title,
    description: data.description ?? "",
    priority: data.priority ?? "medium",
    dueDate: data.dueDate ?? null,
    hasDueTime: data.hasDueTime ?? false,
    dueEnd: data.dueEnd ?? null,
    recurrence: data.recurrence ?? "none",
    recurrenceDays: data.recurrenceDays ?? [],
    recurrenceInterval: data.recurrenceInterval ?? 1,
    recurrenceEnd: data.recurrenceEnd ?? null,
    recurrenceCount: data.recurrenceCount ?? null,
    position,
    createdAt: now.toISOString(),
    completedAt: data.completedAt ?? null,
    archivedAt: null,
    deletedAt: null,
    focusSeconds: 0,
    labelIds: data.labelIds ?? [],
    subtasks: data.subtasks ?? [],
  })

  const tasks: Task[] = [
    mkTask(todo.id, 0, {
      title: translate("seedTask1Title", locale),
      description: translate("seedTask1Desc", locale),
      priority: "high",
      dueDate: iso(1),
      labelIds: [labels[0].id],
      subtasks: [
        { id: uid(), taskId: "", title: translate("seedSub1", locale), done: true, position: 0, dueDate: null },
        { id: uid(), taskId: "", title: translate("seedSub2", locale), done: false, position: 1, dueDate: null },
      ],
    }),
    mkTask(todo.id, 1, {
      title: translate("seedTask2Title", locale),
      priority: "low",
      labelIds: [labels[0].id],
    }),
    mkTask(doing.id, 0, {
      title: translate("seedTask3Title", locale),
      description: translate("seedTask3Desc", locale),
      priority: "high",
      dueDate: iso(3),
      labelIds: [labels[1].id, labels[2].id],
    }),
    mkTask(done.id, 0, {
      title: translate("seedTask4Title", locale),
      priority: "medium",
      labelIds: [labels[1].id],
      completedAt: now.toISOString(),
    }),
  ]

  // fix subtask.taskId references
  for (const t of tasks) {
    for (const s of t.subtasks) s.taskId = t.id
  }

  return {
    boards: [board],
    columns: [todo, doing, blocked, done],
    tasks,
    labels,
    calendars: [],
    events: [],
    templates: [],
  }
}
