import { lazy, Suspense, useEffect, useState } from "react"
import { format } from "date-fns"
import { Check, Plus, Trash2, Bot } from "lucide-react"
import { useStore } from "@/shared/lib/store"
import { useShallow } from "zustand/react/shallow"
import { useUndo } from "@/shared/lib/undo"
import { useI18n } from "@/shared/lib/i18n"
import { guard, reportError } from "@/shared/lib/errors"
import { type Priority, type Task } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Input } from "@/shared/ui/input"
import { Button } from "@/shared/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select"
import { DatePicker } from "@/shared/ui/date-picker"
import { TimePicker } from "@/shared/ui/time-picker"
import { PriorityBadge } from "@/features/kanban/components/priority-badge"
import { SubtaskList } from "./subtask-list"
// react-markdown (~117KB chunk) нужен только когда открыт диалог задачи:
// ленивый импорт убирает его из пути открытия доски.
const MarkdownDescription = lazy(() =>
  import("./markdown-description").then((m) => ({ default: m.MarkdownDescription })),
)
import { RecurrenceSection } from "./recurrence-section"
import { LabelsEditor } from "./labels-editor"
import { DependenciesEditor } from "./dependencies-editor"
import { requestAiBreakdown } from "../lib/ai-breakdown"

const PRIORITIES: Priority[] = ["high", "medium", "low"]

/** Combine a calendar day ("yyyy-MM-dd") with a "HH:mm" time into a local ISO string. */
const toIso = (day: string, hm: string) => new Date(`${day}T${hm}:00`).toISOString()

export function TaskDialog({
  taskId,
  open,
  onOpenChange,
}: {
  taskId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const task = useStore((s) => s.activeTasks.find((t) => t.id === taskId))

  if (!task) return null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Prevent Radix from auto-focusing the title input on open — otherwise the
          iOS keyboard pops up every time a task card is opened. */}
      <DialogContent className="max-w-xl" onOpenAutoFocus={(e) => e.preventDefault()}>
        <TaskDialogBody task={task} />
      </DialogContent>
    </Dialog>
  )
}

