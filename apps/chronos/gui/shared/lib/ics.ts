import type { CalendarEvent, Task } from "@/shared/lib/types"
import { uid } from "@/shared/lib/utils"

/* ------------------------------------------------------------------ */
/* Parsing                                                             */
/* ------------------------------------------------------------------ */

/** Unfold ICS lines (RFC 5545: continuation lines start with space/tab). */
function unfoldLines(text: string): string[] {
  const raw = text.split(/\r?\n/)
  const lines: string[] = []
  for (const line of raw) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && lines.length > 0) {
      lines[lines.length - 1] += line.slice(1)
    } else {
      lines.push(line)
    }
  }
  return lines
}

function unescapeText(v: string): string {
  return v
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\")
}

/** Parse an ICS DATE or DATE-TIME value into ISO string + allDay flag. */
function parseIcsDate(value: string, params: string): { iso: string; allDay: boolean } | null {
  // All-day: VALUE=DATE / bare YYYYMMDD
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(value)
  if (params.includes("VALUE=DATE") || dateOnly) {
    const m = dateOnly ?? /^(\d{4})(\d{2})(\d{2})/.exec(value)
    if (!m) return null
    return { iso: `${m[1]}-${m[2]}-${m[3]}`, allDay: true }
  }
  // DATE-TIME: YYYYMMDDTHHMMSS(Z?)
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(value)
  if (!m) return null
  const [, y, mo, d, h, mi, s, z] = m
  if (z === "Z") {
    return { iso: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)).toISOString(), allDay: false }
  }
  // Floating / TZID local time — treat as local.
  return { iso: new Date(+y, +mo - 1, +d, +h, +mi, +s).toISOString(), allDay: false }
}

/**
 * Minimal VEVENT parser. Recurrence rules (RRULE) are not expanded —
 * only the first occurrence is imported.
 */
export function parseICS(text: string, calendarId: string): CalendarEvent[] {
  const lines = unfoldLines(text)
  const events: CalendarEvent[] = []
  let cur: Partial<CalendarEvent> | null = null

  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      cur = { id: uid(), calendarId, title: "", description: "", end: null, allDay: false }
      continue
    }
    if (line === "END:VEVENT") {
      if (cur?.start && cur.uid) events.push(cur as CalendarEvent)
      cur = null
      continue
    }
    if (!cur) continue

    const colon = line.indexOf(":")
    if (colon === -1) continue
    const keyPart = line.slice(0, colon)
    const value = line.slice(colon + 1)
    const [key] = keyPart.split(";")

    switch (key) {
      case "UID":
        cur.uid = value
        break
      case "SUMMARY":
        cur.title = unescapeText(value)
        break
      case "DESCRIPTION":
        cur.description = unescapeText(value)
        break
      case "DTSTART": {
        const parsed = parseIcsDate(value, keyPart)
        if (parsed) {
          cur.start = parsed.iso
          cur.allDay = parsed.allDay
        }
        break
      }
      case "DTEND": {
        const parsed = parseIcsDate(value, keyPart)
        if (parsed) cur.end = parsed.iso
        break
      }
    }
  }

  // Events without UID are skipped above; ensure uniqueness by uid.
  const seen = new Set<string>()
  return events.filter((e) => {
    if (seen.has(e.uid)) return false
    seen.add(e.uid)
    return true
  })
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

function escapeText(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n")
}

function toIcsDateTime(iso: string): string {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, "0")
  return (
    d.getUTCFullYear().toString() +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    "T" +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds()) +
    "Z"
  )
}

/** Fold long lines at 74 chars per RFC 5545. */
function foldLine(line: string): string {
  if (line.length <= 74) return line
  const parts: string[] = []
  let rest = line
  parts.push(rest.slice(0, 74))
  rest = rest.slice(74)
  while (rest.length > 0) {
    parts.push(" " + rest.slice(0, 73))
    rest = rest.slice(73)
  }
  return parts.join("\r\n")
}

/** Export tasks with due dates as VEVENTs (compatible with all calendar apps). */
export function tasksToICS(tasks: Task[]): string {
  const now = toIcsDateTime(new Date().toISOString())
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Kanban Todo//RU",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Kanban Todo",
  ]

  for (const t of tasks) {
    if (!t.dueDate) continue
    lines.push("BEGIN:VEVENT")
    lines.push(`UID:kanban-task-${t.id}@kanban-todo.app`)
    lines.push(`DTSTAMP:${now}`)
    lines.push(`DTSTART:${toIcsDateTime(t.dueDate)}`)
    lines.push(foldLine(`SUMMARY:${escapeText(t.title)}`))
    if (t.description) lines.push(foldLine(`DESCRIPTION:${escapeText(t.description)}`))
    lines.push(`STATUS:${t.completedAt ? "COMPLETED" : "CONFIRMED"}`)
    lines.push("END:VEVENT")
  }

  lines.push("END:VCALENDAR")
  return lines.join("\r\n") + "\r\n"
}

/** Trigger a .ics file download in the browser / Tauri webview. */
export function downloadICS(content: string, filename = "kanban-todo.ics") {
  const blob = new Blob([content], { type: "text/calendar;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

/* ------------------------------------------------------------------ */
/* Fetching                                                            */
/* ------------------------------------------------------------------ */

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

function isElectron(): boolean {
  return typeof window !== "undefined" && typeof window.electronAPI !== "undefined"
}

/**
 * Fetch ICS text from a URL.
 * In the native Tauri build this uses the HTTP plugin (no CORS restrictions).
 * In Electron, standard fetch is used (webSecurity: false bypasses CORS).
 * In the browser preview it falls back to plain fetch, which requires the
 * remote server to send CORS headers.
 */
export async function fetchICS(url: string): Promise<string> {
  if (isElectron()) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.text()
  }
  if (isTauri()) {
    const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http")
    const res = await tauriFetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.text()
  }
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.text()
}
