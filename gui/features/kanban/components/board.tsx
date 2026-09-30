import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  pointerWithin,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core"
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
} from "@dnd-kit/sortable"
import { Archive, CheckSquare, Move, Search, Trash2, X } from "lucide-react"
import { motion, AnimatePresence } from "motion/react"
import { useStore } from "@/shared/lib/store"
import { useI18n } from "@/shared/lib/i18n"
import { useHotkeys } from "@/shared/lib/hotkeys"
import type { Board as BoardType, Column as ColumnType, Task } from "@/shared/lib/types"
import { Column } from "./column"
import { TaskCard } from "./task-card"
import { TaskDialog } from "./task-dialog"
import { TrashDialog } from "./trash-dialog"
import { BoardTitle } from "./board-title"
import { AddColumn } from "./add-column"
import { reportError } from "@/shared/lib/errors"
import { findMoveBlock, applyDropOrder, isWipLimited } from "@/shared/lib/move-guards"
import { useBoardWheelScroll } from "../lib/use-board-wheel"
import { applyFilters, BoardFiltersButton, EMPTY_FILTERS, type BoardFilters } from "./board-filters"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { useUndo } from "@/shared/lib/undo"
import { withUndoBatch } from "@/shared/lib/undo-actions"
import { BoardBurndown } from "./board-burndown"

// Счётчик корзины — только задачи указанной доски. Двухуровневый кэш по
// ссылкам массивов: пока tasks и boardId те же — возвращает кэш без reduce.
const deletedCountCache = new WeakMap<Task[], Map<string, number>>()
function countDeleted(tasks: Task[], boardId: string): number {
  let byBoard = deletedCountCache.get(tasks)
  if (!byBoard) {
    byBoard = new Map()
    deletedCountCache.set(tasks, byBoard)
  }
  let n = byBoard.get(boardId)
  if (n === undefined) {
    n = 0
    for (const t of tasks) if (t.deletedAt && t.boardId === boardId) n++
    byBoard.set(boardId, n)
  }
  return n
}

// Счётчик архива — только задачи указанной доски, тот же двухуровневый кэш.
const archivedCountCache = new WeakMap<Task[], Map<string, number>>()
function countArchived(tasks: Task[], boardId: string): number {
  let byBoard = archivedCountCache.get(tasks)
  if (!byBoard) {
    byBoard = new Map()
    archivedCountCache.set(tasks, byBoard)
  }
  let n = byBoard.get(boardId)
  if (n === undefined) {
    n = 0
    for (const t of tasks) if (t.archivedAt && !t.deletedAt && t.boardId === boardId) n++
    byBoard.set(boardId, n)
  }
  return n
}

