import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  closestCorners,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core"
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
} from "@dnd-kit/sortable"
import { Plus } from "lucide-react"
import { useStore } from "@/lib/store"
import { useI18n } from "@/lib/i18n"
import type { Board as BoardType, Column as ColumnType, Task } from "@/lib/types"
import { Column } from "./column"
import { TaskCard } from "./task-card"
import { TaskDialog } from "./task-dialog"
import {
  applyFilters,
  BoardFiltersButton,
  EMPTY_FILTERS,
  type BoardFilters,
} from "./board-filters"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

export function Board({ board }: { board: BoardType }) {
  const columnsState = useStore((s) => s.columns)
  const activeTasks = useStore((s) => s.activeTasks)
  const moveTasks = useStore((s) => s.moveTasks)
  const moveTasksLocally = useStore((s) => s.moveTasksLocally)
  const reorderColumns = useStore((s) => s.reorderColumns)
  const addColumn = useStore((s) => s.addColumn)
  const renameColumn = useStore((s) => s.renameColumn)
  const deleteColumn = useStore((s) => s.deleteColumn)
  const renameBoard = useStore((s) => s.renameBoard)
  const { t } = useI18n()
  const [activeTask, setActiveTask] = useState<Task | null>(null)
  const [activeColumn, setActiveColumn] = useState<ColumnType | null>(null)
  const [openTaskId, setOpenTaskId] = useState<string | null>(null)
  const [addingColumn, setAddingColumn] = useState(false)
  const [filters, setFilters] = useState<BoardFilters>(EMPTY_FILTERS)

  const sensors = useSensors(
    // Desktop: start dragging after a small movement with the mouse.
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // Touch: press-and-hold to drag, so a quick horizontal flick is left to the
    // swipe gesture (complete/archive) and a long-press moves the card between
    // columns. A tight `tolerance` cancels the hold the instant the finger
    // starts sliding, so a swipe never briefly triggers a drag transform (which
    // is what made the swipe stutter/jerk).
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
  )

  // Translate a vertical mouse-wheel into horizontal board scrolling — but
  // only when the pointer is NOT over a column. While hovering a column, the
  // wheel belongs entirely to that column's own vertical scroll.
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const container = scrollRef.current
    if (!container) return

    const onWheel = (e: WheelEvent) => {
      // Respect intentional horizontal gestures (trackpads / shift+wheel).
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return

      // While the pointer is over a column body, leave the wheel to that
      // column — never scroll the board horizontally.
      let el = e.target as HTMLElement | null
      while (el && el !== container) {
        if (el.hasAttribute("data-column-body")) return
        el = el.parentElement
      }

      // Elsewhere on the board (gaps, empty space), a vertical wheel scrolls
      // the board horizontally.
      if (container.scrollWidth > container.clientWidth) {
        container.scrollLeft += e.deltaY
        e.preventDefault()
      }
    }

    container.addEventListener("wheel", onWheel, { passive: false })
    return () => container.removeEventListener("wheel", onWheel)
  }, [])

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
    if (event.active.data.current?.type === "column") {
      const col = columns.find((c) => c.id === event.active.id)
      if (col) setActiveColumn(col)
      return
    }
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
    moveTasksLocally([{ ...moving, columnId: overCol }])
  }, [findColumnId, activeTasks, moveTasksLocally])

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    const wasColumn = active_is_column(event)
    setActiveTask(null)
    setActiveColumn(null)
    document.body.classList.remove("is-dragging")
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
    const columnTasks = activeTasks
      .filter((t) => t.columnId === overCol)
      .sort((a, b) => a.position - b.position)
    const oldIndex = columnTasks.findIndex((t) => t.id === activeId)
    let newIndex = columnTasks.findIndex((t) => t.id === overId)
    if (newIndex === -1) newIndex = columnTasks.length - 1
    const reordered = [...columnTasks]
    if (oldIndex !== -1) {
      const [moved] = reordered.splice(oldIndex, 1)
      reordered.splice(newIndex, 0, moved)
    }
    const updates = reordered.map((t, i) => ({ ...t, columnId: overCol, position: i }))
    moveTasks(updates)
  }, [columns, findColumnId, activeTasks, moveTasks, reorderColumns])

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
          <BoardFiltersButton filters={filters} onChange={setFilters} />
        </div>
      </header>

      <div ref={scrollRef} className="flex-1 overflow-x-auto overflow-y-hidden p-4 md:p-6">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragEnd={handleDragEnd}
          onDragCancel={() => {
            setActiveTask(null)
            setActiveColumn(null)
            document.body.classList.remove("is-dragging")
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
              <TaskCard task={activeTask} overlay />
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

      <TaskDialog
        taskId={openTaskId}
        open={!!openTaskId}
        onOpenChange={(o) => !o && setOpenTaskId(null)}
      />
    </div>
  )
}

/**
 * Board title that becomes an inline editor on long-press (mobile) or
 * double-click (desktop), so the board can be renamed straight from the header.
 */
function BoardTitle({
  name,
  onRename,
}: {
  name: string
  onRename: (name: string) => void
}) {
  const { t } = useI18n()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(name)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const startPos = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    setValue(name)
  }, [name])

  const clearTimer = () => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
  }

  const commit = () => {
    const trimmed = value.trim()
    onRename(trimmed || name)
    if (!trimmed) setValue(name)
    setEditing(false)
  }

  if (editing) {
    return (
      <Input
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === "Enter") commit()
          if (e.key === "Escape") {
            setValue(name)
            setEditing(false)
          }
        }}
        className="h-9 max-w-[min(60vw,20rem)] text-base font-bold md:text-lg"
      />
    )
  }

  return (
    <h1
      onPointerDown={(e) => {
        startPos.current = { x: e.clientX, y: e.clientY }
        clearTimer()
        timer.current = setTimeout(() => setEditing(true), 500)
      }}
      onPointerMove={(e) => {
        if (!startPos.current) return
        const dx = Math.abs(e.clientX - startPos.current.x)
        const dy = Math.abs(e.clientY - startPos.current.y)
        if (dx > 8 || dy > 8) clearTimer()
      }}
      onPointerUp={clearTimer}
      onPointerLeave={clearTimer}
      onPointerCancel={clearTimer}
      onDoubleClick={() => setEditing(true)}
      title={t("renameHint")}
      className="cursor-text select-none truncate text-base font-bold tracking-tight md:text-lg"
    >
      {name}
    </h1>
  )
}

function AddColumn({
  adding,
  setAdding,
  onAdd,
}: {
  adding: boolean
  setAdding: (v: boolean) => void
  onAdd: (name: string) => void
}) {
  const { t } = useI18n()
  const [name, setName] = useState("")

  if (!adding) {
    return (
      <Button
        variant="ghost"
        onClick={() => setAdding(true)}
        className="w-72 shrink-0 justify-start border border-dashed border-border text-muted-foreground hover:text-foreground"
      >
        <Plus className="h-4 w-4" />
        {t("addColumn")}
      </Button>
    )
  }

  const commit = () => {
    if (name.trim()) onAdd(name.trim())
    setName("")
    setAdding(false)
  }

  return (
    <div className="w-72 shrink-0 rounded-lg border border-border bg-card p-2">
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === "Enter") commit()
          if (e.key === "Escape") {
            setName("")
            setAdding(false)
          }
        }}
        placeholder={t("columnNamePlaceholder")}
        className="w-full bg-transparent px-1 py-1 text-sm outline-none placeholder:text-muted-foreground"
      />
    </div>
  )
}
