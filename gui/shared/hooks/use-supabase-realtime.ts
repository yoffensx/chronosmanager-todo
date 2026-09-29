import { useEffect, useRef, useState } from "react"
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js"
import { getSupabase } from "@/features/auth/lib/supabase"
import { useStore, snapshotToState } from "@/shared/lib/store"
import { tablesDiffer } from "@/shared/lib/snapshot-diff"
import { useAuth } from "@/features/auth/lib/auth"

import { useShallow } from "zustand/react/shallow"

/**
 * Дедупликация полного снапшота: если контент не изменился (например, это
 * эхо нашего же изменения, вернувшееся по realtime), стор не трогаем —
 * иначе каждая локальная правка вызывала вторую полную перерисовку UI
 * из-за новых ссылок объектов. Сравнение — по fingerprint'ам (snapshot-diff.ts):
 * без JSON.stringify целых таблиц на UI-потоке.
 */
function snapshotChanged(
  snapshot: Pick<ReturnType<typeof useStore.getState>, "tasks" | "boards" | "columns" | "labels">,
): boolean {
  const current = useStore.getState()
  return (
    tablesDiffer(snapshot.tasks, current.tasks) ||
    tablesDiffer(snapshot.boards, current.boards) ||
    tablesDiffer(snapshot.columns, current.columns) ||
    tablesDiffer(snapshot.labels, current.labels)
  )
}

export function useSupabaseRealtime() {
  const { user } = useAuth()
  const { ready, storage } = useStore(
    useShallow((s) => ({
      ready: s.ready,
      storage: s.storage,
    }))
  )
  // Скрытое окно (трей) — канал снимается целиком: фоновые realtime-события
  // всё равно приводят к полному ре-лоаду, а после возврата видимости
  // изменения догоняются одним обновлением.
  const [visible, setVisible] = useState(() => typeof document === "undefined" || !document.hidden)
  const wasHidden = useRef(false)

  useEffect(() => {
    const onVisibility = () => setVisible(!document.hidden)
    document.addEventListener("visibilitychange", onVisibility)
    return () => document.removeEventListener("visibilitychange", onVisibility)
  }, [])

  useEffect(() => {
    if (!visible) {
      wasHidden.current = true
      return
    }
    // Возврат из фонового режима: одно догоняющее обновление вместо
    // пропущенного потока realtime-событий.
    if (!wasHidden.current) return
    wasHidden.current = false
    if (!storage || storage.type !== "supabase") return
    const t = setTimeout(async () => {
      try {
        const snapshot = await storage.load()
        if (snapshotChanged(snapshot)) useStore.setState(snapshotToState(snapshot))
      } catch (err) {
        console.error("[realtime] Failed to reload store after visibility change:", err)
      }
    }, 400)
    return () => clearTimeout(t)
  }, [visible, storage])

  useEffect(() => {
    // Only connect to Realtime if the user is authenticated, the store is
    // loaded and the window is visible.
    if (!user || !ready || !storage || storage.type !== "supabase" || !visible) return

    console.debug("[realtime] Subscribing to Supabase changes...")

    // To keep it simple and robust against complex state races,
    // we reload the full data from storage when a remote change happens.
    let debounceTimer: ReturnType<typeof setTimeout>
    const handlePayload = (table: string) => {
      console.debug(`[realtime] Change in ${table}`)
      clearTimeout(debounceTimer)
      debounceTimer = setTimeout(async () => {
        try {
          const snapshot = await storage.load()
          if (snapshotChanged(snapshot)) {
            useStore.setState(snapshotToState(snapshot))
            console.debug("[realtime] Store reloaded after remote change.")
          }
        } catch (err) {
          console.error("[realtime] Failed to reload store:", err)
        }
      }, 500) // 500ms debounce
    }

    // Клиент ленивый: канал создаётся после резолва getSupabase().
    let supabase: SupabaseClient | null = null
    let channel: RealtimeChannel | null = null
    let cancelled = false

    const setup = async () => {
      const sb = await getSupabase()
      if (cancelled) return
      supabase = sb

      channel = sb.channel('kanban_realtime')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'tasks' },
          () => handlePayload("tasks")
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'boards' },
          () => handlePayload("boards")
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'columns' },
          () => handlePayload("columns")
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'labels' },
          () => handlePayload("labels")
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'subtasks' },
          () => handlePayload("subtasks")
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            console.debug("[realtime] Connected!")
          }
        })
    }

    void setup()

    return () => {
      console.debug("[realtime] Unsubscribing...")
      cancelled = true
      clearTimeout(debounceTimer)
      if (supabase && channel) supabase.removeChannel(channel)
    }
  }, [user, ready, storage, visible])
}
