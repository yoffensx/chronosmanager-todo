"use client"

import { useState } from "react"
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  isToday,
  startOfMonth,
  startOfWeek,
  subMonths,
} from "date-fns"
import { CalendarClock, CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react"
import { cn } from "@/shared/lib/utils"
import { formatDue } from "@/shared/lib/dates"
import { useI18n } from "@/shared/lib/i18n"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"

export interface DateChange {
  /** Start of the deadline (ISO). */
  date: string | null
  /** Whether an explicit start time is set. */
  hasTime: boolean
  /** Optional end of the deadline (ISO) — only used in range mode. */
  endDate?: string | null
}

function withTimeOnDay(dayIso: string, time: string): string {
  return new Date(`${dayIso}T${time}:00`).toISOString()
}

/**
 * Inline month calendar (no trigger) styled with the app's design tokens.
 * Weeks start on Monday, month label uses the Russian locale.
 * When `withTimeRange` is set, two time inputs ("с" / "до") are shown.
 */
export function Calendar({
  value,
  endValue = null,
  hasTime = false,
  withTime = false,
  withTimeRange = false,
  onChange,
}: {
  value: string | null
  endValue?: string | null
  hasTime?: boolean
  withTime?: boolean
  withTimeRange?: boolean
  onChange: (next: DateChange) => void
}) {
  const { t, dateLocale } = useI18n()
  const WEEKDAYS = [
    t("wdMon"), t("wdTue"), t("wdWed"), t("wdThu"), t("wdFri"), t("wdSat"), t("wdSun"),
  ]
  const timed = withTime || withTimeRange
  const selected = value ? new Date(value) : null
  const [month, setMonth] = useState<Date>(selected ?? new Date())

  const gridStart = startOfWeek(startOfMonth(month), { weekStartsOn: 1 })
  const gridEnd = endOfWeek(endOfMonth(month), { weekStartsOn: 1 })
  const days = eachDayOfInterval({ start: gridStart, end: gridEnd })

  const startTime = selected && hasTime ? format(selected, "HH:mm") : ""
  const endTime = endValue ? format(new Date(endValue), "HH:mm") : ""

  const pickDay = (day: Date) => {
    const dayIso = format(day, "yyyy-MM-dd")
    const iso = withTimeOnDay(dayIso, startTime || "12:00")
    const end = withTimeRange && endTime ? withTimeOnDay(dayIso, endTime) : null
    onChange({ date: iso, hasTime: timed ? hasTime : false, endDate: end })
  }

  const setStartTime = (val: string) => {
    if (!selected) return
    const dayIso = format(selected, "yyyy-MM-dd")
    const end = withTimeRange && endTime ? withTimeOnDay(dayIso, endTime) : null
    if (!val) {
      onChange({ date: withTimeOnDay(dayIso, "12:00"), hasTime: false, endDate: end })
      return
    }
    onChange({ date: withTimeOnDay(dayIso, val), hasTime: true, endDate: end })
  }

  const setEndTime = (val: string) => {
    if (!selected) return
    const dayIso = format(selected, "yyyy-MM-dd")
    const start = withTimeOnDay(dayIso, startTime || "12:00")
    onChange({
      date: start,
      hasTime: startTime ? true : hasTime,
      endDate: val ? withTimeOnDay(dayIso, val) : null,
    })
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Month navigation */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setMonth((m) => subMonths(m, 1))}
          className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          aria-label={t("prevMonth")}
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="text-sm font-medium capitalize">
          {format(month, "LLLL yyyy", { locale: dateLocale })}
        </span>
        <button
          type="button"
          onClick={() => setMonth((m) => addMonths(m, 1))}
          className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          aria-label={t("nextMonth")}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {/* Weekday header */}
      <div className="grid grid-cols-7 gap-1">
        {WEEKDAYS.map((w) => (
          <span
            key={w}
            className="text-center text-[11px] font-medium text-muted-foreground"
          >
            {w}
          </span>
        ))}
      </div>

      {/* Day grid */}
      <div className="grid grid-cols-7 gap-1">
        {days.map((day) => {
          const isSelected = selected && isSameDay(day, selected)
          const outside = !isSameMonth(day, month)
          return (
            <button
              type="button"
              key={day.toISOString()}
              onClick={() => pickDay(day)}
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-md text-sm transition-colors",
                outside && "text-muted-foreground/40",
                !isSelected && "hover:bg-accent hover:text-foreground",
                isToday(day) && !isSelected && "text-primary",
                isSelected &&
                  "bg-primary font-semibold text-primary-foreground hover:bg-primary",
              )}
            >
              {format(day, "d")}
            </button>
          )
        })}
      </div>

      {/* Single time control */}
      {withTime && !withTimeRange && (
        <div className="flex items-center gap-2 border-t border-border pt-3">
          <CalendarClock className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            type="time"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            disabled={!selected}
            className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-sm outline-none [color-scheme:dark] focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            aria-label={t("time")}
          />
        </div>
      )}

      {/* Time range control */}
      {withTimeRange && (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="w-6 text-xs text-muted-foreground">{t("timeFrom")}</span>
            <input
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              disabled={!selected}
              className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-sm outline-none [color-scheme:dark] focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              aria-label={t("startTime")}
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="h-4 w-4 shrink-0" />
            <span className="w-6 text-xs text-muted-foreground">{t("timeTo")}</span>
            <input
              type="time"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              disabled={!selected || !startTime}
              className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-sm outline-none [color-scheme:dark] focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              aria-label={t("endTime")}
            />
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Calendar with an input-styled trigger. Shows the value as dd.MM.yyyy
 * (plus HH:mm, or HH:mm–HH:mm in range mode).
 */
export function DatePicker({
  value,
  endValue = null,
  hasTime = false,
  withTime = false,
  withTimeRange = false,
  placeholder,
  className,
  onChange,
}: {
  value: string | null
  endValue?: string | null
  hasTime?: boolean
  withTime?: boolean
  withTimeRange?: boolean
  placeholder?: string
  className?: string
  onChange: (next: DateChange) => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const selected = value ? new Date(value) : null
  const timed = withTime || withTimeRange
  const placeholderText = placeholder ?? t("pickDate")

  const handleChange = (next: DateChange) => {
    onChange(next)
    // Close after picking a day when there's no time step to complete.
    if (!timed) setOpen(false)
  }

  const label = selected
    ? formatDue(value as string, hasTime, withTimeRange ? endValue : null)
    : placeholderText

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex h-9 w-full items-center gap-2 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors hover:border-ring focus-visible:ring-2 focus-visible:ring-ring",
            !selected && "text-muted-foreground",
            className,
          )}
        >
          {hasTime ? (
            <CalendarClock className="h-4 w-4 shrink-0 text-muted-foreground" />
          ) : (
            <CalendarDays className="h-4 w-4 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate font-mono">{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[17rem] p-3">
        <div className="flex flex-col gap-3">
          <Calendar
            value={value}
            endValue={endValue}
            hasTime={hasTime}
            withTime={withTime}
            withTimeRange={withTimeRange}
            onChange={handleChange}
          />
          {selected && (
            <button
              type="button"
              onClick={() => {
                onChange({ date: null, hasTime: false, endDate: null })
                setOpen(false)
              }}
              className="flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
              {t("clear")}
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
