import { CALENDAR_COLORS } from "@/shared/lib/types"
import type { CalendarEvent, ExternalCalendar } from "@/shared/lib/types"
import { uid } from "@/shared/lib/utils"
import { fetchICS, parseICS } from "@/shared/lib/ics"
import { googleSignIn, pullGoogleEvents } from "@/shared/lib/google"
import type { PersistFn } from "./persist"
import type { Slice, StoreGet, StoreSet } from "./types"

export function createCalendarsSlice(
  set: StoreSet,
  get: StoreGet,
  persist: PersistFn,
): Slice<
  | "importIcsCalendar"
  | "importIcsText"
  | "addIcsUrlCalendar"
  | "connectGoogleCalendar"
  | "resyncCalendar"
  | "removeCalendar"
> {
  // Helper for loading calendars
  const importIcsCalendar = async (
    name: string,
    source: "ics-file" | "ics-url",
    url: string | null,
    text: string,
  ): Promise<number> => {
    const calendar: ExternalCalendar = {
      id: uid(),
      name,
      color: CALENDAR_COLORS[get().calendars.length % CALENDAR_COLORS.length],
      source,
      url,
      googleCalendarId: null,
      lastSyncedAt: new Date().toISOString(),
    }
    const events = parseICS(text, calendar.id)
    set((prev) => ({
      calendars: [...prev.calendars, calendar],
      events: [...prev.events, ...events],
    }))
    const s = get().storage!
    await s.saveCalendar(calendar)
    await s.replaceCalendarEvents(calendar.id, events)
    return events.length
  }

  return {
    importIcsCalendar,

    // external calendars
    importIcsText: (name, text) => get().importIcsCalendar(name, "ics-file", null, text),
    addIcsUrlCalendar: async (name, url) => {
      const text = await fetchICS(url)
      return get().importIcsCalendar(name, "ics-url", url, text)
    },
    connectGoogleCalendar: async () => {
      const token = await googleSignIn()
      const existing = get().calendars.find((c) => c.source === "google")
      const calendar: ExternalCalendar = existing ?? {
        id: uid(),
        name: "Google Календарь",
        color: CALENDAR_COLORS[get().calendars.length % CALENDAR_COLORS.length],
        source: "google",
        url: null,
        googleCalendarId: "primary",
        lastSyncedAt: null,
      }
      const events = await pullGoogleEvents(token, "primary", calendar.id)
      const updatedCalendar = { ...calendar, lastSyncedAt: new Date().toISOString() }
      set((prev) => ({
        calendars: existing
          ? prev.calendars.map((c) => (c.id === calendar.id ? updatedCalendar : c))
          : [...prev.calendars, updatedCalendar],
        events: [...prev.events.filter((e) => e.calendarId !== calendar.id), ...events],
      }))
      const s = get().storage!
      await s.saveCalendar(updatedCalendar)
      await s.replaceCalendarEvents(calendar.id, events)
      return events.length
    },
    resyncCalendar: async (id) => {
      const calendar = get().calendars.find((c) => c.id === id)
      if (!calendar) return 0
      let events: CalendarEvent[]
      if (calendar.source === "ics-url" && calendar.url) {
        const text = await fetchICS(calendar.url)
        events = parseICS(text, calendar.id)
      } else if (calendar.source === "google") {
        const token = await googleSignIn()
        events = await pullGoogleEvents(token, calendar.googleCalendarId ?? "primary", calendar.id)
      } else {
        return 0
      }
      const updatedCalendar = { ...calendar, lastSyncedAt: new Date().toISOString() }
      set((prev) => ({
        calendars: prev.calendars.map((c) => (c.id === id ? updatedCalendar : c)),
        events: [...prev.events.filter((e) => e.calendarId !== id), ...events],
      }))
      const s = get().storage!
      await s.saveCalendar(updatedCalendar)
      await s.replaceCalendarEvents(id, events)
      return events.length
    },
    removeCalendar: (id) => {
      set((prev) => ({
        calendars: prev.calendars.filter((c) => c.id !== id),
        events: prev.events.filter((e) => e.calendarId !== id),
      }))
      const s = get().storage!
      persist(() => s.deleteCalendar(id))
    },
  }
}
