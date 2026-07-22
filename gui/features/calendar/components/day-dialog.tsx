import { useState } from "react"
import { motion } from "motion/react"
import { format } from "date-fns"
import { CalendarDays, Plus } from "lucide-react"
import { useShallow } from "zustand/react/shallow"
import { useStore } from "@/shared/lib/store"
import { type CalendarEvent, type Task } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import { useI18n } from "@/shared/lib/i18n"
import { Button } from "@/shared/ui/button"
import { Checkbox } from "@/shared/ui/checkbox"
import { Input } from "@/shared/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { priorityColor } from "@/features/kanban/components/priority-badge"

export function DayDialog({
  day,
  open,
  tasks,
  events,
  calendarColors,
  onOpenChange,
  onOpenTask,
}: {
  day: Date | null
  open: boolean
  tasks: Task[]
  events: CalendarEvent[]
  calendarColors?: Map<string, string>
  onOpenChange: (open: boolean) => void
  onOpenTask: (id: string) => void
}) {
  const { toggleTaskComplete, boards, columns, addTask } = useStore(
    useShallow((s) => ({
      toggleTaskComplete: s.toggleTaskComplete,
      boards: s.boards,
      columns: s.columns,
      addTask: s.addTask,
    }))
  )
  const { t, priorityLabel, dateLocale } = useI18n()
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useState("")
  const [boardId, setBoardId] = useState<string>("")

  if (!day) return null

  const boardName = (id: string) => boards.find((b) => b.id === id)?.name ?? ""

  const effectiveBoardId = boardId || boards[0]?.id || ""
  // New tasks land in the first column of the selected board.
  const targetColumn = columns
    .filter((c) => c.boardId === effectiveBoardId)
    .sort((a, b) => a.position - b.position)[0]

  const submit = async () => {
    const trimmed = title.trim()
    if (!trimmed || !targetColumn) return
    await addTask({
      columnId: targetColumn.id,
      boardId: effectiveBoardId,
      title: trimmed,
      dueDate: format(day, "yyyy-MM-dd"),
    })
    setTitle("")
    setAdding(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <motion.div
          initial={{ opacity: 0, y: 10, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: "spring", stiffness: 420, damping: 30, mass: 0.6 }}
          className="flex flex-col gap-4"
        >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 capitalize">
            <CalendarDays className="h-4 w-4 text-primary" />
            {format(day, "EEEE, d MMMM yyyy", { locale: dateLocale })}
          </DialogTitle>
        </DialogHeader>

        <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto">
          {events.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t("eventsSection")}
              </h3>
              {events.map((event) => {
                const color = calendarColors?.get(event.calendarId) ?? "#4c9aff"
                return (
                  <div
                    key={event.id}
                    className="flex items-center gap-2.5 rounded-lg border p-2.5"
                    style={{
                      borderColor: `${color}40`,
                      backgroundColor: `${color}10`,
                    }}
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-sm"
                      style={{ backgroundColor: color }}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium" style={{ color }}>
                        {event.title}
                      </p>
                      {!event.allDay && (
                        <p className="text-xs text-muted-foreground">
                          {format(new Date(event.start), "HH:mm")}
                          {event.end && ` — ${format(new Date(event.end), "HH:mm")}`}
                        </p>
                      )}
                    </div>
                  </div>
                )
              })}
            </section>
          )}

          <section className="flex flex-col gap-1.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t("tasksSection")}{tasks.length > 0 && ` (${tasks.length})`}
            </h3>
            {tasks.length === 0 && (
              <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
                {t("noTasksDay")}
              </p>
            )}
            {tasks.map((task) => (
              <div
                key={task.id}
                className="group flex items-start gap-2.5 rounded-lg border border-border bg-card p-2.5 transition-colors hover:border-primary/40"
              >
                <Checkbox
                  checked={task.completedAt !== null}
                  onCheckedChange={() => toggleTaskComplete(task.id)}
                  aria-label={
                    task.completedAt ? t("markIncomplete") : t("markDone")
                  }
                  className="mt-0.5"
                />
                <button
                  onClick={() => onOpenTask(task.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p
                    className={cn(
                      "truncate text-sm font-medium",
                      task.completedAt && "text-muted-foreground line-through",
                    )}
                  >
                    {task.title}
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: priorityColor(task.priority) }}
                    />
                    {priorityLabel(task.priority)}
                    {boardName(task.boardId) && <> · {boardName(task.boardId)}</>}
                  </p>
                </button>
              </div>
            ))}
          </section>
        </div>

        {adding ? (
          <div className="flex flex-col gap-2">
            <Input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("taskTitlePlaceholder")}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === "Enter") submit()
                if (e.key === "Escape") {
                  e.stopPropagation()
                  setAdding(false)
                }
              }}
            />
            {boards.length > 1 && (
              <Select value={effectiveBoardId} onValueChange={setBoardId}>
                <SelectTrigger aria-label={t("board")}>
                  <SelectValue placeholder={t("board")} />
                </SelectTrigger>
                <SelectContent>
                  {boards.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={submit}
                disabled={!title.trim() || !targetColumn}
                className="flex-1"
              >
                {t("add")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setAdding(false)}
              >
                {t("cancel")}
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setAdding(true)}
            className="w-full"
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            {t("addTask")}
          </Button>
        )}
        </motion.div>
      </DialogContent>
    </Dialog>
  )
}
