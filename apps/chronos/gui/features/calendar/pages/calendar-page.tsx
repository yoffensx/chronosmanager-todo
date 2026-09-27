import { useEffect, useMemo, useState } from "react"
import {
  addDays,
  addMonths,
  addWeeks,
  addYears,
  eachDayOfInterval,
  endOfWeek,
  format,
  startOfWeek,
  subMonths,
  subWeeks,
  subYears,
} from "date-fns"
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react"
import { useShallow } from "zustand/react/shallow"
import { useStore } from "@/shared/lib/store"
import { useI18n } from "@/shared/lib/i18n"
import type { CalendarEvent, Task } from "@/shared/lib/types"
import { Button } from "@/shared/ui/button"
import { cn } from "@/shared/lib/utils"
import { DayDialog } from "@/features/calendar/components/day-dialog"
import { MonthGrid } from "@/features/calendar/components/month-grid"
import { WeekView } from "@/features/calendar/components/week-view"
import { YearView } from "@/features/calendar/components/year-view"
import { TimelineView } from "@/features/calendar/components/timeline-view"
import { MonthYearPicker } from "@/features/calendar/components/month-year-picker"
import { SyncDialog } from "@/features/calendar/components/sync-dialog"
import { TaskDialog } from "@/features/kanban/components/task-dialog"

type ViewMode = "day" | "week" | "month" | "year"

const MODE_KEY: Record<ViewMode, "day" | "week" | "month" | "year"> = {
  day: "day",
  week: "week",
  month: "month",
  year: "year",
}

