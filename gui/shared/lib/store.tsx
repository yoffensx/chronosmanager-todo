import { useEffect, type ReactNode } from "react"
import { create } from "zustand"
import { getStorage, type Storage, type StorageSnapshot, isElectron, isTauri } from "@/shared/storage"
import { reportError } from "@/shared/lib/errors"
import { translate } from "@/shared/lib/i18n"
import { getStoredLocale } from "@/shared/lib/theme"
import { isActiveTask } from "@/shared/lib/types"
import { createBoardsSlice } from "./store/boards-slice"
import { createCalendarsSlice } from "./store/calendars-slice"
import { makePersist } from "./store/persist"
import { createTasksSlice } from "./store/tasks-slice"
import { createTemplatesSlice } from "./store/templates-slice"
import type { PrivateStoreState } from "./store/types"

export type { StoreContextValue, StoreState } from "./store/types"

// activeTasks — производное состояния: пересчитывается из tasks при каждом
// применении снапшота (единообразно для load, fallback, polling и realtime).
export function snapshotToState(snapshot: StorageSnapshot) {
  return { ...snapshot, activeTasks: snapshot.tasks.filter(isActiveTask) }
}

export const useStore = create<PrivateStoreState>((set, get) => {
  // Fire-and-forget persistence helper: on failure it reverts state and alerts.
  const persist = makePersist(set, get)

  return {
    ready: false,
    boards: [],
    columns: [],
    tasks: [],
    labels: [],
    calendars: [],
    events: [],
    templates: [],
    activeTasks: [],
    storage: null,

    ...createBoardsSlice(set, get, persist),
    ...createTasksSlice(set, get, persist),
    ...createCalendarsSlice(set, get, persist),
    ...createTemplatesSlice(set, get, persist),
  }
})

export function StoreProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    let mounted = true
    let unsubscribe: (() => void) | undefined
    let pollInterval: ReturnType<typeof setInterval> | null = null

    // Realtime-события Supabase обрабатывает хук useSupabaseRealtime (App.tsx,
    // 500ms дебаунс). Раньше здесь жил второй канал на те же пять таблиц —
    // каждое удалённое изменение дважды перечитывало хранилище. Оставлен только
    // редкий polling: страховка на пропущенные события при разрыве соединения.
    const setupPolling = (s: Storage) => {
      if (pollInterval) {
        clearInterval(pollInterval)
        pollInterval = null
      }
      if (s.type !== "supabase") return

      pollInterval = setInterval(async () => {
        try {
          const snapshot = await s.load()
          if (!mounted) return
          const current = useStore.getState()
          const changed =
            JSON.stringify(snapshot.tasks) !== JSON.stringify(current.tasks) ||
            JSON.stringify(snapshot.boards) !== JSON.stringify(current.boards) ||
            JSON.stringify(snapshot.columns) !== JSON.stringify(current.columns) ||
            JSON.stringify(snapshot.labels) !== JSON.stringify(current.labels)
          if (changed) {
            console.debug("[Polling] Changes detected, updating store state")
            useStore.setState(snapshotToState(snapshot))
          }
        } catch (e) {
          console.error("[Polling] Failed to reload Supabase data:", e)
        }
      }, 30000)
    }

    const loadStorage = (forceReset = false) => {
      getStorage(forceReset)
        .then(async (s) => {
          const snapshot = await s.load()
          if (!mounted) return
          useStore.setState({
            storage: s,
            ready: true,
            ...snapshotToState(snapshot),
          })
          setupPolling(s)
        })
        .catch(async (err) => {
          if (!mounted) return
          console.error("Failed to load preferred storage, falling back to local database:", err)
          reportError(translate("errLoadData", getStoredLocale()), err)

          try {
            let fallbackStore: Storage
            if (isElectron()) {
              const { ElectronSqlStorage } = await import("@/shared/storage/electron-sql")
              fallbackStore = new ElectronSqlStorage()
            } else if (isTauri()) {
              const { TauriSqlStorage } = await import("@/shared/storage/tauri-sql")
              fallbackStore = new TauriSqlStorage()
            } else {
              const { WebFallbackStorage } = await import("@/shared/storage/web-fallback")
              fallbackStore = new WebFallbackStorage()
            }

            await fallbackStore.init()
            const snapshot = await fallbackStore.load()

            if (!mounted) return
            useStore.setState({
              storage: fallbackStore,
              ready: true,
              ...snapshotToState(snapshot),
            })
          } catch (fallbackErr) {
            console.error("Critical: Fallback storage failed as well", fallbackErr)
            if (mounted) {
              useStore.setState({ ready: true })
            }
          }
        })
    }

    loadStorage(false)

    import("@/features/auth/lib/supabase")
      .then(({ supabase, supabaseConfigured, getCurrentUserId }) => {
        if (!mounted) return

        const envUserId = import.meta.env.VITE_SUPABASE_USER_ID as string | undefined
        if (envUserId) {
          console.info("[Store] Static user ID configured. Bypassing auth events.")
          return
        }

        let lastUserId: string | null = getCurrentUserId()

        const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
          if (!mounted) return
          const currentId = session?.user?.id ?? null
          if (currentId !== lastUserId) {
            console.debug(`[Store] Auth state changed (${event}): ${lastUserId} -> ${currentId}. Reloading storage.`)
            lastUserId = currentId
            useStore.setState({ ready: false })
            loadStorage(true)
          }
        })
        unsubscribe = () => listener.subscription.unsubscribe()
      })
      .catch((err) => reportError(translate("errInitSync", getStoredLocale()), err))

    return () => {
      mounted = false
      unsubscribe?.()
      if (pollInterval) clearInterval(pollInterval)
    }
  }, [])

  return <>{children}</>
}
