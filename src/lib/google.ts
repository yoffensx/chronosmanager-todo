import type { CalendarEvent, Task } from "@/lib/types"
import { uid } from "@/lib/utils"
import { translate } from "@/lib/i18n"
import { getStoredLocale } from "@/lib/theme"

/* ------------------------------------------------------------------ */
/* Client ID + token storage                                           */
/* ------------------------------------------------------------------ */

const CLIENT_ID_KEY = "kanban-todo:google-client-id"
const TOKEN_KEY = "kanban-todo:google-token"

const SCOPES =
  "https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events"

interface StoredToken {
  accessToken: string
  expiresAt: number
}

export function getGoogleClientId(): string {
  return localStorage.getItem(CLIENT_ID_KEY) ?? ""
}

export function setGoogleClientId(id: string) {
  localStorage.setItem(CLIENT_ID_KEY, id.trim())
}

function getStoredToken(): StoredToken | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY)
    if (!raw) return null
    const t = JSON.parse(raw) as StoredToken
    if (t.expiresAt < Date.now() + 60_000) return null
    return t
  } catch {
    return null
  }
}

export function disconnectGoogle() {
  localStorage.removeItem(TOKEN_KEY)
}

export function isGoogleConnected(): boolean {
  return getStoredToken() !== null
}

/* ------------------------------------------------------------------ */
/* OAuth via Google Identity Services (token flow)                     */
/* ------------------------------------------------------------------ */

declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient: (config: {
            client_id: string
            scope: string
            callback: (resp: { access_token?: string; expires_in?: number; error?: string }) => void
          }) => { requestAccessToken: () => void }
        }
      }
    }
  }
}

let gisLoaded: Promise<void> | null = null

function loadGIS(): Promise<void> {
  if (gisLoaded) return gisLoaded
  gisLoaded = new Promise((resolve, reject) => {
    if (window.google?.accounts) return resolve()
    const script = document.createElement("script")
    script.src = "https://accounts.google.com/gsi/client"
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error("Не удалось загрузить Google Identity Services"))
    document.head.appendChild(script)
  })
  return gisLoaded
}

/** Interactive sign-in. Resolves with a valid access token. */
export async function googleSignIn(): Promise<string> {
  const clientId = getGoogleClientId()
  if (!clientId) throw new Error("Не задан Google Client ID")

  const cached = getStoredToken()
  if (cached) return cached.accessToken

  await loadGIS()
  return new Promise((resolve, reject) => {
    const client = window.google!.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPES,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error ?? translate("googleAuthRejected", getStoredLocale())))
          return
        }
        const token: StoredToken = {
          accessToken: resp.access_token,
          expiresAt: Date.now() + (resp.expires_in ?? 3600) * 1000,
        }
        localStorage.setItem(TOKEN_KEY, JSON.stringify(token))
        resolve(resp.access_token)
      },
    })
    client.requestAccessToken()
  })
}

/* ------------------------------------------------------------------ */
/* Calendar API                                                        */
/* ------------------------------------------------------------------ */

const API = "https://www.googleapis.com/calendar/v3"

async function gapi<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...init?.headers,
    },
  })
  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Google API ${res.status}: ${body.slice(0, 200)}`)
  }
  return res.json() as Promise<T>
}

interface GoogleEventItem {
  id: string
  status: string
  summary?: string
  description?: string
  start?: { date?: string; dateTime?: string }
  end?: { date?: string; dateTime?: string }
  extendedProperties?: { private?: Record<string, string> }
}

/** Pull events from a Google calendar (±1 year window). */
export async function pullGoogleEvents(
  token: string,
  googleCalendarId: string,
  localCalendarId: string,
): Promise<CalendarEvent[]> {
  const timeMin = new Date()
  timeMin.setFullYear(timeMin.getFullYear() - 1)
  const timeMax = new Date()
  timeMax.setFullYear(timeMax.getFullYear() + 1)

  const events: CalendarEvent[] = []
  let pageToken: string | undefined

  do {
    const params = new URLSearchParams({
      singleEvents: "true",
      maxResults: "250",
      timeMin: timeMin.toISOString(),
      timeMax: timeMax.toISOString(),
    })
    if (pageToken) params.set("pageToken", pageToken)

    const data = await gapi<{ items: GoogleEventItem[]; nextPageToken?: string }>(
      token,
      `/calendars/${encodeURIComponent(googleCalendarId)}/events?${params}`,
    )

    for (const item of data.items ?? []) {
      if (item.status === "cancelled" || !item.start) continue
      // Skip events that were pushed from this app (avoid echo on pull).
      if (item.extendedProperties?.private?.kanbanTaskId) continue
      const allDay = !!item.start.date
      events.push({
        id: uid(),
        calendarId: localCalendarId,
        uid: item.id,
        title: item.summary ?? "(без названия)",
        description: item.description ?? "",
        start: item.start.dateTime ?? item.start.date!,
        end: item.end?.dateTime ?? item.end?.date ?? null,
        allDay,
      })
    }
    pageToken = data.nextPageToken
  } while (pageToken)

  return events
}

/**
 * Push local tasks (with due dates) to Google Calendar.
 * Uses extendedProperties.private.kanbanTaskId for idempotent upserts.
 */
export async function pushTasksToGoogle(
  token: string,
  googleCalendarId: string,
  tasks: Task[],
): Promise<{ created: number; updated: number }> {
  // Find previously pushed events.
  const params = new URLSearchParams({
    privateExtendedProperty: "kanbanApp=true",
    maxResults: "2500",
    showDeleted: "false",
  })
  const existing = await gapi<{ items: GoogleEventItem[] }>(
    token,
    `/calendars/${encodeURIComponent(googleCalendarId)}/events?${params}`,
  )
  const byTaskId = new Map<string, GoogleEventItem>()
  for (const item of existing.items ?? []) {
    const tid = item.extendedProperties?.private?.kanbanTaskId
    if (tid) byTaskId.set(tid, item)
  }

  let created = 0
  let updated = 0

  for (const task of tasks) {
    if (!task.dueDate) continue
    const startDate = new Date(task.dueDate)
    const endDate = new Date(startDate.getTime() + 60 * 60 * 1000)
    const body = {
      summary: task.title,
      description: task.description || undefined,
      start: { dateTime: startDate.toISOString() },
      end: { dateTime: endDate.toISOString() },
      extendedProperties: {
        private: { kanbanApp: "true", kanbanTaskId: task.id },
      },
    }
    const prev = byTaskId.get(task.id)
    if (prev) {
      await gapi(
        token,
        `/calendars/${encodeURIComponent(googleCalendarId)}/events/${prev.id}`,
        { method: "PATCH", body: JSON.stringify(body) },
      )
      updated++
    } else {
      await gapi(token, `/calendars/${encodeURIComponent(googleCalendarId)}/events`, {
        method: "POST",
        body: JSON.stringify(body),
      })
      created++
    }
  }

  return { created, updated }
}
