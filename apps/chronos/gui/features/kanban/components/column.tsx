import { memo, useCallback, useMemo, useState } from "react"
import { motion } from "motion/react"
import { useDroppable } from "@dnd-kit/core"
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { GripVertical, MoreHorizontal, Plus, Trash2 } from "lucide-react"
import { useStore } from "@/shared/lib/store"
import { useShallow } from "zustand/react/shallow"
import type { Column as ColumnType, Task } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import { TaskCard } from "./task-card"
import { SwipeableCard } from "./swipeable-card"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { Input } from "@/shared/ui/input"
import { useUndo } from "@/shared/lib/undo"
import { useI18n } from "@/shared/lib/i18n"
import { reportError } from "@/shared/lib/errors"

export const Column = memo(function Column({
  column,
  tasks,
  onOpenTask,
  shakeColumn = false,
  shakeTaskId = null,
  onShakeTask,
}: {
  column: ColumnType
  tasks: Task[]
  onOpenTask: (id: string) => void
  shakeColumn?: boolean
  shakeTaskId?: string | null
  onShakeTask?: (id: string) => void
}) {
  const { 
    addTask, renameColumn, updateColumnWipLimit, deleteColumn,
    toggleTaskComplete, archiveTask, restoreTask 
  } = useStore(
    useShallow((s) => ({
      addTask: s.addTask,
      renameColumn: s.renameColumn,
      updateColumnWipLimit: s.updateColumnWipLimit,
      deleteColumn: s.deleteColumn,
      toggleTaskComplete: s.toggleTaskComplete,
      archiveTask: s.archiveTask,
      restoreTask: s.restoreTask,
    }))
  )
  const { pushUndo } = useUndo()
  const { t } = useI18n()

  // The column itself is a sortable item (horizontal reordering).
  const {
    setNodeRef: setSortableRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: column.id, data: { type: "column", column } })

  // Separate droppable for the task list body so tasks can be dropped here.
  const { setNodeRef: setBodyRef, isOver } = useDroppable({
    id: `body:${column.id}`,
    data: { type: "body", columnId: column.id },
  })

  const [adding, setAdding] = useState(false)
  const [newTitle, setNewTitle] = useState("")
  const [editingName, setEditingName] = useState(false)
  const [name, setName] = useState(column.name)

  const sorted = useMemo(() => [...tasks].sort((a, b) => a.position - b.position), [tasks])

  const handleAdd = () => {
    const title = newTitle.trim()
    if (title) {
      addTask({ columnId: column.id, boardId: column.boardId, title })
    }
    setNewTitle("")
    setAdding(false)
  }

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  }

  const isWipExceeded = column.wipLimit != null && sorted.length > column.wipLimit

  return (
    <div ref={setSortableRef} style={style} className="h-full">
      <motion.div
        initial={{ opacity: 0, y: 10, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 320, damping: 28 }}
        className={cn(
          "panel flex h-full w-72 shrink-0 flex-col rounded-2xl border border-border/60 transition-all duration-200",
          isDragging &&
            "border-2 border-dashed border-primary/40 bg-primary/5 opacity-40 shadow-none [&>*]:invisible",
          isOver && "border-primary/50 shadow-[0_0_20px_var(--glow)] ring-1 ring-primary/20",
          isWipExceeded && "animate-wip-warning border-destructive/50 bg-destructive/[0.02]",
          shakeColumn && "animate-shake border-destructive/80 shadow-[0_0_20px_rgba(239,68,68,0.2)]"
        )}
      >
        <div
          {...attributes}
          {...listeners}
          className="flex cursor-grab items-center gap-1.5 px-2.5 pt-3 pb-1 active:cursor-grabbing"
          aria-label={t("dragColumn")}
        >
          <span className="-ml-0.5 flex h-6 w-5 items-center justify-center rounded text-muted-foreground/60">
            <GripVertical className="h-4 w-4" />
          </span>
          {editingName ? (
            <Input
              autoFocus
              value={name}
              onPointerDown={(e) => e.stopPropagation()}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => {
                renameColumn(column.id, name.trim() || column.name)
                setEditingName(false)
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === "Enter") {
                  renameColumn(column.id, name.trim() || column.name)
                  setEditingName(false)
                }
              }}
              className="h-7 text-xs"
            />
          ) : (
            <button
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                setName(column.name)
                setEditingName(true)
              }}
              className="cursor-text text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
            >
              {column.name}
            </button>
          )}
          <span className={cn(
            "flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 font-mono text-[11px] transition-colors",
            isWipExceeded 
              ? "bg-destructive/20 text-destructive font-bold animate-pulse" 
              : "bg-accent text-muted-foreground"
          )}>
            {column.wipLimit != null ? `${sorted.length}/${column.wipLimit}` : sorted.length}
          </span>
          <div
            className="ml-auto flex items-center"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setAdding(true)}
              className="press rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              aria-label={t("addTask")}
            >
              <Plus className="h-4 w-4" />
            </button>
            <Popover>
              <PopoverTrigger asChild>
                <button
                  className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  aria-label={t("columnMenu")}
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-56 p-3 space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    {t("wipLimit")}
                  </label>
                  <Input
                    type="number"
                    min="0"
                    placeholder="None"
                    value={column.wipLimit != null ? column.wipLimit : ""}
                    onChange={(e) => {
                      const val = e.target.value.trim()
                      const limit = val === "" ? null : Math.max(0, parseInt(val, 10))
                      updateColumnWipLimit(column.id, limit)
                    }}
                    className="h-8 text-xs focus-visible:ring-1"
                  />
                </div>
                <div className="border-t border-border/80 pt-2">
                  <button
                    onClick={() => deleteColumn(column.id)}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-destructive transition-colors hover:bg-destructive/10"
                  >
                    <Trash2 className="h-4 w-4" />
                    {t("deleteColumn")}
                  </button>
                </div>
              </PopoverContent>
            </Popover>
          </div>
        </div>

        <div
          ref={setBodyRef}
          data-column-body=""
          {...listeners}
          className={cn(
            "m-1.5 mt-0 flex min-h-0 flex-1 cursor-grab flex-col gap-2 overflow-y-auto rounded-xl border border-transparent p-1.5 transition-all duration-150 active:cursor-grabbing",
            isOver &&
              "scale-[1.01] border-primary/60 bg-primary/[0.08] shadow-[inset_0_0_24px_var(--glow)]",
          )}
        >
          <SortableContext
            items={sorted.map((t) => t.id)}
            strategy={verticalListSortingStrategy}
          >
            {sorted.map((task) => {
              const handleSwipeRight = () => {
                const wasCompleted = !!task.completedAt
                if (!wasCompleted) {
                  const allTasks = useStore.getState().tasks
                  const blockers = (task.dependencyIds ?? []).map(depId => allTasks.find(t => t.id === depId)).filter(t => t && !t.completedAt)
                  if (blockers.length > 0) {
                    reportError(t("taskDependencyBlocked"))
                    onShakeTask?.(task.id)
                    return
                  }
                }
                toggleTaskComplete(task.id)
                pushUndo({
                  label: task.completedAt ? t("taskReopened") : t("taskCompleted"),
                  undo: () => toggleTaskComplete(task.id),
                })
              }
              const handleSwipeLeft = () => {
                archiveTask(task.id)
                pushUndo({
                  label: `«${task.title}» ${t("taskArchivedSuffix")}`,
                  undo: () => restoreTask(task.id),
                })
              }
              return (
                <div
                  key={task.id}
                  onTouchStart={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                  className={cn(task.id === shakeTaskId && "animate-shake")}
                >
                  <SwipeableCard
                    completedAt={task.completedAt}
                    onSwipeRight={handleSwipeRight}
                    onSwipeLeft={handleSwipeLeft}
                  >
                    <TaskCard task={task} onOpen={onOpenTask} />
                  </SwipeableCard>
                </div>
              )
            })}

          </SortableContext>

          {adding && (
            <div
              className="rounded-lg border border-border bg-card p-2"
              onTouchStart={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <Input
                autoFocus
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onBlur={handleAdd}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === "Enter") handleAdd()
                  if (e.key === "Escape") {
                    setNewTitle("")
                    setAdding(false)
                  }
                }}
                placeholder={t("taskTitlePlaceholder")}
                className="h-8 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
              />
            </div>
          )}

          {!adding && sorted.length === 0 && (
            <button
              onTouchStart={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => setAdding(true)}
              className="flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-border py-6 text-xs text-muted-foreground transition-colors hover:border-foreground hover:text-foreground"
            >
              <Plus className="h-4 w-4" />
              {t("addTask")}
            </button>
          )}
        </div>
      </motion.div>
    </div>
  )
})
