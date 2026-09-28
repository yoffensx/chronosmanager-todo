import { useEffect, type ReactNode } from "react"
import { create } from "zustand"
import { getStorage, type Storage, isElectron, isTauri } from "@/shared/storage"
import { reportError } from "@/shared/lib/errors"
import { translate } from "@/shared/lib/i18n"
import { getStoredLocale } from "@/shared/lib/theme"
import { createBoardsSlice } from "./store/boards-slice"
import { createCalendarsSlice } from "./store/calendars-slice"
import { makePersist } from "./store/persist"
import { createTasksSlice } from "./store/tasks-slice"
import { createTemplatesSlice } from "./store/templates-slice"
import type { PrivateStoreState } from "./store/types"

export type { StoreContextValue, StoreState } from "./store/types"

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
    let realtimeChannel: any = null
    let pollInterval: any = null

    const setupRealtime = (s: Storage) => {
      if (pollInterval) {
        clearInterval(pollInterval)
        pollInterval = null
      }
      import("@/features/auth/lib/supabase").then(({ supabase, supabaseConfigured }) => {
        if (!supabaseConfigured || !mounted) return
        if (s.constructor.name !== "SupabaseSyncStorage" && s.type !== "supabase") return

        if (realtimeChannel) {
          console.info("[Realtime] Removing existing subscription...")
          supabase.removeChannel(realtimeChannel)
          realtimeChannel = null
        }

        console.info("[Realtime] Subscribing to Supabase table changes...")
        realtimeChannel = supabase
          .channel("supabase-realtime-sync")
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "tasks" },
            async (payload) => {
              console.log("[Realtime] Tasks change detected:", payload)
              try {
                const snapshot = await s.load()
                if (!mounted) return
                useStore.setState({
                  ...snapshot,
                  activeTasks: snapshot.tasks.filter((t) => !t.archivedAt && !t.deletedAt),
                })
              } catch (e) {
                console.error("[Realtime] Failed to reload tasks on change:", e)
              }
            }
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "boards" },
            async () => {
              try {
                const snapshot = await s.load()
                if (!mounted) return
                useStore.setState({ ...snapshot })
              } catch (e) {
                console.error("[Realtime] Failed to reload boards on change:", e)
              }
            }
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "columns" },
            async () => {
              try {
                const snapshot = await s.load()
                if (!mounted) return
                useStore.setState({ ...snapshot })
              } catch (e) {
                console.error("[Realtime] Failed to reload columns on change:", e)
              }
            }
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "labels" },
            async () => {
              try {
                const snapshot = await s.load()
                if (!mounted) return
                useStore.setState({ ...snapshot })
              } catch (e) {
                console.error("[Realtime] Failed to reload labels on change:", e)
              }
            }
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "subtasks" },
            async () => {
              try {
                const snapshot = await s.load()
                if (!mounted) return
                useStore.setState({ ...snapshot })
              } catch (e) {
                console.error("[Realtime] Failed to reload subtasks on change:", e)
              }
            }
          )
          .subscribe()

        pollInterval = setInterval(async () => {
          try {
            const snapshot = await s.load()
            if (!mounted) return
            const currentState = useStore.getState()

            const tasksChanged = JSON.stringify(snapshot.tasks) !== JSON.stringify(currentState.tasks)
            const boardsChanged = JSON.stringify(snapshot.boards) !== JSON.stringify(currentState.boards)
            const columnsChanged = JSON.stringify(snapshot.columns) !== JSON.stringify(currentState.columns)
            const labelsChanged = JSON.stringify(snapshot.labels) !== JSON.stringify(currentState.labels)

            if (tasksChanged || boardsChanged || columnsChanged || labelsChanged) {
              console.log("[Polling] Changes detected, updating store state")
              useStore.setState({
                ...snapshot,
                activeTasks: snapshot.tasks.filter((t) => !t.archivedAt && !t.deletedAt),
              })
            }
          } catch (e) {
            console.error("[Polling] Failed to reload Supabase data:", e)
          }
        }, 3000)
      })
    }

    const loadStorage = (forceReset = false) => {
      getStorage(forceReset)
        .then(async (s) => {
          const snapshot = await s.load()
          if (!mounted) return
          useStore.setState({
            storage: s,
            ready: true,
            ...snapshot,
            activeTasks: snapshot.tasks.filter((t) => !t.archivedAt && !t.deletedAt),
          })
          setupRealtime(s)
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
              ...snapshot,
              activeTasks: snapshot.tasks.filter((t) => !t.archivedAt && !t.deletedAt),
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
            console.log(`[Store] Auth state changed (${event}): ${lastUserId} -> ${currentId}. Reloading storage.`)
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
      if (realtimeChannel) {
        import("@/features/auth/lib/supabase").then(({ supabase }) => {
          supabase.removeChannel(realtimeChannel)
        })
      }
      if (pollInterval) clearInterval(pollInterval)
    }
  }, [])

  return <>{children}</>
}
