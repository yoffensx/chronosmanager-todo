import type { Storage, StorageSnapshot } from "./types"
import { WebFallbackStorage } from "./web-fallback"

export type { Storage, StorageSnapshot } from "./types"

/** True when running inside the native Tauri runtime. */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

/** True when running inside the native Electron runtime. */
export function isElectron(): boolean {
  return typeof window !== "undefined" && typeof window.electronAPI !== "undefined"
}

let storagePromise: Promise<Storage> | null = null

/**
 * Returns the appropriate storage backend:
 *  1. Electron/Tauri SQLite — when running as a desktop app
 *  2. SupabaseSyncStorage — when a Supabase user session is active
 *  3. WebFallbackStorage  — anonymous / offline / preview fallback
 *
 * Pass `forceReset = true` to tear down the cached instance (used on login/logout).
 */
export function getStorage(forceReset = false): Promise<Storage> {
  if (forceReset) storagePromise = null
  if (storagePromise) return storagePromise

  storagePromise = (async () => {
    let instance: Storage

    const hasCloudflare = !!(
      import.meta.env.VITE_CLOUDFLARE_ACCOUNT_ID &&
      import.meta.env.VITE_CLOUDFLARE_DATABASE_ID &&
      import.meta.env.VITE_CLOUDFLARE_API_TOKEN
    )

    if (hasCloudflare) {
      const { CloudflareD1SyncStorage } = await import("./cloudflare-d1-sync")
      instance = new CloudflareD1SyncStorage()
    } else {
      const { supabase, supabaseConfigured } = await import("@/lib/supabase")
      const envUserId = import.meta.env.VITE_SUPABASE_USER_ID as string | undefined
      let hasSupabaseUser = false
      if (supabaseConfigured) {
        if (envUserId) {
          hasSupabaseUser = true
        } else {
          try {
            const {
              data: { session },
            } = await supabase.auth.getSession()
            if (session?.user) {
              hasSupabaseUser = true
            }
          } catch (e) {
            console.warn("Failed to check Supabase session, using local fallback:", e)
          }
        }
      }

      if (hasSupabaseUser) {
        const { SupabaseSyncStorage } = await import("./supabase-sync")
        instance = new SupabaseSyncStorage()
      } else if (isElectron()) {
        const { ElectronSqlStorage } = await import("./electron-sql")
        instance = new ElectronSqlStorage()
      } else if (isTauri()) {
        const { TauriSqlStorage } = await import("./tauri-sql")
        instance = new TauriSqlStorage()
      } else {
        instance = new WebFallbackStorage()
      }
    }

    await instance.init()
    return instance
  })()

  return storagePromise
}

export async function getLocalSnapshot(): Promise<StorageSnapshot | null> {
  try {
    let instance: Storage
    if (isElectron()) {
      const { ElectronSqlStorage } = await import("./electron-sql")
      instance = new ElectronSqlStorage()
    } else if (isTauri()) {
      const { TauriSqlStorage } = await import("./tauri-sql")
      instance = new TauriSqlStorage()
    } else {
      instance = new WebFallbackStorage()
    }
    await instance.init()
    return await instance.load()
  } catch (e) {
    console.error("Failed to load local offline snapshot", e)
    return null
  }
}
