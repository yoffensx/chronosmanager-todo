import { useEffect } from "react"
import { supabase } from "@/features/auth/lib/supabase"
import { useStore } from "@/shared/lib/store"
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

    console.log("[realtime] Subscribing to Supabase changes...")
    
    // Create a channel that listens to all relevant tables
    const channel = supabase.channel('kanban_realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks' },
        (payload) => handlePayload("tasks", payload)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'boards' },
        (payload) => handlePayload("boards", payload)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'columns' },
        (payload) => handlePayload("columns", payload)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'labels' },
        (payload) => handlePayload("labels", payload)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'subtasks' },
        (payload) => handlePayload("subtasks", payload)
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          console.log("[realtime] Connected!")
        }
      })

    // To keep it simple and robust against complex state races,
    // we reload the full data from storage when a remote change happens.
    // A debounce could be added here if needed for high-frequency updates.
    let debounceTimer: NodeJS.Timeout
    const handlePayload = (table: string, payload: any) => {
      console.log(`[realtime] Change in ${table}:`, payload)
      clearTimeout(debounceTimer)
      debounceTimer = setTimeout(async () => {
        try {
          const snapshot = await storage.load()
          // Update the store with the fresh data
          useStore.setState({
            boards: snapshot.boards,
            columns: snapshot.columns,
            tasks: snapshot.tasks,
            labels: snapshot.labels,
            activeTasks: snapshot.tasks.filter((t: any) => !t.archivedAt && !t.deletedAt),
          })
          console.log("[realtime] Store reloaded after remote change.")
        } catch (err) {
          console.error("[realtime] Failed to reload store:", err)
        }
      }, 500) // 500ms debounce
    }

    return () => {
      console.log("[realtime] Unsubscribing...")
      clearTimeout(debounceTimer)
      supabase.removeChannel(channel)
    }
  }, [user, ready, storage])
}
