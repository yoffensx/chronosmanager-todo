import {
  addDays,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  isToday,
  startOfMonth,
  startOfWeek,
} from "date-fns"
import type { CalendarEvent, Task } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import { useI18n } from "@/shared/lib/i18n"
import { priorityColor } from "@/features/kanban/components/priority-badge"

export function MonthGrid({
  cursor,
  tasksByDay,
  eventsByDay,
  calendarColors,
  onOpenTask,
  onAddOnDay,
  onOpenDay,
}: {
  cursor: Date
  tasksByDay: Map<string, Task[]>
  eventsByDay?: Map<string, CalendarEvent[]>
  calendarColors?: Map<string, string>
  onOpenTask: (id: string) => void
  onAddOnDay: (day: Date) => void
  onOpenDay?: (day: Date) => void
}) {
  const { t, dateLocale } = useI18n()
  const monthStart = startOfMonth(cursor)
  const weekStart = startOfWeek(monthStart, { weekStartsOn: 1 })
  const days = eachDayOfInterval({
    start: weekStart,
    end: endOfWeek(endOfMonth(cursor), { weekStartsOn: 1 }),
  })
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    format(addDays(weekStart, i), "EEEEEE", { locale: dateLocale }),
  )

  return (
    <div className="animate-in-up flex flex-1 flex-col overflow-hidden">
      {/* Weekday header row — desktop only; on mobile the weekday is shown inside each cell */}
      <div className="hidden grid-cols-7 border-b border-border sm:grid">
        {weekdays.map((d) => (
          <div
            key={d}
            className="px-1.5 py-2 text-center text-[11px] font-medium uppercase tracking-wider text-muted-foreground sm:px-2 sm:text-left sm:text-xs"
          >
            {d}
          </div>
        ))}
      </div>

      <div
        className="grid flex-1 grid-cols-5 content-start overflow-y-auto sm:grid-cols-7"
        style={{ gridAutoRows: "clamp(96px, 16vh, 130px)" }}
      >
        {days.map((day) => {
          const key = format(day, "yyyy-MM-dd")
          const dayTasks = tasksByDay.get(key) ?? []
          const dayEvents = eventsByDay?.get(key) ?? []
          const inMonth = isSameMonth(day, cursor)
          const today = isToday(day)
          const weekdayLabel = format(day, "EEEEEE", { locale: dateLocale })

          return (
            <div
              key={key}
              role={onOpenDay ? "button" : undefined}
              tabIndex={onOpenDay ? 0 : undefined}
              aria-label={
                onOpenDay
                  ? `${t("openDay")} ${format(day, "d MMMM", { locale: dateLocale })}`
                  : undefined
              }
              className={cn(
                "group flex min-h-0 flex-col gap-1 border-b border-r border-border/60 p-1 transition-colors sm:p-1.5",
                !inMonth && "bg-muted/20",
                today && "bg-primary/[0.05]",
                onOpenDay && "cursor-pointer hover:bg-accent/40 active:bg-accent/60",
              )}
              onClick={() => onOpenDay?.(day)}
              onKeyDown={(e) => {
                if (onOpenDay && (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
                  e.preventDefault()
                  onOpenDay(day)
                }
              }}
              onDoubleClick={() => onAddOnDay(day)}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1">
                  <span
                    className={cn(
                      "text-[10px] font-medium uppercase tracking-wide sm:hidden",
                      today ? "text-primary" : "text-muted-foreground/70",
                    )}
                  >
                    {weekdayLabel}
                  </span>
                  <span
                    className={cn(
                      "flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium",
                      today && "bg-primary font-bold text-primary-foreground shadow-[0_0_12px_var(--glow)]",
                      !today && !inMonth && "text-muted-foreground/50",
                      !today && inMonth && "text-foreground",
                    )}
                  >
                    {format(day, "d")}
                  </span>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    onAddOnDay(day)
                  }}
                  className="text-xs text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100"
                  aria-label={t("addTask")}
                >
                  +
                </button>
              </div>

              <div className="flex flex-col gap-1 overflow-y-auto no-scrollbar">
                {dayEvents.slice(0, 2).map((event) => {
                  const color = calendarColors?.get(event.calendarId) ?? "#4c9aff"
                  return (
                    <div
                      key={event.id}
                      className="flex items-center gap-1.5 truncate rounded px-1.5 py-1 text-[11px]"
                      style={{ backgroundColor: `${color}18`, color }}
                      title={event.title}
                    >
                      <span
                        className="h-2 w-2 shrink-0 rounded-sm"
                        style={{ backgroundColor: color }}
                      />
                      <span className="truncate">{event.title}</span>
                    </div>
                  )
                })}
                {dayEvents.length > 2 && (
                  <span className="px-1.5 text-[10px] text-muted-foreground">
                    +{dayEvents.length - 2} {t("eventsShort")}
                  </span>
                )}
                {dayTasks.slice(0, 4).map((task) => (
                  <button
                    key={task.id}
                    onClick={(e) => {
                      e.stopPropagation()
                      onOpenTask(task.id)
                    }}
                    className={cn(
                      "flex items-center gap-1.5 truncate rounded px-1.5 py-1 text-left text-[11px] transition-colors hover:bg-accent",
                      task.completedAt && "opacity-50 line-through",
                    )}
                  >
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: priorityColor(task.priority) }}
                    />
                    <span className="truncate">{task.title}</span>
                  </button>
                ))}
                {dayTasks.length > 4 && (
                  <span className="px-1.5 text-[10px] text-muted-foreground">
                    +{dayTasks.length - 4} {t("moreShort")}
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
