import { useEffect, useState } from "react"
import { format } from "date-fns"
import { Check, Plus, Tag, Trash2, X } from "lucide-react"
import { useStore } from "@/lib/store"
import { useUndo } from "@/lib/undo"
import { useI18n } from "@/lib/i18n"
import {
  LABEL_COLORS,
  type Priority,
  type Recurrence,
  type Task,
} from "@/lib/types"
import { cn } from "@/lib/utils"
import { computeNextDue } from "@/lib/recurrence"
import { formatDue } from "@/lib/dates"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { DatePicker } from "@/components/ui/date-picker"
import { TimePicker } from "@/components/ui/time-picker"
import { PriorityBadge } from "@/components/priority-badge"
import { SubtaskList } from "./subtask-list"
import { MarkdownDescription } from "./markdown-description"

const PRIORITIES: Priority[] = ["high", "medium", "low"]
const RECURRENCES: Recurrence[] = ["none", "daily", "weekly", "monthly"]
// Monday-first display order; `day` is the JS getDay() value (0=Sun … 6=Sat).
const WEEKDAYS = [
  { day: 1, key: "wdMon" },
  { day: 2, key: "wdTue" },
  { day: 3, key: "wdWed" },
  { day: 4, key: "wdThu" },
  { day: 5, key: "wdFri" },
  { day: 6, key: "wdSat" },
  { day: 0, key: "wdSun" },
] as const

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
  const store = useStore()
  const task = store.activeTasks.find((t) => t.id === taskId)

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
  const store = useStore()
  const { pushUndo } = useUndo()
  const { t, priorityLabel, recurrenceLabel } = useI18n()
  const [title, setTitle] = useState(task.title)
  const [newSubtask, setNewSubtask] = useState("")

  useEffect(() => {
    setTitle(task.title)
  }, [task.id])

  const commitTitle = () => {
    const v = title.trim()
    if (v && v !== task.title) store.updateTask(task.id, { title: v })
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
            onValueChange={(v) => store.updateTask(task.id, { priority: v as Priority })}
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
                store.updateTask(task.id, { dueDate: null, hasDueTime: false, dueEnd: null })
                return
              }
              // Changing the day preserves any time-of-day already set.
              const day = format(new Date(date), "yyyy-MM-dd")
              if (task.hasDueTime && task.dueDate) {
                const startHM = format(new Date(task.dueDate), "HH:mm")
                const endHM = task.dueEnd ? format(new Date(task.dueEnd), "HH:mm") : null
                store.updateTask(task.id, {
                  dueDate: toIso(day, startHM),
                  hasDueTime: true,
                  dueEnd: endHM ? toIso(day, endHM) : null,
                })
              } else {
                store.updateTask(task.id, { dueDate: date, hasDueTime: false, dueEnd: null })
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
                store.updateTask(task.id, {
                  dueDate: toIso(day, "12:00"),
                  hasDueTime: false,
                  dueEnd: null,
                })
                return
              }
              store.updateTask(task.id, {
                dueDate: toIso(day, start),
                hasDueTime: true,
                dueEnd: end ? toIso(day, end) : null,
              })
            }}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t("recurrence")}
        </label>
        <Select
          value={task.recurrence}
          onValueChange={(v) => store.updateTask(task.id, { recurrence: v as Recurrence })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RECURRENCES.map((r) => (
              <SelectItem key={r} value={r}>
                {recurrenceLabel(r)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {task.recurrence !== "none" && (
          <div className="mt-1 flex flex-col gap-3">
            {!task.dueDate && (
              <p className="text-[11px] text-muted-foreground">{t("recurrenceNeedsDate")}</p>
            )}

            {/* Interval — "каждые N дн./нед./мес.". Hidden when daily uses weekdays. */}
            {!(task.recurrence === "daily" && task.recurrenceDays.length > 0) && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-muted-foreground">{t("every")}</span>
                <Input
                  type="number"
                  min={1}
                  max={99}
                  value={task.recurrenceInterval}
                  onChange={(e) => {
                    const n = Math.max(1, Math.min(99, Number.parseInt(e.target.value, 10) || 1))
                    store.updateTask(task.id, { recurrenceInterval: n })
                  }}
                  className="h-8 w-16"
                />
                <span className="text-[11px] text-muted-foreground">
                  {task.recurrence === "daily"
                    ? t("unitDays")
                    : task.recurrence === "weekly"
                      ? t("unitWeeks")
                      : t("unitMonths")}
                </span>
              </div>
            )}

            {/* Weekday selector — available for daily ("по будням") and weekly. */}
            {(task.recurrence === "daily" || task.recurrence === "weekly") && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] text-muted-foreground">{t("repeatOn")}</span>
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAYS.map(({ day, key }) => {
                    const active = task.recurrenceDays.includes(day)
                    return (
                      <button
                        key={day}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          const next = active
                            ? task.recurrenceDays.filter((d) => d !== day)
                            : [...task.recurrenceDays, day]
                          store.updateTask(task.id, { recurrenceDays: next })
                        }}
                        className={cn(
                          "h-8 w-9 rounded-md border text-xs font-medium transition-colors",
                          active
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-input text-muted-foreground hover:border-ring hover:text-foreground",
                        )}
                      >
                        {t(key)}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {/* End condition: never / on a date / after N repetitions. */}
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] text-muted-foreground">{t("ends")}</span>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={
                    task.recurrenceEnd ? "date" : task.recurrenceCount != null ? "count" : "never"
                  }
                  onValueChange={(mode) => {
                    if (mode === "never")
                      store.updateTask(task.id, { recurrenceEnd: null, recurrenceCount: null })
                    else if (mode === "date")
                      store.updateTask(task.id, {
                        recurrenceEnd: task.dueDate ?? new Date().toISOString(),
                        recurrenceCount: null,
                      })
                    else
                      store.updateTask(task.id, {
                        recurrenceEnd: null,
                        recurrenceCount: task.recurrenceCount ?? 5,
                      })
                  }}
                >
                  <SelectTrigger className="h-8 w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="never">{t("endNever")}</SelectItem>
                    <SelectItem value="date">{t("endOnDate")}</SelectItem>
                    <SelectItem value="count">{t("endAfter")}</SelectItem>
                  </SelectContent>
                </Select>

                {task.recurrenceEnd && (
                  <div className="min-w-40">
                    <DatePicker
                      value={task.recurrenceEnd}
                      placeholder={t("datePlaceholder")}
                      onChange={({ date }) =>
                        store.updateTask(task.id, { recurrenceEnd: date })
                      }
                    />
                  </div>
                )}

                {task.recurrenceCount != null && (
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min={1}
                      max={365}
                      value={task.recurrenceCount}
                      onChange={(e) => {
                        const n = Math.max(
                          1,
                          Math.min(365, Number.parseInt(e.target.value, 10) || 1),
                        )
                        store.updateTask(task.id, { recurrenceCount: n })
                      }}
                      className="h-8 w-16"
                    />
                    <span className="text-[11px] text-muted-foreground">{t("occurrences")}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Live preview of the next occurrence (or a note that the series ends). */}
            {task.dueDate && (
              <p className="text-[11px] text-muted-foreground">
                {(() => {
                  const next = computeNextDue(task)
                  return next
                    ? `${t("nextOccurrence")}: ${formatDue(next.toISOString(), task.hasDueTime)}`
                    : t("seriesEnded")
                })()}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t("description")}
        </label>
        <MarkdownDescription
          value={task.description}
          onCommit={(v) => store.updateTask(task.id, { description: v })}
        />
      </div>

      <LabelsEditor task={task} />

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
                store.addSubtask(task.id, newSubtask.trim())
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
            store.toggleTaskComplete(task.id)
            pushUndo({
              label: wasCompleted ? t("taskReopened") : t("taskCompleted"),
              undo: () => store.toggleTaskComplete(task.id),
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
              store.deleteTask(task.id)
              pushUndo({
                label: `«${task.title}» ${t("taskDeletedSuffix")}`,
                undo: () => store.restoreTask(task.id),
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

function LabelsEditor({ task }: { task: Task }) {
  const store = useStore()
  const { t } = useI18n()
  const [newName, setNewName] = useState("")
  const [newColor, setNewColor] = useState(LABEL_COLORS[0])

  const toggleLabel = (labelId: string) => {
    const has = task.labelIds.includes(labelId)
    const next = has
      ? task.labelIds.filter((id) => id !== labelId)
      : [...task.labelIds, labelId]
    store.setTaskLabels(task.id, next)
  }

  const activeLabels = store.labels.filter((l) => task.labelIds.includes(l.id))

  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {t("labels")}
      </label>
      <div className="flex flex-wrap items-center gap-1.5">
        {activeLabels.map((l) => (
          <span
            key={l.id}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
            style={{ backgroundColor: `${l.color}22`, color: l.color }}
          >
            {l.name}
            <button onClick={() => toggleLabel(l.id)} aria-label={t("removeLabel")}>
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}

        <Popover>
          <PopoverTrigger asChild>
            <button className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-foreground hover:text-foreground">
              <Tag className="h-3 w-3" />
              {t("label")}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64">
            <div className="flex flex-col gap-1">
              {store.labels.map((l) => (
                <button
                  key={l.id}
                  onClick={() => toggleLabel(l.id)}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-accent"
                >
                  <span
                    className="h-3 w-3 rounded-full"
                    style={{ backgroundColor: l.color }}
                  />
                  <span className="flex-1 text-left">{l.name}</span>
                  {task.labelIds.includes(l.id) && (
                    <span className="text-primary">✓</span>
                  )}
                </button>
              ))}
            </div>

            <div className="mt-2 border-t border-border pt-2">
              <div className="flex items-center gap-1.5 pb-2">
                {LABEL_COLORS.map((c) => (
                  <button
                    key={c}
                    onClick={() => setNewColor(c)}
                    className={cn(
                      "h-4 w-4 rounded-full border-2 transition-transform hover:scale-110",
                      newColor === c ? "border-foreground" : "border-transparent",
                    )}
                    style={{ backgroundColor: c }}
                    aria-label={`${t("color")} ${c}`}
                  />
                ))}
              </div>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === "Enter" && newName.trim()) {
                    const id = await store.createLabel(newName.trim(), newColor)
                    store.setTaskLabels(task.id, [...task.labelIds, id])
                    setNewName("")
                  }
                }}
                placeholder={t("newLabel")}
                className="h-8"
              />
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}