function TaskDialogBody({ task }: { task: Task }) {
  const { updateTask, addSubtask, deleteTask, toggleTaskComplete } = useStore(
    useShallow((s) => ({
      updateTask: s.updateTask,
      addSubtask: s.addSubtask,
      deleteTask: s.deleteTask,
      toggleTaskComplete: s.toggleTaskComplete,
    }))
  )
  const { pushUndo } = useUndo()
  const { t, priorityLabel } = useI18n()
  const [title, setTitle] = useState(task.title)
  const [newSubtask, setNewSubtask] = useState("")
  const [isGenerating, setIsGenerating] = useState(false)

  const handleAIGenerate = async () => {
    setIsGenerating(true)
    try {
      const breakdown = await requestAiBreakdown(task.title, task.description)
      if (breakdown.description) {
        updateTask(task.id, { description: breakdown.description })
      }
      for (const sub of breakdown.subtasks ?? []) {
        addSubtask(task.id, sub)
      }
    } catch (err) {
      console.error("AI Generation failed:", err)
      reportError(t("errorAiGenerationFailed"))
    } finally {
      setIsGenerating(false)
    }
  }

  useEffect(() => {
    setTitle(task.title)
  }, [task.id])

  const commitTitle = () => {
    const v = title.trim()
    if (v && v !== task.title) updateTask(task.id, { title: v })
    else setTitle(task.title)
  }

  const doneCount = task.subtasks.filter((s) => s.done).length

  return (
    <div className="flex flex-col gap-5">
      <DialogHeader>
        <DialogTitle className="sr-only">{t("editTask")}</DialogTitle>
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === "Enter") (e.target as HTMLInputElement).blur()
          }}
          className="h-auto border-0 bg-transparent px-0 text-lg font-semibold shadow-none focus-visible:ring-0"
          placeholder={t("taskTitle")}
        />
      </DialogHeader>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("priority")}
          </label>
          <Select
            value={task.priority}
            onValueChange={(v) => updateTask(task.id, { priority: v as Priority })}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PRIORITIES.map((p) => (
                <SelectItem key={p} value={p}>
                  <span className="flex items-center gap-2">
                    <PriorityBadge priority={p} />
                    {priorityLabel(p)}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("deadline")}
          </label>
          <DatePicker
            value={task.dueDate}
            hasTime={task.hasDueTime}
            placeholder={t("datePlaceholder")}
            onChange={({ date }) => {
              if (!date) {
                updateTask(task.id, { dueDate: null, hasDueTime: false, dueEnd: null })
                return
              }
              // Changing the day preserves any time-of-day already set.
              const day = format(new Date(date), "yyyy-MM-dd")
              if (task.hasDueTime && task.dueDate) {
                const startHM = format(new Date(task.dueDate), "HH:mm")
                const endHM = task.dueEnd ? format(new Date(task.dueEnd), "HH:mm") : null
                updateTask(task.id, {
                  dueDate: toIso(day, startHM),
                  hasDueTime: true,
                  dueEnd: endHM ? toIso(day, endHM) : null,
                })
              } else {
                updateTask(task.id, { dueDate: date, hasDueTime: false, dueEnd: null })
              }
            }}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("time")}
          </label>
          <TimePicker
            disabled={!task.dueDate}
            start={task.hasDueTime && task.dueDate ? format(new Date(task.dueDate), "HH:mm") : null}
            end={task.dueEnd ? format(new Date(task.dueEnd), "HH:mm") : null}
            onChange={(start, end) => {
              if (!task.dueDate) return
              const day = format(new Date(task.dueDate), "yyyy-MM-dd")
              if (!start) {
                // Clearing the time keeps the day but drops the time-of-day.
                updateTask(task.id, {
                  dueDate: toIso(day, "12:00"),
                  hasDueTime: false,
                  dueEnd: null,
                })
                return
              }
              updateTask(task.id, {
                dueDate: toIso(day, start),
                hasDueTime: true,
                dueEnd: end ? toIso(day, end) : null,
              })
            }}
          />
        </div>
      </div>

      <RecurrenceSection task={task} onChange={(patch) => updateTask(task.id, patch)} />

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("description")}
          </label>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleAIGenerate}
            disabled={isGenerating}
            className="h-6 gap-1.5 px-2 text-[10px] text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
          >
            <Bot className={cn("h-3.5 w-3.5", isGenerating && "animate-pulse text-primary")} />
            {isGenerating ? t("generating") : t("aiGenerate")}
          </Button>
        </div>
        <Suspense fallback={<div className="h-16 animate-pulse rounded-lg bg-accent/40" />}>
          <MarkdownDescription
            value={task.description}
            onCommit={(v) => updateTask(task.id, { description: v })}
          />
        </Suspense>
      </div>

      <LabelsEditor task={task} />

      <DependenciesEditor task={task} />

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("subtasks")}
          </label>
          {task.subtasks.length > 0 && (
            <span className="font-mono text-xs text-muted-foreground">
              {doneCount}/{task.subtasks.length}
            </span>
          )}
        </div>

        <SubtaskList task={task} />

        <div className="flex items-center gap-2 px-2">
          <Plus className="h-4 w-4 text-muted-foreground" />
          <input
            value={newSubtask}
            onChange={(e) => setNewSubtask(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === "Enter" && newSubtask.trim()) {
                addSubtask(task.id, newSubtask.trim())
                setNewSubtask("")
              }
            }}
            placeholder={t("addSubtask")}
            className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
      </div>

      <div className="flex flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            const wasCompleted = !!task.completedAt
            if (!wasCompleted) {
              const allTasks = useStore.getState().tasks
              const blockers = (task.dependencyIds ?? []).map(depId => allTasks.find(t => t.id === depId)).filter(t => t && !t.completedAt)
              if (blockers.length > 0) {
                reportError(t("taskDependencyBlocked"))
                return
              }
            }
            toggleTaskComplete(task.id)
            pushUndo({
              label: wasCompleted ? t("taskReopened") : t("taskCompleted"),
            })
          }}
          className={cn(
            "h-12 w-full justify-start text-base sm:h-8 sm:w-auto sm:justify-center sm:text-sm",
            task.completedAt ? "text-primary" : "text-muted-foreground",
          )}
        >
          {/* Not a real Checkbox: Radix renders a <button>, which cannot nest inside Button. */}
          <span
            aria-hidden="true"
            className={cn(
              "flex h-4 w-4 items-center justify-center rounded-sm border",
              task.completedAt
                ? "border-primary bg-primary text-primary-foreground"
                : "border-muted-foreground/50",
            )}
          >
            {task.completedAt && <Check className="h-3 w-3" strokeWidth={3} />}
          </span>
          {task.completedAt ? t("completed") : t("markDone")}
        </Button>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              deleteTask(task.id)
              pushUndo({
                label: `«${task.title}» ${t("taskDeletedSuffix")}`,
              })
            }}
            className="h-12 w-full justify-start text-base text-destructive hover:bg-destructive/10 sm:h-8 sm:w-auto sm:justify-center sm:text-sm"
          >
            <Trash2 className="h-4 w-4" />
            {t("delete")}
          </Button>
        </div>
      </div>
    </div>
  )
}
