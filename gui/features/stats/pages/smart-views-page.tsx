import { useMemo, useState } from "react"
import { useShallow } from "zustand/react/shallow"
import { isToday, isPast, isThisWeek, isFuture, startOfDay } from "date-fns"
import { motion, AnimatePresence } from "motion/react"
import { CalendarClock, CheckSquare2, Clock, Flame, Inbox, Plus } from "lucide-react"
import { useStore } from "@/shared/lib/store"
import { useUndo } from "@/shared/lib/undo"
import { useI18n, type TranslationKey } from "@/shared/lib/i18n"
import type { Task } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import { Button } from "@/shared/ui/button"
import { TaskCard } from "@/features/kanban/components/task-card"
import { SwipeableCard } from "@/features/kanban/components/swipeable-card"
import { TaskDialog } from "@/features/kanban/components/task-dialog"
import { QuickAddDialog } from "@/shared/components/quick-add-dialog"

type ViewId = "today" | "overdue" | "week" | "no-date" | "completed"

interface ViewDef {
  id: ViewId
  labelKey: TranslationKey
  icon: React.ReactNode
  accent: string
  filter: (t: Task) => boolean
}

const VIEWS: ViewDef[] = [
  {
    id: "today",
    labelKey: "today",
    icon: <CalendarClock className="h-4 w-4" />,
    accent: "text-primary",
    filter: (t) =>
      !t.archivedAt &&
      !t.deletedAt &&
      !t.completedAt &&
      !!t.dueDate &&
      isToday(new Date(t.dueDate)),
  },
  {
    id: "overdue",
    labelKey: "overdue",
    icon: <Flame className="h-4 w-4" />,
    accent: "text-destructive",
    filter: (t) =>
      !t.archivedAt &&
      !t.deletedAt &&
      !t.completedAt &&
      !!t.dueDate &&
      isPast(startOfDay(new Date(t.dueDate))) &&
      !isToday(new Date(t.dueDate)),
  },
  {
    id: "week",
    labelKey: "thisWeek",
    icon: <Clock className="h-4 w-4" />,
    accent: "text-amber-400",
    filter: (t) =>
      !t.archivedAt &&
      !t.deletedAt &&
      !t.completedAt &&
      !!t.dueDate &&
      isThisWeek(new Date(t.dueDate), { weekStartsOn: 1 }) &&
      isFuture(new Date(t.dueDate)) &&
      !isToday(new Date(t.dueDate)),
  },
  {
    id: "no-date",
    labelKey: "noDate",
    icon: <Inbox className="h-4 w-4" />,
    accent: "text-muted-foreground",
    filter: (t) =>
      !t.archivedAt && !t.deletedAt && !t.completedAt && !t.dueDate,
  },
  {
    id: "completed",
    labelKey: "completed",
    icon: <CheckSquare2 className="h-4 w-4" />,
    accent: "text-emerald-400",
    filter: (t) => !t.archivedAt && !t.deletedAt && !!t.completedAt,
  },
]

const container = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.04 },
  },
}
const itemVariant = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { type: "spring" as const, stiffness: 360, damping: 30 } },
}

