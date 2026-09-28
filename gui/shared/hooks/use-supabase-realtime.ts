import { useEffect } from "react"
import { supabase } from "@/features/auth/lib/supabase"
import { useStore, snapshotToState } from "@/shared/lib/store"
import { useAuth } from "@/features/auth/lib/auth"

import { useShallow } from "zustand/react/shallow"

export function useSupabaseRealtime() {
  const { user } = useAuth()
  const { ready, storage } = useStore(
    useShallow((s) => ({
      ready: s.ready,
      storage: s.storage,
    }))
  )

  useEffect(() => {
    // Only connect to Realtime if the user is authenticated and the store is ready (loaded).
    if (!user || !ready || !storage || storage.type !== "supabase") return

    console.debug("[realtime] Subscribing to Supabase changes...")

    // Create a channel that listens to all relevant tables
    const channel = supabase.channel('kanban_realtime')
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

    // To keep it simple and robust against complex state races,
    // we reload the full data from storage when a remote change happens.
    // A debounce could be added here if needed for high-frequency updates.
    let debounceTimer: ReturnType<typeof setTimeout>
    const handlePayload = (table: string) => {
      console.debug(`[realtime] Change in ${table}`)
      clearTimeout(debounceTimer)
      debounceTimer = setTimeout(async () => {
        try {
          const snapshot = await storage.load()
          // Update the store with the fresh data
          useStore.setState(snapshotToState(snapshot))
          console.debug("[realtime] Store reloaded after remote change.")
        } catch (err) {
          console.error("[realtime] Failed to reload store:", err)
        }
      }, 500) // 500ms debounce
    }

    return () => {
      console.debug("[realtime] Unsubscribing...")
      clearTimeout(debounceTimer)
      supabase.removeChannel(channel)
    }
  }, [user, ready, storage])
}
