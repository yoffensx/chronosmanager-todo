import { memo } from "react"
import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { CalendarClock, CheckSquare, Repeat } from "lucide-react"
import { isPast, isToday } from "date-fns"
import { useStore } from "@/lib/store"
import { useIsTouch } from "@/lib/use-is-touch"
import { useI18n } from "@/lib/i18n"
import { formatDue } from "@/lib/dates"
import type { Task } from "@/lib/types"
import { cn } from "@/lib/utils"
import { PriorityBadge } from "@/components/priority-badge"

export const TaskCard = memo(function TaskCard({
  task,
  onOpen,
  overlay = false,
}: {
  task: Task
  onOpen?: (id: string) => void
  overlay?: boolean
}) {
  // Fine-grained selector: only re-renders when the labels list changes
  const labels = useStore((s) => s.labels)
  const { t } = useI18n()
  const isTouch = useIsTouch()
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id, data: { type: "task", task } })

  // Gesture split on touch: dnd-kit's TouchSensor uses press-and-hold (250ms)
  // to start a drag between columns, and it auto-cancels if the finger moves
  // first — in that case the manual swipe in SwipeableCard takes over.
  // On desktop the mouse drives dnd-kit drag-and-drop immediately.
  const dragListeners = listeners

  const style = {
    transform: CSS.Translate.toString(transform),
    transition: isDragging || overlay ? "none" : transition,
  }

  const taskLabels = labels.filter((l) => task.labelIds.includes(l.id))
  const doneSubtasks = task.subtasks.filter((s) => s.done).length
  const completed = !!task.completedAt

  const due = task.dueDate ? new Date(task.dueDate) : null
  const overdue = due && !completed && isPast(due) && !isToday(due)
  const dueToday = due && isToday(due)

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...dragListeners}
      onClick={() => onOpen?.(task.id)}
      className={cn(
        "card-elevated animate-in-up group relative overflow-hidden rounded-xl border border-border p-3 pl-4 text-card-foreground transition-[border-color,box-shadow,background-color,opacity] duration-150 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-[0_8px_24px_var(--glow)]",
        !isTouch && "cursor-grab active:cursor-grabbing",
        // While dragging, the source card vanishes from the column, leaving only
        // a faint dashed drop slot; the floating overlay is the visible card.
        isDragging &&
          "border-2 border-dashed border-primary/40 bg-primary/5 opacity-60 shadow-none [&>*]:invisible",
        overlay &&
          "rotate-2 scale-[1.06] cursor-grabbing glow-primary shadow-2xl ring-2 ring-primary/40",
        completed && "opacity-60",
      )}
    >
      {/* Priority accent edge */}
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-0 left-0 w-[3px]",
          task.priority === "high" && "bg-priority-high",
          task.priority === "medium" && "bg-priority-medium/50",
          task.priority === "low" && "bg-transparent",
          completed && "bg-transparent",
        )}
      />
      {taskLabels.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {taskLabels.map((l) => (
            <span
              key={l.id}
              className="rounded-full px-2 py-0.5 text-[10px] font-semibold leading-none tracking-wide"
              style={{
                backgroundColor: `${l.color}1f`,
                color: l.color,
                boxShadow: `inset 0 0 0 1px ${l.color}40`,
              }}
            >
              {l.name}
            </span>
          ))}
        </div>
      )}

      <p
        className={cn(
          "text-sm leading-snug text-pretty",
          completed && "line-through text-muted-foreground",
        )}
      >
        {task.title}
      </p>

      {(due || task.subtasks.length > 0 || task.priority !== "medium") && (
        <div className="mt-2.5 flex items-center gap-3 text-[11px] text-muted-foreground">
          <PriorityBadge priority={task.priority} />

          {due && (
            <span
              className={cn(
                "inline-flex items-center gap-1 font-mono",
                overdue && "text-destructive",
                dueToday && "text-primary",
              )}
            >
              <CalendarClock className="h-3 w-3" />
              {formatDue(due, task.hasDueTime, task.dueEnd)}
            </span>
          )}

          {task.recurrence !== "none" && (
            <Repeat className="h-3 w-3" aria-label={t("recurringTask")} />
          )}

          {task.subtasks.length > 0 && (
            <span className="inline-flex items-center gap-1 font-mono">
              <CheckSquare className="h-3 w-3" />
              {doneSubtasks}/{task.subtasks.length}
            </span>
          )}
        </div>
      )}

      {task.subtasks.length > 0 && !completed && (
        <div
          className="mt-2 h-1 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuenow={doneSubtasks}
          aria-valuemin={0}
          aria-valuemax={task.subtasks.length}
        >
          <div
            className={cn(
              "h-full rounded-full transition-all duration-300",
              doneSubtasks === task.subtasks.length ? "bg-emerald-500" : "bg-primary",
            )}
            style={{ width: `${(doneSubtasks / task.subtasks.length) * 100}%` }}
          />
        </div>
      )}
    </div>
  )
})
