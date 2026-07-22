import { format } from "date-fns"

/** App-wide date format: dd.mm.yyyy */
export function formatDate(d: Date | string): string {
  return format(new Date(d), "dd.MM.yyyy")
}

/** dd.mm.yyyy HH:mm */
export function formatDateTime(d: Date | string): string {
  return format(new Date(d), "dd.MM.yyyy HH:mm")
}

/** HH:mm */
export function formatTime(d: Date | string): string {
  return format(new Date(d), "HH:mm")
}

/**
 * Formats a task deadline according to whether it has an explicit time.
 * When a `dueEnd` is provided, renders a "from–to" range: dd.mm.yyyy HH:mm–HH:mm
 */
export function formatDue(
  dueDate: Date | string,
  hasDueTime: boolean,
  dueEnd?: Date | string | null,
): string {
  if (!hasDueTime) return formatDate(dueDate)
  const base = formatDateTime(dueDate)
  return dueEnd ? `${base}–${formatTime(dueEnd)}` : base
}
