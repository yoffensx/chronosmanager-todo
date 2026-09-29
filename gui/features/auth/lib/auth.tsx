import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react"
import type { Session, User } from "@supabase/supabase-js"
import { getSupabase, supabaseConfigured } from "@/features/auth/lib/supabase"

interface AuthState {
  user: User | null
  session: Session | null
  loading: boolean
}

interface AuthContextValue extends AuthState {
  signIn: (email: string, password: string) => Promise<string | null>
  signUp: (email: string, password: string, name: string) => Promise<string | null>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const envUserId = import.meta.env.VITE_SUPABASE_USER_ID as string | undefined

  const [state, setState] = useState<AuthState>({
    user: envUserId ? { id: envUserId, email: "api-user@local" } as unknown as User : null,
    session: envUserId ? { user: { id: envUserId } as unknown as User } as unknown as Session : null,
    loading: envUserId ? false : supabaseConfigured,
  })

  useEffect(() => {
    // When Supabase is not configured, run fully in local/offline mode.
    if (!supabaseConfigured) return

    // If static user ID is configured, bypass standard auth checks.
    if (envUserId) {
      console.info(`[Auth] Static user ID detected in .env (${envUserId}). Bypassing auth system.`)
      return
    }

    // Клиент теперь ленивый (getSupabase): подписка ставится сразу после
    // резолва клиента, чтобы не терять события между монтированием и getSession.
    let unsub: (() => void) | undefined
    let cancelled = false

    const initAuth = async () => {
      try {
        const supabase = await getSupabase()
        if (cancelled) return

        const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
          setState({
            user: session?.user ?? null,
            session: session ?? null,
            loading: false,
          })
        })
        unsub = () => listener.subscription.unsubscribe()

        // Load existing session on mount
        const { data: { session } } = await supabase.auth.getSession()
        if (cancelled) return
        if (session) {
          setState({
            user: session.user,
            session,
            loading: false,
          })
          return
        }
        setState(prev => ({ ...prev, loading: false }))
      } catch (err) {
        console.error("[Auth] Initialization error:", err)
        if (!cancelled) setState(prev => ({ ...prev, loading: false }))
      }
    }

    initAuth()

    return () => {
      cancelled = true
      unsub?.()
    }
  }, [])

  const signIn = async (email: string, password: string): Promise<string | null> => {
    const supabase = await getSupabase()
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    return error?.message ?? null
  }

  const signUp = async (
    email: string,
    password: string,
    name: string,
  ): Promise<string | null> => {
    const supabase = await getSupabase()
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { full_name: name } },
    })
    return error?.message ?? null
  }

  const signOut = async () => {
    const supabase = await getSupabase()
    await supabase.auth.signOut()
  }

  return (
    <AuthContext.Provider value={{ ...state, signIn, signUp, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider")
  return ctx
}
