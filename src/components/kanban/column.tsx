import { useState } from "react"
import { motion } from "motion/react"
import { useDroppable } from "@dnd-kit/core"
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { GripVertical, MoreHorizontal, Plus, Trash2 } from "lucide-react"
import { useStore } from "@/lib/store"
import type { Column as ColumnType, Task } from "@/lib/types"
import { cn } from "@/lib/utils"
import { TaskCard } from "./task-card"
import { SwipeableCard } from "./swipeable-card"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Input } from "@/components/ui/input"
import { useUndo } from "@/lib/undo"
import { useI18n } from "@/lib/i18n"

export function Column({
  column,
  tasks,
  onOpenTask,
}: {
  column: ColumnType
  tasks: Task[]
  onOpenTask: (id: string) => void
}) {
  const store = useStore()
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

  const sorted = [...tasks].sort((a, b) => a.position - b.position)

  const handleAdd = () => {
    const title = newTitle.trim()
    if (title) {
      store.addTask({ columnId: column.id, boardId: column.boardId, title })
    }
    setNewTitle("")
    setAdding(false)
  }

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  }

  return (
    <div ref={setSortableRef} style={style} className="h-full">
      <motion.div
        initial={{ opacity: 0, y: 10, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 320, damping: 28 }}
        className={cn(
          "panel flex h-full w-72 shrink-0 flex-col rounded-2xl border border-border/60",
          isDragging && "opacity-40 shadow-2xl",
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
                store.renameColumn(column.id, name.trim() || column.name)
                setEditingName(false)
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === "Enter") {
                  store.renameColumn(column.id, name.trim() || column.name)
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
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 font-mono text-[11px] text-muted-foreground">
            {sorted.length}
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
              <PopoverContent align="end" className="w-48">
                <button
                  onClick={() => store.deleteColumn(column.id)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-destructive transition-colors hover:bg-destructive/10"
                >
                  <Trash2 className="h-4 w-4" />
                  {t("deleteColumn")}
                </button>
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
            {sorted.map((task) => (
              // Stop the gesture here so grabbing a card swipes/drags the CARD,
              // not the column. dnd-kit's TouchSensor listens on `touchstart`
              // and MouseSensor on `mousedown`, so stopping only `pointerdown`
              // is not enough — we must stop those exact event types too.
              <div
                key={task.id}
                onTouchStart={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
              >
              <SwipeableCard
                completedAt={task.completedAt}
                onSwipeRight={() => {
                  store.toggleTaskComplete(task.id)
                  pushUndo({
                    label: task.completedAt ? t("taskReopened") : t("taskCompleted"),
                    undo: () => store.toggleTaskComplete(task.id),
                  })
                }}
                onSwipeLeft={() => {
                  store.archiveTask(task.id)
                  pushUndo({
                    label: `«${task.title}» ${t("taskArchivedSuffix")}`,
                    undo: () => store.restoreTask(task.id),
                  })
                }}
              >
                <TaskCard task={task} onOpen={onOpenTask} />
              </SwipeableCard>
              </div>
            ))}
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
}