export function CalendarPage() {
  const { tasks, events, calendars } = useStore(
    useShallow((s) => ({
      tasks: s.activeTasks,
      events: s.events,
      calendars: s.calendars,
    }))
  )
  const { t, dateLocale } = useI18n()
  const [cursor, setCursor] = useState(() => new Date())
  const [mode, setMode] = useState<ViewMode>("month")
  const [openTaskId, setOpenTaskId] = useState<string | null>(null)
  const [openDay, setOpenDay] = useState<Date | null>(null)
  const [syncOpen, setSyncOpen] = useState(false)

  const tasksByDay = useMemo(() => {
    const map = new Map<string, Task[]>()
    for (const task of tasks) {
      if (!task.dueDate) continue
      const key = format(new Date(task.dueDate), "yyyy-MM-dd")
      const arr = map.get(key) ?? []
      arr.push(task)
      map.set(key, arr)
    }
    return map
  }, [tasks])

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>()
    for (const event of events) {
      // Multi-day events: place on every covered day.
      const start = new Date(event.start)
      const end = event.end ? new Date(event.end) : start
      // All-day DTEND is exclusive per RFC 5545.
      if (event.allDay && event.end) end.setDate(end.getDate() - 1)
      const days =
        end >= start ? eachDayOfInterval({ start, end }) : [start]
      for (const day of days.slice(0, 60)) {
        const key = format(day, "yyyy-MM-dd")
        const arr = map.get(key) ?? []
        arr.push(event)
        map.set(key, arr)
      }
    }
    return map
  }, [events])

  const calendarColors = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of calendars) map.set(c.id, c.color)
    return map
  }, [calendars])

  const busyDays = useMemo(() => {
    const set = new Set<string>()
    for (const key of tasksByDay.keys()) set.add(key)
    for (const key of eventsByDay.keys()) set.add(key)
    return set
  }, [tasksByDay, eventsByDay])

  const goPrev = () =>
    setCursor((c) =>
      mode === "day"
        ? addDays(c, -1)
        : mode === "month"
          ? subMonths(c, 1)
          : mode === "week"
            ? subWeeks(c, 1)
            : subYears(c, 1),
    )
  const goNext = () =>
    setCursor((c) =>
      mode === "day"
        ? addDays(c, 1)
        : mode === "month"
          ? addMonths(c, 1)
          : mode === "week"
            ? addWeeks(c, 1)
            : addYears(c, 1),
    )
  const goToday = () => setCursor(new Date())

  // Calendar hotkeys: 1/2/3 — view modes, arrows — prev/next, T — today.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (
        el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable)
      )
        return
      if (e.ctrlKey || e.metaKey || e.altKey) return

      if (e.key === "1") setMode("day")
      else if (e.key === "2") setMode("week")
      else if (e.key === "3") setMode("month")
      else if (e.key === "4") setMode("year")
      else if (e.key === "ArrowLeft") goPrev()
      else if (e.key === "ArrowRight") goNext()
      else if (e.key.toLowerCase() === "t" || e.key.toLowerCase() === "е") goToday()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
    // goPrev/goNext depend on mode via closure — re-register on mode change.
  }, [mode])

  const heading =
    mode === "day"
      ? format(cursor, "EEEE, dd.MM.yyyy", { locale: dateLocale })
      : mode === "month"
        ? format(cursor, "LLLL yyyy", { locale: dateLocale })
        : mode === "week"
          ? `${format(startOfWeek(cursor, { weekStartsOn: 1 }), "dd.MM")} — ${format(
              endOfWeek(cursor, { weekStartsOn: 1 }),
              "dd.MM.yyyy",
            )}`
          : format(cursor, "yyyy")

  return (
    <div className="ambient-glow flex flex-1 flex-col overflow-hidden">
      <header data-tauri-drag-region className="pt-safe flex flex-col gap-2 border-b border-border/60 px-4 py-3 md:flex-row md:flex-wrap md:items-center md:justify-between md:px-6 md:py-4">
        <div className="flex items-center gap-2">
          <MonthYearPicker
            cursor={cursor}
            heading={heading}
            onSelect={(d) => {
              setCursor(d)
              if (mode === "year") setMode("month")
            }}
          />
          <div className="ml-auto flex items-center gap-1 md:ml-0">
            <Button variant="ghost" size="icon" onClick={goPrev} aria-label={t("prev")} className="press">
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon" onClick={goNext} aria-label={t("next")} className="press">
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex flex-1 items-center gap-1 overflow-x-auto rounded-lg border border-border bg-surface p-1 no-scrollbar">
            {(["day", "week", "month", "year"] as ViewMode[]).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={cn(
                  "press flex-1 whitespace-nowrap rounded-md px-2.5 py-1 text-sm font-medium transition-all md:flex-none md:px-3.5",
                  mode === m
                    ? "bg-primary text-primary-foreground shadow-[0_2px_12px_var(--glow)]"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(MODE_KEY[m])}
              </button>
            ))}
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setSyncOpen(true)}
            aria-label={t("calSync")}
            className="press shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5 md:mr-1.5" />
            <span className="hidden md:inline">{t("sync")}</span>
            {calendars.length > 0 && (
              <span className="ml-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-[10px] text-primary-foreground">
                {calendars.length}
              </span>
            )}
          </Button>
        </div>
      </header>

      {mode === "day" && (
        <TimelineView
          cursor={cursor}
          tasks={tasksByDay.get(format(cursor, "yyyy-MM-dd")) ?? []}
          events={eventsByDay.get(format(cursor, "yyyy-MM-dd")) ?? []}
          calendarColors={calendarColors}
          onOpenTask={setOpenTaskId}
        />
      )}
      {mode === "month" && (
        <MonthGrid
          cursor={cursor}
          tasksByDay={tasksByDay}
          eventsByDay={eventsByDay}
          calendarColors={calendarColors}
          onOpenTask={setOpenTaskId}
          onAddOnDay={() => {}}
          onOpenDay={setOpenDay}
        />
      )}
      {mode === "week" && (
        <WeekView
          cursor={cursor}
          tasksByDay={tasksByDay}
          eventsByDay={eventsByDay}
          calendarColors={calendarColors}
          onOpenTask={setOpenTaskId}
          onAddOnDay={() => {}}
        />
      )}
      {mode === "year" && (
        <YearView
          cursor={cursor}
          busyDays={busyDays}
          onOpenMonth={(d) => {
            setCursor(d)
            setMode("month")
          }}
        />
      )}

      <DayDialog
        day={openDay}
        open={openDay !== null}
        tasks={openDay ? (tasksByDay.get(format(openDay, "yyyy-MM-dd")) ?? []) : []}
        events={openDay ? (eventsByDay.get(format(openDay, "yyyy-MM-dd")) ?? []) : []}
        calendarColors={calendarColors}
        onOpenChange={(o) => !o && setOpenDay(null)}
        onOpenTask={(id) => {
          setOpenDay(null)
          setOpenTaskId(id)
        }}
      />
      <TaskDialog
        taskId={openTaskId}
        open={openTaskId !== null}
        onOpenChange={(o) => !o && setOpenTaskId(null)}
      />
      <SyncDialog open={syncOpen} onOpenChange={setSyncOpen} />
    </div>
  )
}
