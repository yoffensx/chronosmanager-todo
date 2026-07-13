import type { Storage } from "./types"
import { WebFallbackStorage } from "./web-fallback"

export type { Storage, StorageSnapshot } from "./types"

/** True when running inside the native Tauri runtime. */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

let instance: Storage | null = null

/**
 * Returns the appropriate storage backend:
 *  1. Tauri SQLite  — when running as a desktop app
 *  2. SupabaseSyncStorage — when a Supabase user session is active
 *  3. WebFallbackStorage  — anonymous / offline / preview fallback
 *
 * Pass `forceReset = true` to tear down the cached instance (used on login/logout).
 */
export async function getStorage(forceReset = false): Promise<Storage> {
  if (forceReset) instance = null
  if (instance) return instance

  if (isTauri()) {
    const { TauriSqlStorage } = await import("./tauri-sql")
    instance = new TauriSqlStorage()
    await instance.init()
    return instance
  }

  // Check for an active Supabase session (only when Supabase is configured)
  const { supabase, supabaseConfigured } = await import("@/lib/supabase")

  if (supabaseConfigured) {
    const {
      data: { session },
    } = await supabase.auth.getSession()

    if (session?.user) {
      const { SupabaseSyncStorage } = await import("./supabase-sync")
      instance = new SupabaseSyncStorage()
    } else {
      instance = new WebFallbackStorage()
    }
  } else {
    instance = new WebFallbackStorage()
  }

  await instance.init()
  return instance
}
