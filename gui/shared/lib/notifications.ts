"use client"

import { useEffect } from "react"
import { useStore } from "@/shared/lib/store"
import { formatDue } from "@/shared/lib/dates"
import { translate } from "@/shared/lib/i18n"
import { getStoredLocale } from "@/shared/lib/theme"

import { useShallow } from "zustand/react/shallow"

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
const isElectron = typeof window !== "undefined" && typeof window.electronAPI !== "undefined"

/** Unified notify across Tauri (native OS) and web (Notification API). */
export async function notify(title: string, body: string): Promise<void> {
  if (isElectron) {
    await window.electronAPI?.showNotification(title, body)
    return
  }
  if (isTauri) {
    const {
      isPermissionGranted,
      requestPermission,
      sendNotification,
    } = await import("@tauri-apps/plugin-notification")
    let granted = await isPermissionGranted()
    if (!granted) granted = (await requestPermission()) === "granted"
    if (granted) sendNotification({ title, body })
    return
  }
  if (typeof Notification === "undefined") return
  if (Notification.permission === "default") await Notification.requestPermission()
  if (Notification.permission === "granted") new Notification(title, { body })
}

const NOTIFIED_KEY = "kanban-todo:notified:v1"

function loadNotified(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(NOTIFIED_KEY) ?? "[]") as string[])
  } catch {
    return new Set()
  }
}

function saveNotified(set: Set<string>) {
  // Keep the ledger bounded.
  localStorage.setItem(NOTIFIED_KEY, JSON.stringify([...set].slice(-500)))
}

const CHECK_INTERVAL_MS = 60_000
const SOON_WINDOW_MS = 30 * 60_000

/**
 * Watches active tasks and fires a notification:
 * - 30 minutes before a timed deadline ("soon"), and again when it passes ("now")
 * - once per day for date-only deadlines due today
 */
export function useDeadlineNotifications() {
  const { ready } = useStore(
    useShallow((s) => ({
      ready: s.ready,
    }))
  )

  useEffect(() => {
    if (!ready) return

    const check = () => {
      // Активные задачи читаются на момент проверки, а не подпиской: эффект
      // не должен пересоздавать интервал на каждую мутацию задач.
      const { activeTasks } = useStore.getState()
      const notified = loadNotified()
      const now = Date.now()
      const todayKey = new Date().toDateString()
      let dirty = false

      for (const task of activeTasks) {
        if (!task.dueDate || task.completedAt) continue
        const due = new Date(task.dueDate).getTime()

        if (task.hasDueTime) {
          const soonId = `${task.id}:soon`
          const nowId = `${task.id}:now`
          if (due - now <= SOON_WINDOW_MS && due > now && !notified.has(soonId)) {
            notify(translate("notifDeadlineSoon", getStoredLocale()), `«${task.title}» — ${formatDue(task.dueDate, true)}`)
            notified.add(soonId)
            dirty = true
          } else if (now >= due && now - due < CHECK_INTERVAL_MS * 2 && !notified.has(nowId)) {
            notify(translate("notifDeadlineNow", getStoredLocale()), `«${task.title}» — ${formatDue(task.dueDate, true)}`)
            notified.add(nowId)
            dirty = true
          }
        } else {
          const dayId = `${task.id}:day:${todayKey}`
          if (new Date(due).toDateString() === todayKey && !notified.has(dayId)) {
            notify(translate("notifDueToday", getStoredLocale()), `«${task.title}»`)
            notified.add(dayId)
            dirty = true
          }
        }
      }
      if (dirty) saveNotified(notified)
    }

    check()
    const timer = setInterval(check, CHECK_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [ready])
}
