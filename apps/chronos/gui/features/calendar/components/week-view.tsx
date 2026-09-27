import {
  addDays,
  eachDayOfInterval,
  endOfWeek,
  format,
  isToday,
  startOfWeek,
} from "date-fns"
import { type CalendarEvent, type Task } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import { useI18n } from "@/shared/lib/i18n"
import { priorityColor } from "@/features/kanban/components/priority-badge"

export function WeekView({
  cursor,
  tasksByDay,
  eventsByDay,
  calendarColors,
  onOpenTask,
  onAddOnDay,
}: {
  cursor: Date
  tasksByDay: Map<string, Task[]>
  eventsByDay?: Map<string, CalendarEvent[]>
  calendarColors?: Map<string, string>
  onOpenTask: (id: string) => void
  onAddOnDay: (day: Date) => void
}) {
  const { t, priorityLabel, dateLocale } = useI18n()
  const start = startOfWeek(cursor, { weekStartsOn: 1 })
  const days = eachDayOfInterval({
    start,
    end: endOfWeek(cursor, { weekStartsOn: 1 }),
  })
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    format(addDays(start, i), "EEEEEE", { locale: dateLocale }),
  )

  return (
    <div className="grid flex-1 grid-cols-7 overflow-hidden">
      {days.map((day, i) => {
        const key = format(day, "yyyy-MM-dd")
        const dayTasks = tasksByDay.get(key) ?? []
        const dayEvents = eventsByDay?.get(key) ?? []
        const today = isToday(day)

        return (
          <div
            key={key}
            className={cn(
              "group flex min-h-0 flex-col border-b border-border",
              i < 6 && "border-r",
            )}
            onDoubleClick={() => onAddOnDay(day)}
          >
            <div className="flex items-center justify-between border-b border-border px-2 py-2">
              <div className="flex flex-col">
                <span className="text-xs uppercase tracking-wider text-muted-foreground">
                  {weekdays[i]}
                </span>
                <span
                  className={cn(
                    "flex h-7 w-7 items-center justify-center rounded-full text-sm font-medium",
                    today && "bg-primary text-primary-foreground",
                  )}
                >
                  {format(day, "d")}
                </span>
              </div>
              <button
                onClick={() => onAddOnDay(day)}
                className="text-sm text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100"
                aria-label={t("addTask")}
              >
                +
              </button>
            </div>

            <div className="flex flex-1 flex-col gap-1.5 overflow-y-auto p-1.5 no-scrollbar">
              {dayEvents.map((event) => {
                const color = calendarColors?.get(event.calendarId) ?? "#4c9aff"
                return (
                  <div
                    key={event.id}
                    className="flex flex-col gap-0.5 rounded-md border p-2"
                    style={{
                      borderColor: `${color}40`,
                      backgroundColor: `${color}10`,
                    }}
                    title={event.description || event.title}
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 shrink-0 rounded-sm"
                        style={{ backgroundColor: color }}
                      />
                      <span className="truncate text-xs font-medium" style={{ color }}>
                        {event.title}
                      </span>
                    </div>
                    {!event.allDay && (
                      <span className="text-[10px] text-muted-foreground">
                        {format(new Date(event.start), "HH:mm")}
                      </span>
                    )}
                  </div>
                )
              })}
              {dayTasks.map((task) => (
                <button
                  key={task.id}
                  onClick={() => onOpenTask(task.id)}
                  className={cn(
                    "flex flex-col gap-1 rounded-md border border-border bg-card p-2 text-left transition-colors hover:border-primary/50",
                    task.completedAt && "opacity-50",
                  )}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: priorityColor(task.priority) }}
                      title={priorityLabel(task.priority)}
                    />
                    <span
                      className={cn(
                        "truncate text-xs font-medium",
                        task.completedAt && "line-through",
                      )}
                    >
                      {task.title}
                    </span>
                  </div>
                  {task.dueDate && task.hasDueTime && (
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {format(new Date(task.dueDate), "HH:mm", { locale: dateLocale })}
                    </span>
                  )}
                </button>
              ))}
              {dayTasks.length === 0 && dayEvents.length === 0 && (
                <div className="flex flex-1 items-center justify-center">
                  <span className="text-[10px] text-muted-foreground/40">—</span>
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
