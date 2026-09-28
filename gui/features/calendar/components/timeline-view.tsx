"use client"

import { useEffect, useRef } from "react"
import { differenceInMinutes, format, isToday } from "date-fns"
import { type CalendarEvent, type Task } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import { useI18n } from "@/shared/lib/i18n"
import { priorityColor } from "@/features/kanban/components/priority-badge"

const HOUR_HEIGHT = 56
const HOURS = Array.from({ length: 24 }, (_, i) => i)

function minutesOf(d: Date): number {
  return d.getHours() * 60 + d.getMinutes()
}

export function TimelineView({
  cursor,
  tasks,
  events,
  calendarColors,
  onOpenTask,
}: {
  cursor: Date
  tasks: Task[]
  events: CalendarEvent[]
  calendarColors?: Map<string, string>
  onOpenTask: (id: string) => void
}) {
  const { t, priorityLabel, dateLocale } = useI18n()
  const scrollRef = useRef<HTMLDivElement>(null)
  const today = isToday(cursor)

  // Split into all-day strip vs timed grid.
  const timedTasks = tasks.filter((t) => t.hasDueTime && t.dueDate)
  const untimedTasks = tasks.filter((t) => !t.hasDueTime || !t.dueDate)
  const timedEvents = events.filter((e) => !e.allDay)
  const alldayEvents = events.filter((e) => e.allDay)

  // Scroll to current time (today) or 08:00 on mount / day change.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const target = today
      ? Math.max(0, (minutesOf(new Date()) / 60) * HOUR_HEIGHT - el.clientHeight / 3)
      : 8 * HOUR_HEIGHT
    el.scrollTop = target
  }, [cursor, today])

  const nowMinutes = minutesOf(new Date())

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {(untimedTasks.length > 0 || alldayEvents.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border/60 px-4 py-2">
          <span className="mr-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            {t("allDay")}
          </span>
          {alldayEvents.map((event) => {
            const color = calendarColors?.get(event.calendarId) ?? "#4c9aff"
            return (
              <span
                key={event.id}
                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs"
                style={{ borderColor: `${color}40`, backgroundColor: `${color}10`, color }}
                title={event.description || event.title}
              >
                <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: color }} />
                {event.title}
              </span>
            )
          })}
          {untimedTasks.map((task) => (
            <button
              key={task.id}
              onClick={() => onOpenTask(task.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-xs transition-colors hover:border-primary/50",
                task.completedAt && "opacity-50 line-through",
              )}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: priorityColor(task.priority) }}
                title={priorityLabel(task.priority)}
              />
              {task.title}
            </button>
          ))}
        </div>
      )}

      <div ref={scrollRef} className="relative flex-1 overflow-y-auto">
        <div className="relative" style={{ height: 24 * HOUR_HEIGHT }}>
          {HOURS.map((h) => (
            <div
              key={h}
              className="absolute left-0 right-0 flex border-t border-border/40"
              style={{ top: h * HOUR_HEIGHT, height: HOUR_HEIGHT }}
            >
              <span className="w-16 shrink-0 px-3 py-1 font-mono text-[11px] text-muted-foreground">
                {String(h).padStart(2, "0")}:00
              </span>
              <div className="flex-1 border-l border-border/40" />
            </div>
          ))}

          {today && (
            <div
              className="pointer-events-none absolute left-16 right-0 z-20 flex items-center"
              style={{ top: (nowMinutes / 60) * HOUR_HEIGHT }}
              aria-hidden
            >
              <span className="-ml-1 h-2 w-2 rounded-full bg-primary shadow-[0_0_8px_var(--glow)]" />
              <div className="h-px flex-1 bg-primary" />
            </div>
          )}

          {timedEvents.map((event) => {
            const color = calendarColors?.get(event.calendarId) ?? "#4c9aff"
            const start = new Date(event.start)
            const end = event.end ? new Date(event.end) : null
            const top = (minutesOf(start) / 60) * HOUR_HEIGHT
            const duration = end ? Math.max(30, differenceInMinutes(end, start)) : 60
            const height = (duration / 60) * HOUR_HEIGHT
            return (
              <div
                key={event.id}
                className="absolute left-20 right-[45%] z-10 flex flex-col overflow-hidden rounded-md border px-2 py-1"
                style={{
                  top,
                  height,
                  borderColor: `${color}50`,
                  backgroundColor: `${color}14`,
                }}
                title={event.description || event.title}
              >
                <span className="truncate text-xs font-medium" style={{ color }}>
                  {event.title}
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {format(start, "HH:mm")}
                  {end ? ` — ${format(end, "HH:mm")}` : ""}
                </span>
              </div>
            )
          })}

          {timedTasks.map((task) => {
            const due = new Date(task.dueDate!)
            const top = (minutesOf(due) / 60) * HOUR_HEIGHT
            return (
              <button
                key={task.id}
                onClick={() => onOpenTask(task.id)}
                className={cn(
                  "absolute left-[56%] right-4 z-10 flex items-center gap-2 rounded-md border border-border bg-card px-2 py-1.5 text-left transition-colors hover:border-primary/50",
                  task.completedAt && "opacity-50",
                )}
                style={{ top, minHeight: 32 }}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: priorityColor(task.priority) }}
                  title={priorityLabel(task.priority)}
                />
                <span
                  className={cn(
                    "flex-1 truncate text-xs font-medium",
                    task.completedAt && "line-through",
                  )}
                >
                  {task.title}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                  {format(due, "HH:mm", { locale: dateLocale })}
                </span>
              </button>
            )
          })}

          {timedTasks.length === 0 && timedEvents.length === 0 && (
            <div className="pointer-events-none absolute inset-x-0 top-[40%] text-center text-sm text-muted-foreground/50">
              {t("noTimedTasks")}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
