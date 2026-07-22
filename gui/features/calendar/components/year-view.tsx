import { useMemo } from "react"
import {
  addDays,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  isToday,
  startOfMonth,
  startOfWeek,
} from "date-fns"
import type { Locale } from "date-fns"
import { cn } from "@/shared/lib/utils"
import { useI18n } from "@/shared/lib/i18n"

function MiniMonth({
  monthDate,
  busyDays,
  onOpenMonth,
  dateLocale,
  weekdayInitials,
}: {
  monthDate: Date
  busyDays: Set<string>
  onOpenMonth: (d: Date) => void
  dateLocale: Locale
  weekdayInitials: string[]
}) {
  const days = eachDayOfInterval({
    start: startOfWeek(startOfMonth(monthDate), { weekStartsOn: 1 }),
    end: endOfWeek(endOfMonth(monthDate), { weekStartsOn: 1 }),
  })
  const isCurrentMonth = isSameMonth(monthDate, new Date())

  return (
    <button
      onClick={() => onOpenMonth(monthDate)}
      className={cn(
        "panel group flex flex-col gap-2 rounded-2xl border border-border/60 p-3 text-left transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-[0_8px_24px_var(--glow)]",
        isCurrentMonth && "border-primary/50",
      )}
    >
      <span
        className={cn(
          "text-sm font-bold capitalize tracking-tight",
          isCurrentMonth ? "text-primary" : "text-foreground",
        )}
      >
        {format(monthDate, "LLLL", { locale: dateLocale })}
      </span>

      <div className="grid grid-cols-7 gap-y-0.5 text-center">
        {weekdayInitials.map((d, i) => (
          <span key={i} className="text-[9px] font-medium text-muted-foreground/60">
            {d}
          </span>
        ))}
        {days.map((day) => {
          const key = format(day, "yyyy-MM-dd")
          const inMonth = isSameMonth(day, monthDate)
          const today = isToday(day)
          const busy = busyDays.has(key)
          return (
            <span
              key={key}
              className={cn(
                "relative mx-auto flex h-5 w-5 items-center justify-center rounded-full text-[10px]",
                today && "bg-primary font-bold text-primary-foreground shadow-[0_0_8px_var(--glow)]",
                !today && !inMonth && "text-muted-foreground/25",
                !today && inMonth && "text-foreground/80",
              )}
            >
              {format(day, "d")}
              {busy && !today && inMonth && (
                <span className="absolute -bottom-px left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-primary" />
              )}
            </span>
          )
        })}
      </div>
    </button>
  )
}

export function YearView({
  cursor,
  busyDays,
  onOpenMonth,
}: {
  cursor: Date
  /** Set of yyyy-MM-dd keys that have tasks or events. */
  busyDays: Set<string>
  onOpenMonth: (d: Date) => void
}) {
  const { dateLocale } = useI18n()
  const months = useMemo(
    () =>
      Array.from({ length: 12 }, (_, i) => new Date(cursor.getFullYear(), i, 1)),
    [cursor],
  )
  const weekdayInitials = useMemo(() => {
    const monday = startOfWeek(new Date(), { weekStartsOn: 1 })
    return Array.from({ length: 7 }, (_, i) =>
      format(addDays(monday, i), "EEEEE", { locale: dateLocale }),
    )
  }, [dateLocale])

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
        {months.map((m) => (
          <MiniMonth
            key={m.toISOString()}
            monthDate={m}
            busyDays={busyDays}
            onOpenMonth={onOpenMonth}
            dateLocale={dateLocale}
            weekdayInitials={weekdayInitials}
          />
        ))}
      </div>
    </div>
  )
}
