import { useEffect, type ReactNode } from "react"
import { create } from "zustand"
import { getStorage, type Storage, type StorageSnapshot } from "@/shared/storage"
import { reportError } from "@/shared/lib/errors"
import { translate } from "@/shared/lib/i18n"
import { getStoredLocale } from "@/shared/lib/theme"
import { isActiveTask } from "@/shared/lib/types"
import { tablesDiffer } from "@/shared/lib/snapshot-diff"
import { clearUndoHistory } from "@/shared/lib/undo-history"
import { createBoardsSlice } from "./store/boards-slice"
import { createCalendarsSlice } from "./store/calendars-slice"
import { makePersist } from "./store/persist"
import { createTasksSlice } from "./store/tasks-slice"
import { createTemplatesSlice } from "./store/templates-slice"
import { withUndoHistory } from "./store/undo-wrap"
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

    // Undo-история: каждое действие слайса снимает снапшот «до» (undo-wrap).
    // Транзиентные действия (drag, помодоро) обёртка пропускает.
    ...withUndoHistory(createBoardsSlice(set, get, persist), get),
    ...withUndoHistory(createTasksSlice(set, get, persist), get),
    ...withUndoHistory(createCalendarsSlice(set, get, persist), get),
    ...withUndoHistory(createTemplatesSlice(set, get, persist), get),
  }
})

export function StoreProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    let mounted = true
    let unsubscribe: (() => void) | undefined
    let pollInterval: ReturnType<typeof setInterval> | null = null
    let currentStorage: Storage | null = null

    const checkAndApplyUpdate = async (s: Storage) => {
      try {
        const snapshot = await s.load()
        if (!mounted) return
        const current = useStore.getState()
        // Дедуп по fingerprint'ам (snapshot-diff.ts): локальная сторона
        // кэшируется по ссылкам массивов, гигантские JSON-строки не строятся.
        const changed =
          tablesDiffer(snapshot.tasks, current.tasks) ||
          tablesDiffer(snapshot.boards, current.boards) ||
          tablesDiffer(snapshot.columns, current.columns) ||
          tablesDiffer(snapshot.labels, current.labels) ||
          tablesDiffer(snapshot.calendars, current.calendars) ||
          tablesDiffer(snapshot.events, current.events) ||
          tablesDiffer(snapshot.templates, current.templates)
        if (changed) {
          console.debug("[Polling] Changes detected, updating store state")
          useStore.setState(snapshotToState(snapshot))
        }
      } catch (e) {
        console.error("[Polling] Failed to reload data:", e)
      }
    }

    const onFocus = () => {
      if (currentStorage && typeof document !== "undefined" && !document.hidden) {
        void checkAndApplyUpdate(currentStorage)
      }
    }

    const onVisibilityChange = () => {
      if (currentStorage && typeof document !== "undefined" && !document.hidden) {
        void checkAndApplyUpdate(currentStorage)
      }
    }

    if (typeof window !== "undefined") {
      window.addEventListener("focus", onFocus)
      document.addEventListener("visibilitychange", onVisibilityChange)
    }

    // Реактивность для всех хранилищ:
    // Supabase использует редкий polling (30c) как страховку к realtime WebSocket.
    // Локальный SQLite (Tauri/Electron) поллится каждые 5с для мгновенного отражения внешних изменений (ИИ/CLI/MCP).
    const setupPolling = (s: Storage) => {
      currentStorage = s
      if (pollInterval) {
        clearInterval(pollInterval)
        pollInterval = null
      }

      const intervalMs = s.type === "supabase" ? 30000 : 5000

      pollInterval = setInterval(async () => {
        // Окно скрыто (в трее) — пропускаем тик: полный ре-лоад по сети ради
        // страховочного полла в фоне не нужен, focus/visibility догонит при показе.
        if (typeof document !== "undefined" && document.hidden) return
        await checkAndApplyUpdate(s)
      }, intervalMs)
    }

    const loadStorage = (forceReset = false) => {
      getStorage(forceReset)
        .then(async (s) => {
          const snapshot = await s.load()
          if (!mounted) return
          // Новая порция данных (старт или смена аккаунта) — старая история
          // undo к ней не применима.
          clearUndoHistory()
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

          // Повторно нативный адаптер (Electron/Tauri) не создаём: его сбой
          // детерминирован (ABI native-модуля, IPC, миграции), и прежний
          // «fallback» гарантированно падал вторым кругом. Тихо уходим в
          // localStorage-фолбэк, чтобы приложение оставалось рабочим;
          // тост показываем только если не работает и он.
          try {
            const { WebFallbackStorage } = await import("@/shared/storage/web-fallback")
            const fallbackStore: Storage = new WebFallbackStorage()

            await fallbackStore.init()
            const snapshot = await fallbackStore.load()

            if (!mounted) return
            clearUndoHistory()
            useStore.setState({
              storage: fallbackStore,
              ready: true,
              ...snapshotToState(snapshot),
            })
          } catch (fallbackErr) {
            console.error("Critical: Fallback storage failed as well", fallbackErr)
            if (mounted) {
              reportError(translate("errLoadData", getStoredLocale()), err)
              useStore.setState({ ready: true })
            }
          }
        })
    }

    loadStorage(false)

    import("@/features/auth/lib/supabase")
      .then(async ({ getSupabase, getCurrentUserId }) => {
        if (!mounted) return

        const envUserId = import.meta.env.VITE_SUPABASE_USER_ID as string | undefined
        if (envUserId) {
          console.info("[Store] Static user ID configured. Bypassing auth events.")
          return
        }

        let lastUserId: string | null = getCurrentUserId()

        const supabase = await getSupabase()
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
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", onFocus)
        document.removeEventListener("visibilitychange", onVisibilityChange)
      }
    }
  }, [])

  return <>{children}</>
}