export function Board({ board }: { board: BoardType }) {
  const columnsState = useStore((s) => s.columns)
  const boards = useStore((s) => s.boards)
  const activeTasks = useStore((s) => s.activeTasks)
  const deletedCount = useStore((s) => countDeleted(s.tasks, board.id))
  const archivedCount = useStore((s) => countArchived(s.tasks, board.id))
  const moveTasks = useStore((s) => s.moveTasks)
  const moveTasksLocally = useStore((s) => s.moveTasksLocally)
  const deleteTask = useStore((s) => s.deleteTask)
  const reorderColumns = useStore((s) => s.reorderColumns)
  const addColumn = useStore((s) => s.addColumn)
  const renameColumn = useStore((s) => s.renameColumn)
  const deleteColumn = useStore((s) => s.deleteColumn)
  const renameBoard = useStore((s) => s.renameBoard)
  const { t } = useI18n()
  const [activeTask, setActiveTask] = useState<Task | null>(null)
  const [activeColumn, setActiveColumn] = useState<ColumnType | null>(null)
  const [openTaskId, setOpenTaskId] = useState<string | null>(null)
  const [trashOpen, setTrashOpen] = useState(false)
  const [addingColumn, setAddingColumn] = useState(false)
  const [isSearchOpen, setIsSearchOpen] = useState(false)
  const [filters, setFilters] = useState<BoardFilters>(EMPTY_FILTERS)
  const [shakeColumnId, setShakeColumnId] = useState<string | null>(null)
  const [shakeTaskId, setShakeTaskId] = useState<string | null>(null)
  // Снимок задач на старте drag: drag-превью меняет columnId в сторе до drop,
  // а решение о kind-переходе (done ⇄ не-done) принимает moveTasks по снимку.
  const dragSourceRef = useRef<Map<string, { columnId: string; completedAt: string | null }> | null>(null)
  // Мультивыделение карточек: Shift + ПКМ добавляет/убирает карточку, дальше
  // доступны массовые действия — перенос в колонку и удаление.
  const [selection, setSelection] = useState<Set<string>>(new Set())
  const { pushUndo } = useUndo()
  const hotkeys = useHotkeys()

  const toggleTaskSelect = useCallback((id: string) => {
    setSelection((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const clearSelection = useCallback(() => setSelection(new Set()), [])

  // Стабильный обработчик: без него инлайн-лямбда в пропсах ломала memo(Column)
  // на каждый рендер Board (dragStart, поиск, таймауты shake).
  const shakeTask = useCallback((id: string) => {
    setShakeTaskId(id)
    setTimeout(() => setShakeTaskId(null), 500)
  }, [])

  const sensors = useSensors(
    // Desktop: start dragging after a small movement with the mouse.
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // Touch: press-and-hold to drag, so a quick horizontal flick is left to the
    // swipe gesture (complete/archive) and a long-press moves the card between
    // columns. A tight `tolerance` cancels the hold the instant the finger
    // starts sliding, so a swipe never briefly triggers a drag transform (which
    // is what made the swipe stutter/jerk).
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 10 } }),
  )

  // Wheel-хак вынесен в useBoardWheelScroll (features/kanban/lib).
  const scrollRef = useRef<HTMLDivElement>(null)
  useBoardWheelScroll(scrollRef)

  const columns = useMemo(
    () =>
      columnsState
        .filter((c) => c.boardId === board.id)
        .sort((a, b) => a.position - b.position),
    [columnsState, board.id],
  )

  const tasksByColumn = useMemo(() => {
    const map = new Map<string, Task[]>()
    for (const col of columns) map.set(col.id, [])
    for (const t of applyFilters(activeTasks, filters)) {
      const arr = map.get(t.columnId)
      if (arr) arr.push(t)
    }
    return map
  }, [activeTasks, columns, filters])

  const moveSelectedTo = useCallback(
    (targetColId: string) => {
      if (selection.size === 0) return
      // Целевая колонка может принадлежать другой доске — ищем во ВСЕХ
      // колонках, а не только в колонках текущей доски.
      const dest = columnsState.find((c) => c.id === targetColId)
      if (!dest) return
      const byId = new Map(activeTasks.map((t) => [t.id, t]))
      const moving: Task[] = []
      for (const id of selection) {
        const task = byId.get(id)
        if (task && task.columnId !== targetColId) moving.push(task)
      }
      if (moving.length > 0) {
        // Те же гейты, что у одиночного drag&drop: зависимости-блокеры и
        // WIP-лимит; в bulk-варианте лимит считается по факту переноса всех.
        for (const task of moving) {
          if (findMoveBlock(task, dest, activeTasks) === "dependencyBlocked") {
            reportError(t("taskDependencyBlocked"))
            return
          }
        }
        if (isWipLimited(dest.wipLimit)) {
          const others = activeTasks.filter(
            (t) => t.columnId === targetColId && !selection.has(t.id),
          ).length
          if (others + moving.length > dest.wipLimit) {
            reportError(t("wipLimitBlockedMsg"))
            setShakeColumnId(targetColId)
            setTimeout(() => setShakeColumnId(null), 500)
            return
          }
        }
        const targetCount = activeTasks.filter(
          (t) => t.columnId === targetColId && !selection.has(t.id),
        ).length
        moveTasks(
          moving.map((task, i) => ({
            ...task,
            columnId: targetColId,
            boardId: dest.boardId,
            position: targetCount + i,
          })),
        )
      }
      clearSelection()
    },
    [selection, columnsState, activeTasks, moveTasks, t, clearSelection],
  )

  const deleteSelected = useCallback(() => {
    if (selection.size === 0) return
    const ids = [...selection]
    // Одна запись undo на всю пачку, а не на каждую задачу.
    withUndoBatch("actDeleteTask", () => {
      for (const id of ids) deleteTask(id)
    })
    pushUndo({
      label: `${t("movedToTrashUndo")} (${ids.length})`,
    })
    clearSelection()
  }, [selection, deleteTask, pushUndo, t, clearSelection])

  // Escape снимает выделение, D (настраиваемый хоткей) удаляет выбранные;
  // слушатель нужен только пока есть выделенное.
  useEffect(() => {
    if (selection.size === 0) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelection(new Set())
        return
      }
      if (hotkeys.match(e) === "deleteSelected") deleteSelected()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [selection.size, hotkeys, deleteSelected])

  const active_is_column = (event: DragEndEvent) =>
    event.active.data.current?.type === "column"

  const findColumnId = useCallback((id: string): string | null => {
    if (id.startsWith("body:")) {
      const colId = id.slice(5)
      if (columns.some((c) => c.id === colId)) return colId
    }
    if (columns.some((c) => c.id === id)) return id
    const task = activeTasks.find((t) => t.id === id)
    return task ? task.columnId : null
  }, [columns, activeTasks])

  const handleDragStart = useCallback((event: DragStartEvent) => {
    document.body.classList.add("is-dragging")
    if (typeof navigator !== "undefined" && navigator.vibrate) {
      try { navigator.vibrate(10) } catch (_) {}
    }
    if (event.active.data.current?.type === "column") {
      const col = columns.find((c) => c.id === event.active.id)
      if (col) setActiveColumn(col)
      return
    }
    dragSourceRef.current = new Map(
      activeTasks.map((task) => [
        task.id,
        { columnId: task.columnId, completedAt: task.completedAt },
      ]),
    )
    const task = activeTasks.find((t) => t.id === event.active.id)
    if (task) setActiveTask(task)
  }, [columns, activeTasks])

  const handleDragOver = useCallback((event: DragOverEvent) => {
    const { active, over } = event
    if (!over) return
    if (active.data.current?.type === "column") return
    const activeId = String(active.id)
    const overId = String(over.id)
    const activeCol = findColumnId(activeId)
    const overCol = findColumnId(overId)
    if (!activeCol || !overCol || activeCol === overCol) return
    const moving = activeTasks.find((t) => t.id === activeId)
    if (!moving) return

    // Тащится группа выделенных карточек — превью двигает их все разом.
    if (selection.size > 1 && selection.has(moving.id)) {
      const selectedTasks = activeTasks.filter((t) => selection.has(t.id))
      const dest = columns.find((c) => c.id === overCol)
      if (!dest) return
      for (const task of selectedTasks) {
        if (findMoveBlock(task, dest, activeTasks) === "dependencyBlocked") return
      }
      const others = activeTasks.filter(
        (t) => t.columnId === overCol && !selection.has(t.id),
      ).length
      if (isWipLimited(dest.wipLimit) && others + selectedTasks.length > dest.wipLimit) return
      moveTasksLocally(selectedTasks.map((t) => ({ ...t, columnId: overCol })))
      return
    }

    // Зависимости-блокеры и WIP-лимит: единое правило из move-guards.
    if (findMoveBlock(moving, columns.find((c) => c.id === overCol), activeTasks)) return

    moveTasksLocally([{ ...moving, columnId: overCol }])
  }, [findColumnId, activeTasks, columns, moveTasksLocally, selection])

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    const wasColumn = active_is_column(event)
    setActiveTask(null)
    setActiveColumn(null)
    document.body.classList.remove("is-dragging")
    if (typeof navigator !== "undefined" && navigator.vibrate) {
      try { navigator.vibrate(5) } catch (_) {}
    }
    const { active, over } = event
    if (!over) return
    const activeId = String(active.id)
    const overId = String(over.id)
    if (wasColumn) {
      const overColId = columns.some((c) => c.id === overId)
        ? overId
        : findColumnId(overId)
      const oldIndex = columns.findIndex((c) => c.id === activeId)
      const newIndex = columns.findIndex((c) => c.id === overColId)
      if (oldIndex !== -1 && newIndex !== -1 && oldIndex !== newIndex) {
        const reordered = arrayMove(columns, oldIndex, newIndex)
        reorderColumns(reordered.map((c, i) => ({ ...c, position: i })))
      }
      return
    }
    const overCol = findColumnId(overId)
    if (!overCol) return

    const activeCol = findColumnId(activeId)
    const dragged = activeTasks.find((t) => t.id === activeId)

    // Группа выделенных карточек едет целиком: та же колонка (реордер) или
    // другая доска. Вставка на позицию дропа с сохранением порядка группы.
    if (dragged && selection.size > 1 && selection.has(dragged.id)) {
      const dest = columns.find((c) => c.id === overCol)
      if (!dest) return
      const selectedTasks = activeTasks.filter((t) => selection.has(t.id))
      for (const task of selectedTasks) {
        if (findMoveBlock(task, dest, activeTasks) === "dependencyBlocked") {
          reportError(t("taskDependencyBlocked"))
          setShakeTaskId(activeId)
          setTimeout(() => setShakeTaskId(null), 500)
          return
        }
      }
      const others = activeTasks.filter(
        (x) => x.columnId === overCol && !selection.has(x.id),
      ).length
      if (isWipLimited(dest.wipLimit) && others + selectedTasks.length > dest.wipLimit) {
        reportError(t("wipLimitBlockedMsg"))
        setShakeColumnId(overCol)
        setShakeTaskId(activeId)
        setTimeout(() => {
          setShakeColumnId(null)
          setShakeTaskId(null)
        }, 500)
        return
      }
      const target = activeTasks
        .filter((x) => x.columnId === overCol && !selection.has(x.id))
        .sort((a, b) => a.position - b.position)
      const overIndex = target.findIndex((x) => x.id === overId)
      const insertAt = overIndex === -1 ? target.length : overIndex
      const next = [...target]
      next.splice(
        insertAt,
        0,
        ...selectedTasks.map((x) => ({ ...x, columnId: overCol, boardId: dest.boardId })),
      )
      moveTasks(next.map((x, i) => ({ ...x, position: i })), dragSourceRef.current ?? undefined)
      setSelection(new Set())
      return
    }

    if (activeCol && activeCol !== overCol) {
      const moving = dragged
      if (moving) {
        const block = findMoveBlock(moving, columns.find((c) => c.id === overCol), activeTasks)
        if (block === "dependencyBlocked") {
          reportError(t("taskDependencyBlocked"))
          setShakeTaskId(activeId)
          setTimeout(() => setShakeTaskId(null), 500)
          return
        }
        if (block === "wipLimit") {
          reportError(t("wipLimitBlockedMsg"))
          setShakeColumnId(overCol)
          setShakeTaskId(activeId)
          setTimeout(() => {
            setShakeColumnId(null)
            setShakeTaskId(null)
          }, 500)
          return
        }
      }
    }

    const columnTasks = activeTasks.filter((t) => t.columnId === overCol)
    const updates = applyDropOrder(columnTasks, activeId, overId).map((t, i) => ({
      ...t,
      columnId: overCol,
      position: i,
    }))
    moveTasks(updates, dragSourceRef.current ?? undefined)
  }, [columns, findColumnId, activeTasks, moveTasks, reorderColumns, selection, t])

  return (
    <div className="ambient-glow flex h-full flex-col">
      <header data-tauri-drag-region className="pt-safe flex min-h-header shrink-0 items-center gap-2 border-b border-border/60 px-4 md:gap-3 md:px-6">
        <span
          className="h-3 w-3 shrink-0 rounded-full"
          style={{
            backgroundColor: board.color,
            boxShadow: `0 0 10px ${board.color}80`,
          }}
        />
        <BoardTitle
          key={board.id}
          name={board.name}
          onRename={(name) => renameBoard(board.id, name)}
        />
        <span className="ml-1 hidden shrink-0 rounded-full border border-border bg-accent/50 px-2 py-0.5 font-mono text-[11px] text-muted-foreground sm:inline">
          {columns.reduce((n, c) => n + (tasksByColumn.get(c.id)?.length ?? 0), 0)} {t("tasksCount")}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <AnimatePresence>
            {isSearchOpen ? (
              <motion.div
                initial={{ width: 0, opacity: 0 }}
                animate={{ width: "auto", opacity: 1 }}
                exit={{ width: 0, opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="flex items-center overflow-hidden"
              >
                <div className="relative flex items-center">
                  <Search className="absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    autoFocus
                    value={filters.search}
                    onChange={(e) => setFilters({ ...filters, search: e.target.value })}
                    placeholder={t("searchTasks")}
                    className="h-8 w-40 pl-8 pr-8 text-sm md:w-64"
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    className="absolute right-0 h-8 w-8 text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      setFilters({ ...filters, search: "" })
                      setIsSearchOpen(false)
                    }}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </motion.div>
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="h-10 w-10 p-0 md:h-8 md:w-8"
                onClick={() => setIsSearchOpen(true)}
              >
                <Search className="h-4 w-4" />
              </Button>
            )}
          </AnimatePresence>
          <BoardFiltersButton filters={filters} onChange={setFilters} />
          <Button
            variant="outline"
            size="sm"
            className="relative h-10 w-10 p-0 md:h-8 md:w-8"
            // Событие вместо useNavigate: Board рендерится в тестах без
            // Router-контекста (см. chronos:navigate в App).
            onClick={() =>
              window.dispatchEvent(new CustomEvent("chronos:navigate", { detail: { path: `/archive/${board.id}` } }))
            }
            aria-label={t("archive")}
            title={t("archive")}
          >
            <Archive className="h-4 w-4" />
            {archivedCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-[9px] font-bold text-primary-foreground">
                {archivedCount}
              </span>
            )}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="relative h-10 w-10 p-0 md:h-8 md:w-8"
            onClick={() => setTrashOpen(true)}
            aria-label={t("trash")}
            title={t("trash")}
          >
            <Trash2 className="h-4 w-4" />
            {deletedCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-[9px] font-bold text-primary-foreground">
                {deletedCount}
              </span>
            )}
          </Button>
        </div>
      </header>

      <BoardBurndown boardId={board.id} />

      <div ref={scrollRef} className="flex-1 overflow-x-auto overflow-y-hidden p-4 md:p-6">
        <DndContext
          sensors={sensors}
          // pointerWithin дешевле closestCorners: проверяет только droppable
          // под курсором, без расчёта расстояний до всех колонок/карточек на
          // каждый pointermove.
          collisionDetection={pointerWithin}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragEnd={handleDragEnd}
          autoScroll={{
            threshold: {
              x: 0.12,
              y: 0.12,
            },
            acceleration: 8,
          }}
          onDragCancel={() => {
            setActiveTask(null)
            setActiveColumn(null)
            document.body.classList.remove("is-dragging")
            if (typeof navigator !== "undefined" && navigator.vibrate) {
              try { navigator.vibrate(5) } catch (_) {}
            }
          }}
        >
          <div className="flex h-full items-start gap-4">
            <SortableContext
              items={columns.map((c) => c.id)}
              strategy={horizontalListSortingStrategy}
            >
              {columns.map((column) => (
                <Column
                  key={column.id}
                  column={column}
                  tasks={tasksByColumn.get(column.id) ?? []}
                  onOpenTask={setOpenTaskId}
                  shakeColumn={shakeColumnId === column.id}
                  shakeTaskId={shakeTaskId}
                  onShakeTask={shakeTask}
                  selectedTaskIds={selection}
                  selectionActive={selection.size > 0}
                  onToggleTaskSelect={toggleTaskSelect}
                />
              ))}
            </SortableContext>

            <AddColumn
              adding={addingColumn}
              setAdding={setAddingColumn}
              onAdd={(name) => addColumn(board.id, name)}
            />
          </div>

          <DragOverlay dropAnimation={{ duration: 180, easing: "cubic-bezier(0.34, 1.3, 0.64, 1)" }}>
            {activeTask ? (
              <div className="relative">
                <TaskCard task={activeTask} overlay />
                {selection.size > 1 && selection.has(activeTask.id) && (
                  <span
                    title={t("selectedDragHint")}
                    className="absolute -right-2 -top-2 z-10 flex h-6 min-w-6 items-center justify-center rounded-full border border-background bg-primary px-1.5 font-mono text-xs font-bold text-primary-foreground shadow-lg"
                  >
                    {selection.size}
                  </span>
                )}
              </div>
            ) : activeColumn ? (
              <Column
                column={activeColumn}
                tasks={tasksByColumn.get(activeColumn.id) ?? []}
                onOpenTask={() => {}}
              />
            ) : null}
          </DragOverlay>
        </DndContext>
      </div>

      {/* Панель массовых действий над выделенными карточками */}
      <AnimatePresence>
        {selection.size > 0 && (
          <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
            <motion.div
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16, scale: 0.96 }}
              transition={{ duration: 0.18 }}
              className="pointer-events-auto flex items-center gap-2 rounded-2xl border border-border/80 bg-background/95 p-2 shadow-2xl backdrop-blur-md"
            >
              <span
                aria-label={t("selectedTasks")}
                className="flex items-center gap-1.5 rounded-xl bg-primary/10 px-2.5 py-1.5 font-mono text-xs font-bold text-primary"
              >
                <CheckSquare className="h-3.5 w-3.5" />
                {selection.size}
              </span>
              <span className="hidden text-xs text-muted-foreground lg:inline">
                {t("selectCardsHint")}
              </span>

              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
                    <Move className="h-3.5 w-3.5" />
                    {t("moveTo")}
                  </Button>
                </PopoverTrigger>
                <PopoverContent side="top" align="center" className="max-h-72 w-52 overflow-y-auto p-1.5">
                  {columns.map((col) => (
                    <button
                      key={col.id}
                      onClick={() => moveSelectedTo(col.id)}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                    >
                      {col.name}
                    </button>
                  ))}
                  {boards.filter((b) => b.id !== board.id).length > 0 && (
                    <div className="mt-1 border-t border-border/70 px-2 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {t("moveToOtherBoards")}
                    </div>
                  )}
                  {boards
                    .filter((b) => b.id !== board.id)
                    .map((b) => (
                      <div key={b.id} className="mb-1">
                        <div className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-foreground/80">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: b.color }}
                          />
                          <span className="truncate">{b.name}</span>
                        </div>
                        {columnsState
                          .filter((c) => c.boardId === b.id)
                          .sort((a, b) => a.position - b.position)
                          .map((col) => (
                            <button
                              key={col.id}
                              onClick={() => moveSelectedTo(col.id)}
                              className="flex w-full items-center rounded-md py-1.5 pl-5 pr-2 text-left text-sm transition-colors hover:bg-accent"
                            >
                              {col.name}
                            </button>
                          ))}
                      </div>
                    ))}
                </PopoverContent>
              </Popover>

              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={deleteSelected}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t("deleteSelected")}
              </Button>

              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground hover:text-foreground"
                onClick={clearSelection}
                aria-label={t("clearSelection")}
                title={t("clearSelection")}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <TaskDialog
        taskId={openTaskId}
        open={!!openTaskId}
        onOpenChange={(o) => !o && setOpenTaskId(null)}
      />

      <TrashDialog open={trashOpen} onOpenChange={setTrashOpen} boardId={board.id} />
    </div>
  )
}

