import { memo, useState } from "react"
import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { CalendarClock, CheckSquare, Repeat, Check, Link2 as LinkIcon } from "lucide-react"
import { isPast, isToday } from "date-fns"
import { useStore } from "@/shared/lib/store"
import { useIsTouch } from "@/shared/lib/use-is-touch"
import { useI18n } from "@/shared/lib/i18n"
import { formatDue } from "@/shared/lib/dates"
import type { Task } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import { PriorityBadge } from "@/features/kanban/components/priority-badge"
import { reportError } from "@/shared/lib/errors"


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
  const updateTask = useStore((s) => s.updateTask)
  const toggleTaskComplete = useStore((s) => s.toggleTaskComplete)
  const toggleSubtask = useStore((s) => s.toggleSubtask)

  const { t } = useI18n()
  const isTouch = useIsTouch()
  const [activeDropdown, setActiveDropdown] = useState<'due' | 'subtasks' | null>(null)
  const [localShake, setLocalShake] = useState(false)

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
    transition,
  }

  const taskLabels = labels.filter((l) => task.labelIds.includes(l.id))
  const doneSubtasks = task.subtasks.filter((s) => s.done).length
  const completed = !!task.completedAt

  const due = task.dueDate ? new Date(task.dueDate) : null
  const overdue = due && !completed && isPast(due) && !isToday(due)
  const dueToday = due && isToday(due)

  // Stale check: not completed and created more than 7 days ago
  const isStale = !completed && new Date().getTime() - new Date(task.createdAt).getTime() > 7 * 24 * 60 * 60 * 1000

  const allTasks = useStore((s) => s.tasks)
  const dependencyTasks = (task.dependencyIds ?? []).map(depId => allTasks.find(t => t.id === depId)).filter((t): t is Task => !!t)
  const activeBlockers = dependencyTasks.filter(t => !t.completedAt)
  const isBlocked = activeBlockers.length > 0

  const cyclePriority = (e: React.MouseEvent) => {
    e.stopPropagation()
    const priorities: ("low" | "medium" | "high")[] = ["low", "medium", "high"]
    const currentIdx = priorities.indexOf(task.priority)
    const nextIdx = (currentIdx + 1) % priorities.length
    updateTask(task.id, { priority: priorities[nextIdx] })
  }

  const setQuickDue = (days: number | null) => {
    if (days === null) {
      updateTask(task.id, { dueDate: null })
    } else {
      const d = new Date()
      d.setDate(d.getDate() + days)
      updateTask(task.id, { dueDate: d.toISOString() })
    }
    setActiveDropdown(null)
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...dragListeners}
      onClick={() => onOpen?.(task.id)}
      onMouseLeave={() => setActiveDropdown(null)}
      className={cn(
        "card-elevated animate-in-up group relative overflow-hidden rounded-xl border border-border p-3 pl-4 text-card-foreground transition-all duration-150 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-[0_8px_24px_var(--glow)]",
        localShake && "animate-shake border-destructive/80 shadow-[0_0_20px_rgba(239,68,68,0.2)]",
        !isTouch && "cursor-grab active:cursor-grabbing",
        // While dragging, the source card vanishes from the column, leaving only
        // a faint dashed drop slot; the floating overlay is the visible card.
        isDragging &&
          "border-2 border-dashed border-primary/40 bg-primary/5 opacity-60 shadow-none [&>*]:invisible scale-[0.98]",
        overlay &&
          "rotate-3 scale-[1.08] cursor-grabbing shadow-[0_20px_40px_rgba(16,185,129,0.25)] ring-2 ring-primary/60 border-primary/40 z-50 transition-transform duration-200",
        completed && "opacity-60",
        isStale && "opacity-80 border-dashed border-muted-foreground/30 bg-muted/15 [filter:grayscale(12%)]",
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

      {/* Quick Actions Toolbar */}
      {!overlay && (
        <div
          className="absolute right-2 top-2 z-20 flex items-center gap-1 rounded-lg border border-border/80 bg-background/95 p-1 opacity-0 shadow-lg backdrop-blur-md transition-opacity duration-200 group-hover:opacity-100"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Complete Button */}
          <button
            onClick={(e) => {
              e.stopPropagation()
              const wasCompleted = completed
              if (!wasCompleted) {
                if (activeBlockers.length > 0) {
                  setLocalShake(true)
                  setTimeout(() => setLocalShake(false), 500)
                  reportError(t("taskDependencyBlocked"))
                  return
                }
              }
              toggleTaskComplete(task.id)
            }}
            title={completed ? "Mark incomplete" : "Mark complete"}
            className={cn(
              "flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors",
              completed && "text-emerald-500 hover:text-emerald-600"
            )}
          >
            <Check className="h-3.5 w-3.5" />
          </button>

          {/* Priority Cycle Button */}
          <button
            onClick={cyclePriority}
            title={`Cycle Priority (Current: ${task.priority})`}
            className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-muted transition-colors"
          >
            <span className={cn(
              "h-2.5 w-2.5 rounded-full transition-all duration-300",
              task.priority === "high" && "bg-priority-high shadow-[0_0_8px_var(--priority-high)] scale-110",
              task.priority === "medium" && "bg-priority-medium shadow-[0_0_8px_var(--priority-medium)]",
              task.priority === "low" && "bg-priority-low"
            )} />
          </button>

          {/* Due Date Button */}
          <div className="relative">
            <button
              onClick={(e) => {
                e.stopPropagation()
                setActiveDropdown(activeDropdown === 'due' ? null : 'due')
              }}
              title="Quick Due Date"
              className={cn(
                "flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors",
                activeDropdown === 'due' && "bg-muted text-foreground"
              )}
            >
              <CalendarClock className="h-3.5 w-3.5" />
            </button>

            {activeDropdown === 'due' && (
              <div className="absolute right-0 top-7 z-30 w-36 rounded-xl border border-border/80 bg-popover p-1.5 shadow-xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-100">
                <button
                  onClick={() => setQuickDue(0)}
                  className="flex w-full items-center rounded-lg px-2 py-1.5 text-left text-xs hover:bg-muted transition-colors"
                >
                  Today
                </button>
                <button
                  onClick={() => setQuickDue(1)}
                  className="flex w-full items-center rounded-lg px-2 py-1.5 text-left text-xs hover:bg-muted transition-colors"
                >
                  Tomorrow
                </button>
                <button
                  onClick={() => setQuickDue(7)}
                  className="flex w-full items-center rounded-lg px-2 py-1.5 text-left text-xs hover:bg-muted transition-colors"
                >
                  Next Week
                </button>
                {task.dueDate && (
                  <button
                    onClick={() => setQuickDue(null)}
                    className="flex w-full items-center rounded-lg px-2 py-1.5 text-left text-xs text-destructive hover:bg-destructive/10 transition-colors"
                  >
                    Clear Due Date
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Subtasks Dropdown Button */}
          {task.subtasks.length > 0 && (
            <div className="relative">
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  setActiveDropdown(activeDropdown === 'subtasks' ? null : 'subtasks')
                }}
                title="Quick Subtasks"
                className={cn(
                  "flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors",
                  activeDropdown === 'subtasks' && "bg-muted text-foreground"
                )}
              >
                <CheckSquare className="h-3.5 w-3.5" />
              </button>

              {activeDropdown === 'subtasks' && (
                <div className="absolute right-0 top-7 z-30 w-56 rounded-xl border border-border/80 bg-popover p-2 shadow-xl backdrop-blur-md max-h-48 overflow-y-auto animate-in fade-in zoom-in-95 duration-100">
                  <div className="mb-1 px-1 text-[10px] font-medium text-muted-foreground uppercase tracking-wider">Subtasks</div>
                  {task.subtasks.map((st) => (
                    <label
                      key={st.id}
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-muted cursor-pointer transition-colors text-xs text-left"
                    >
                      <input
                        type="checkbox"
                        checked={st.done}
                        onChange={(e) => {
                          e.stopPropagation()
                          toggleSubtask(st.id, !st.done)
                        }}
                        className="rounded border-muted text-primary focus:ring-primary h-3.5 w-3.5"
                      />
                      <span className={cn(
                        "truncate flex-1",
                        st.done && "line-through text-muted-foreground"
                      )}>
                        {st.title}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {taskLabels.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1 pr-14">
          {taskLabels.map((l) => (
            <span
              key={l.id}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold leading-none tracking-wide transition-all hover:scale-105"
              style={{
                backgroundColor: `${l.color}15`,
                color: l.color,
                border: `1px solid ${l.color}25`,
                textShadow: `0 0 4px ${l.color}15`,
              }}
            >
              <span className="h-1 w-1 rounded-full" style={{ backgroundColor: l.color }} />
              {l.name}
            </span>
          ))}
        </div>
      )}

      <p
        className={cn(
          "text-sm leading-snug text-pretty pr-6",
          completed && "line-through text-muted-foreground",
        )}
      >
        {task.title}
      </p>

      {(due || task.subtasks.length > 0 || task.priority !== "medium" || isStale || dependencyTasks.length > 0) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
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

          {dependencyTasks.length > 0 && (
            <span className={cn(
              "inline-flex items-center gap-1 font-mono text-[10px] px-1.5 py-0.2 rounded-full border transition-all",
              isBlocked 
                ? "bg-amber-500/10 text-amber-500 border-amber-500/20 shadow-[0_0_8px_rgba(245,158,11,0.05)]"
                : "bg-emerald-500/10 text-emerald-500 border-emerald-500/20"
            )}>
              <LinkIcon className="h-3 w-3 shrink-0" />
              {isBlocked ? `${activeBlockers.length} Blocked` : "Ready"}
            </span>
          )}

          {isStale && (
            <span className="inline-flex items-center gap-1 text-[9px] font-semibold text-amber-500/90 bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 rounded-full">
              Stale
            </span>
          )}
        </div>
      )}

      {task.subtasks.length > 0 && !completed && (
        <div
          className="mt-2 h-1 overflow-hidden rounded-full bg-muted/40 relative"
          role="progressbar"
          aria-valuenow={doneSubtasks}
          aria-valuemin={0}
          aria-valuemax={task.subtasks.length}
        >
          <div
            className={cn(
              "h-full rounded-full transition-all duration-500 relative",
              doneSubtasks === task.subtasks.length
                ? "bg-gradient-to-r from-emerald-400 to-teal-500 shadow-[0_0_8px_rgba(16,185,129,0.6)]"
                : "bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500 shadow-[0_0_8px_rgba(139,92,246,0.6)]"
            )}
            style={{ width: `${(doneSubtasks / task.subtasks.length) * 100}%` }}
          >
            {/* Neon light overlay animation */}
            <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent animate-shimmer" style={{ backgroundSize: '200% 100%' }} />
          </div>
        </div>
      )}
    </div>
  )
})
