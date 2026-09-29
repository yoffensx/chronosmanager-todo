/**
 * Обёртка действий стор-слайсов для автоматического undo.
 *
 * Каждое действие слайса перед выполнением снимает снапшот данных, а после
 * завершения (у асинхронных — после разрешения промиса) фиксирует его в
 * истории, если состояние действительно изменилось. Транзиентные и
 * высокочастотные действия (перетаскивание, помодоро-таймер, экспорт) в
 * историю не попадают — см. SKIP_ACTIONS.
 */
import { isActiveTask } from "@/shared/lib/types"
import type { TranslationKey } from "@/shared/lib/i18n"
import {
  commitUndoEntry,
  isUndoBatched,
  type UndoDataSnapshot,
  type UndoEntry,
} from "@/shared/lib/undo-history"

/** Подписи действий для тостов undo/redo (семейства, а не конкретные действия). */
const LABEL_BY_ACTION: Partial<Record<string, TranslationKey>> = {
  // tasks
  addTask: "actAddTask",
  createTaskFromTemplate: "actAddTask",
  promoteSubtask: "actAddTask",
  updateTask: "actUpdateTask",
  toggleTaskComplete: "actCompleteTask",
  deleteTask: "actDeleteTask",
  purgeTask: "actDeleteTask",
  archiveTask: "actArchiveTask",
  restoreTask: "actRestoreTask",
  moveTasks: "actMoveTasks",
  createLabel: "actLabels",
  deleteLabel: "actLabels",
  setTaskLabels: "actLabels",
  addSubtask: "actSubtasks",
  toggleSubtask: "actSubtasks",
  updateSubtaskTitle: "actSubtasks",
  setSubtaskDueDate: "actSubtasks",
  reorderSubtasks: "actSubtasks",
  deleteSubtask: "actSubtasks",
  // boards / columns
  createBoard: "actBoard",
  renameBoard: "actBoard",
  setBoardColor: "actBoard",
  setBoardArchived: "actBoard",
  setBoardGroup: "actBoard",
  deleteBoard: "actBoard",
  reorderBoards: "actMoveTasks",
  addColumn: "actColumn",
  renameColumn: "actColumn",
  deleteColumn: "actColumn",
  reorderColumns: "actMoveTasks",
  updateColumnWipLimit: "actColumn",
  updateColumnKind: "actColumn",
  // calendars
  importIcsCalendar: "actCalendar",
  importIcsText: "actCalendar",
  addIcsUrlCalendar: "actCalendar",
  connectGoogleCalendar: "actCalendar",
  resyncCalendar: "actCalendar",
  removeCalendar: "actCalendar",
  // templates / backup
  saveTaskAsTemplate: "actTemplate",
  saveBoardAsTemplate: "actTemplate",
  createBoardFromTemplate: "actTemplate",
  deleteTemplate: "actTemplate",
  importData: "actImportData",
}

/** Действия, не попадающие в undo: транзиентные, высокочастотные, read-only. */
const SKIP_ACTIONS = new Set([
  "moveTasksLocally", // транзиентное состояние перетаскивания (финализирует moveTasks)
  "addFocusTime", // тикает помодоро-таймер — замусорил бы историю
  "exportData", // только чтение
  "autoArchiveStaleDone", // автоматический свип; восстановление — страница «Архив»
])

/**
 * Снапшот «до действия» — живые ссылки на массивы стора, без копий.
 * Это опирается на иммутабельность стора: слайсы никогда не мутируют
 * массивы in place, а заменяют их новыми (map/filter/spread), поэтому
 * ссылка надёжно фиксирует состояние на момент снапшота. Адаптеры
 * хранилищ (`load()`) тоже отдают свежие объекты (structuredClone/маппинг
 * строк), так что алиасинга с внешними мутируемыми структурами нет.
 */
export function snapshotOf(state: {
  boards: unknown[]
  columns: unknown[]
  tasks: unknown[]
  labels: unknown[]
  calendars: unknown[]
  events: unknown[]
  templates: unknown[]
}): UndoDataSnapshot {
  return {
    boards: state.boards as UndoDataSnapshot["boards"],
    columns: state.columns as UndoDataSnapshot["columns"],
    tasks: state.tasks as UndoDataSnapshot["tasks"],
    labels: state.labels as UndoDataSnapshot["labels"],
    calendars: state.calendars as UndoDataSnapshot["calendars"],
    events: state.events as UndoDataSnapshot["events"],
    templates: state.templates as UndoDataSnapshot["templates"],
  }
}

/**
 * «Изменилось ли состояние». Быстрый путь — сравнение ссылок массивов;
 * если действие заменило массив без фактических изменений (map/filter по
 * несуществующему id возвращают новый массив с теми же элементами),
 * срез сравнивается поэлементно по ссылкам. Это O(n) сравнений указателей
 * вместо прежних двух JSON.stringify всего датасета на каждое действие.
 */
function sameArrayShallow(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function sameSnapshot(a: UndoDataSnapshot, b: UndoDataSnapshot): boolean {
  return (
    sameArrayShallow(a.boards, b.boards) &&
    sameArrayShallow(a.columns, b.columns) &&
    sameArrayShallow(a.tasks, b.tasks) &&
    sameArrayShallow(a.labels, b.labels) &&
    sameArrayShallow(a.calendars, b.calendars) &&
    sameArrayShallow(a.events, b.events) &&
    sameArrayShallow(a.templates, b.templates)
  )
}

/**
 * Зафиксировать снапшот «до действия», если текущее состояние от него
 * отличается (неудачные/пустые действия историю не засоряют).
 */
export function commitIfChanged(
  before: UndoDataSnapshot,
  current: UndoDataSnapshot,
  labelKey: TranslationKey | null,
): UndoEntry | null {
  if (sameSnapshot(before, current)) return null
  return commitUndoEntry({ labelKey, snapshot: before })
}

let activeDepth = 0

/**
 * Оборачивает каждое действие слайса: снапшот до → действие → фиксация.
 * Вложенные вызовы действий (например, importIcsText → importIcsCalendar)
 * дают ровно одну запись — внешнюю.
 */
export function withUndoHistory<T extends object>(actions: T, get: () => unknown): T {
  const wrapped = { ...actions } as Record<string, unknown>
  for (const [name, fn] of Object.entries(actions)) {
    if (typeof fn !== "function" || SKIP_ACTIONS.has(name)) continue
    wrapped[name] = (...args: unknown[]) => {
      // Реентерабельность: вложенный вызов действия не создаёт свою запись.
      if (activeDepth > 0 || isUndoBatched()) {
        return (fn as (...a: unknown[]) => unknown).apply(actions, args)
      }
      const before = snapshotOf(get() as Parameters<typeof snapshotOf>[0])
      activeDepth++
      try {
        const result = (fn as (...a: unknown[]) => unknown).apply(actions, args)
        const done = () =>
          commitIfChanged(before, snapshotOf(get() as Parameters<typeof snapshotOf>[0]), LABEL_BY_ACTION[name] ?? null)
        if (result instanceof Promise) {
          // У асинхронных действий все set() внутри уже применены к моменту
          // разрешения промиса — фиксация после него.
          return result.finally(done)
        }
        done()
        return result
      } finally {
        activeDepth--
      }
    }
  }
  return wrapped as T
}

/** activeTasks для восстановленного снапшота (производное состояние стора). */
export function snapshotWithActiveTasks(snapshot: UndoDataSnapshot) {
  return { ...snapshot, activeTasks: snapshot.tasks.filter(isActiveTask) }
}
