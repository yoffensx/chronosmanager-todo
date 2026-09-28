import { guard } from "@/shared/lib/errors"
import type { StoreGet, StoreSet } from "./types"

export type PersistFn = (op: () => Promise<unknown> | unknown, message?: string) => void

/**
 * Fire-and-forget persistence helper: on failure it reverts state and alerts.
 * Snapshot/rollback semantics are identical to the former inline `persist`
 * closure. Optimistic-concurrency (`revision`) enforcement lives on the
 * privileged side (Electron `chronos-op` / Chronos SQLite v1); GUI task types
 * carry no revision yet, so rollback here restores the last rendered snapshot.
 */
export function makePersist(set: StoreSet, get: StoreGet): PersistFn {
  return (op, message) => {
    const snapshot = {
      ready: get().ready,
      boards: get().boards,
      columns: get().columns,
      tasks: get().tasks,
      labels: get().labels,
      calendars: get().calendars,
      events: get().events,
      templates: get().templates,
      activeTasks: get().activeTasks,
    }
    guard(op, {
      rollback: () => set(snapshot),
      message,
    })
  }
}
