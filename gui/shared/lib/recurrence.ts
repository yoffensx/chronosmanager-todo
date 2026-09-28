import type { Task } from "@/shared/lib/types"

/** Fields needed to compute the next occurrence — a subset of Task. */
export type RecurrenceInfo = Pick<
  Task,
  | "dueDate"
  | "recurrence"
  | "recurrenceDays"
  | "recurrenceInterval"
  | "recurrenceEnd"
  | "recurrenceCount"
>

/**
 * Add N months while clamping the day to the last valid day of the target month.
 * e.g. Jan 31 + 1 month → Feb 28/29 (not Mar 3).
 */
export function addMonthsClamped(date: Date, n: number): Date {
  const d = new Date(date)
  const day = d.getDate()
  d.setDate(1)
  d.setMonth(d.getMonth() + n)
  const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  d.setDate(Math.min(day, daysInMonth))
  return d
}

/** First day strictly after `from` whose weekday is in `days` (searches up to 7 days). */
function nextSelectedWeekday(from: Date, days: number[]): Date {
  const d = new Date(from)
  for (let i = 1; i <= 7; i++) {
    d.setDate(d.getDate() + 1)
    if (days.includes(d.getDay())) return d
  }
  return d
}

/** Next selected weekday for weekly recurrence, honoring the week interval. */
function nextSelectedWeekdayWeekly(from: Date, days: number[], interval: number): Date {
  const cur = from.getDay()
  const inWeek = days.find((x) => x > cur)
  const d = new Date(from)
  if (inWeek !== undefined) {
    d.setDate(d.getDate() + (inWeek - cur))
  } else {
    // Wrap to the first selected day, `interval` weeks ahead.
    const first = days[0]
    d.setDate(d.getDate() + (7 - cur + first) + 7 * (interval - 1))
  }
  return d
}

/**
 * Compute the next occurrence datetime strictly after the task's current dueDate,
 * respecting interval and selected weekdays. The time-of-day is preserved.
 * Returns null when the series has ended (no repeats left, or past the end date).
 */
export function computeNextDue(task: RecurrenceInfo): Date | null {
  if (!task.dueDate || task.recurrence === "none") return null
  // A count of 1 (or less) means the current occurrence is the last one.
  if (task.recurrenceCount != null && task.recurrenceCount <= 1) return null

  const interval = Math.max(1, task.recurrenceInterval || 1)
  const from = new Date(task.dueDate)
  const days = [...(task.recurrenceDays ?? [])].sort((a, b) => a - b)
  let next: Date

  if (task.recurrence === "daily") {
    if (days.length > 0) {
      next = nextSelectedWeekday(from, days)
    } else {
      next = new Date(from)
      next.setDate(next.getDate() + interval)
    }
  } else if (task.recurrence === "weekly") {
    if (days.length > 0) {
      next = nextSelectedWeekdayWeekly(from, days, interval)
    } else {
      next = new Date(from)
      next.setDate(next.getDate() + 7 * interval)
    }
  } else {
    next = addMonthsClamped(from, interval)
  }

  if (task.recurrenceEnd) {
    const end = new Date(task.recurrenceEnd)
    end.setHours(23, 59, 59, 999) // inclusive of the end day
    if (next.getTime() > end.getTime()) return null
  }
  return next
}
