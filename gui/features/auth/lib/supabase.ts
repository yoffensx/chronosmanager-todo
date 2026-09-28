import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { translate } from "@/shared/lib/i18n"
import { getStoredLocale } from "@/shared/lib/theme"

// Vite exposes vars with VITE_ prefix; the integration sets NEXT_PUBLIC_ vars.
// We accept both, so the app works in preview and in production.
const url =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined) ??
  (import.meta.env.NEXT_PUBLIC_SUPABASE_URL as string | undefined) ??
  ""

const key =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ??
  (import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string | undefined) ??
  ""

/** Whether Supabase is properly configured in this environment. */
export const supabaseConfigured = Boolean(url && key)

/** Singleton browser client. May be unconfigured — always check `supabaseConfigured`. */
export const supabase: SupabaseClient = supabaseConfigured
  ? createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true },
    })
  : // Create a no-op stub that won't throw on import
    createClient("https://placeholder.supabase.co", "placeholder", {
      auth: { persistSession: false, autoRefreshToken: false },
    })

if (!supabaseConfigured) {
  console.info("[v0] Supabase not configured — running in offline/local mode")
}

// Cache the authenticated user id from a supported public API instead of
// reaching into the client's private `_session` field (which breaks on upgrade
// and can be null during races). Kept in sync via onAuthStateChange.
const envUserId = import.meta.env.VITE_SUPABASE_USER_ID as string | undefined
let currentUserId: string | null = envUserId || null

if (supabaseConfigured && !envUserId) {
  supabase.auth
    .getSession()
    .then(({ data }) => {
      currentUserId = data.session?.user?.id ?? null
    })
    .catch(() => {
      currentUserId = null
    })
  supabase.auth.onAuthStateChange((_event, session) => {
    currentUserId = session?.user?.id ?? null
  })
}

/** Synchronous best-effort accessor for the current user id (or null). */
export function getCurrentUserId(): string | null {
  return currentUserId
}

/** Awaitable accessor that resolves the current user id, refreshing if needed. */
export async function requireUserId(): Promise<string> {
  if (currentUserId) return currentUserId
  if (envUserId) return envUserId
  const { data } = await supabase.auth.getSession()
  currentUserId = data.session?.user?.id ?? null
  if (!currentUserId) {
    throw new Error(translate("errNoSupabaseSession", getStoredLocale()))
  }
  return currentUserId
}