export function SmartViewsPage() {
  const { tasks, boards, toggleTaskComplete, deleteTask, restoreTask } = useStore(
    useShallow((s) => ({
      tasks: s.tasks,
      boards: s.boards,
      toggleTaskComplete: s.toggleTaskComplete,
      deleteTask: s.deleteTask,
      restoreTask: s.restoreTask,
    }))
  )
  const { pushUndo } = useUndo()
  const { t } = useI18n()
  const [activeView, setActiveView] = useState<ViewId>("today")
  const [openTaskId, setOpenTaskId] = useState<string | null>(null)
  const [quickAddOpen, setQuickAddOpen] = useState(false)

  // Prefill the due date with today when adding from the "Today" view.
  const quickAddDue = useMemo(() => {
    if (activeView !== "today") return null
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    return d.toISOString()
  }, [activeView])

  const view = VIEWS.find((v) => v.id === activeView)!

  const filtered = useMemo(
    () =>
      tasks
        .filter(view.filter)
        .sort((a, b) => {
          // Sort by due date, then priority, then creation
          if (a.dueDate && b.dueDate)
            return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime()
          if (a.dueDate) return -1
          if (b.dueDate) return 1
          return 0
        }),
    [tasks, view],
  )

  const boardName = (boardId: string) =>
    boards.find((b) => b.id === boardId)?.name ?? t("unknownBoard")

  return (
    <div className="ambient-glow flex h-full flex-col overflow-hidden">
      <header data-tauri-drag-region className="pt-safe flex min-h-header shrink-0 items-center gap-3 border-b border-border/60 px-4 md:px-6">
        <h1 className="text-base font-bold tracking-tight">Todo</h1>
        <Button
          size="sm"
          className="ml-auto hidden gap-1.5 md:inline-flex"
          onClick={() => setQuickAddOpen(true)}
        >
          <Plus className="h-4 w-4" />
          {t("addTask")}
        </Button>
      </header>

      {/* View tabs */}
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border/40 px-4 py-2 scrollbar-none">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            onClick={() => setActiveView(v.id)}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
              activeView === v.id
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <span className={activeView === v.id ? "text-primary" : v.accent}>
              {v.icon}
            </span>
            {t(v.labelKey)}
            <span className="ml-0.5 rounded-full bg-accent px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              {tasks.filter(v.filter).length}
            </span>
          </button>
        ))}
      </div>

      {/* Task list */}
      <div className="flex-1 overflow-y-auto p-4 md:px-6">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeView}
            variants={container}
            initial="hidden"
            animate="show"
            className="flex flex-col gap-2"
          >
            {filtered.length === 0 && (
              <motion.div
                variants={itemVariant}
                className="flex flex-col items-center justify-center gap-3 py-20 text-muted-foreground"
              >
                <span className={cn("opacity-40", view.accent)}>{view.icon}</span>
                <p className="text-sm">{t("emptyGood")}</p>
              </motion.div>
            )}

            {filtered.map((task) => (
              <motion.div key={task.id} variants={itemVariant} layout>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    {/* Swipe right → complete/reopen, swipe left → delete */}
                    <SwipeableCard
                      completedAt={task.completedAt}
                      leftAction="delete"
                      onSwipeRight={() => {
                        toggleTaskComplete(task.id)
                        pushUndo({
                          label: task.completedAt ? t("taskReopened") : t("taskCompleted"),
                          undo: () => toggleTaskComplete(task.id),
                        })
                      }}
                      onSwipeLeft={() => {
                        deleteTask(task.id)
                        pushUndo({
                          label: `«${task.title}» ${t("taskDeletedSuffix")}`,
                          undo: () => restoreTask(task.id),
                        })
                      }}
                    >
                      <TaskCard
                        task={task}
                        onOpen={(id) => setOpenTaskId(id)}
                      />
                    </SwipeableCard>
                  </div>
                  <div className="shrink-0 rounded-full border border-border bg-accent/50 px-2 py-0.5 text-[10px] text-muted-foreground">
                    {boardName(task.boardId)}
                  </div>
                </div>
              </motion.div>
            ))}
          </motion.div>
        </AnimatePresence>
      </div>

      <TaskDialog
        taskId={openTaskId}
        open={!!openTaskId}
        onOpenChange={(o) => !o && setOpenTaskId(null)}
      />

      <QuickAddDialog
        open={quickAddOpen}
        onOpenChange={setQuickAddOpen}
        initialDue={quickAddDue}
      />

      {/* Плавающая кнопка добавления — только для мобильной версии */}
      <button
        type="button"
        onClick={() => setQuickAddOpen(true)}
        aria-label={t("addTask")}
        className="press fixed bottom-[calc(env(safe-area-inset-bottom)+26px)] right-4 z-30 flex h-11 w-11 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/40 ring-1 ring-primary-foreground/15 transition-all duration-200 hover:shadow-xl hover:shadow-primary/50 active:scale-90 md:hidden"
      >
        <Plus className="h-5 w-5" strokeWidth={2.5} />
      </button>
    </div>
  )
}
