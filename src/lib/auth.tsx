import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react"
import type { Session, User } from "@supabase/supabase-js"
import { supabase, supabaseConfigured } from "@/lib/supabase"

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
    user: envUserId ? { id: envUserId, email: "api-user@local" } as any : null,
    session: envUserId ? { user: { id: envUserId } } as any : null,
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

    const autoEmail = import.meta.env.VITE_SUPABASE_USER_EMAIL as string | undefined
    const autoPass = import.meta.env.VITE_SUPABASE_USER_PASSWORD as string | undefined

    // Load existing session on mount or perform auto-login
    const initAuth = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (session) {
          setState({
            user: session.user,
            session,
            loading: false,
          })
          return
        }

        if (autoEmail && autoPass) {
          console.info("[Auth] VITE_SUPABASE_USER_EMAIL and PASSWORD detected. Attempting auto-login...")
          const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
            email: autoEmail,
            password: autoPass,
          })

          if (!signInErr && signInData.session) {
            console.info("[Auth] Auto-login successful!")
            setState({
              user: signInData.session.user,
              session: signInData.session,
              loading: false,
            })
            return
          }

          // If user doesn't exist or another auth issue occurred, try auto-signing up
          console.info("[Auth] Auto-login failed or user does not exist. Trying auto-signup...", signInErr?.message)
          const { data: signUpData, error: signUpErr } = await supabase.auth.signUp({
            email: autoEmail,
            password: autoPass,
          })

          if (!signUpErr && signUpData.session) {
            console.info("[Auth] Auto-signup successful!")
            setState({
              user: signUpData.session.user,
              session: signUpData.session,
              loading: false,
            })
            return
          } else if (signUpErr) {
            console.error("[Auth] Auto-signup failed:", signUpErr.message)
          }
        }
      } catch (err) {
        console.error("[Auth] Initialization error:", err)
      } finally {
        setState(prev => ({ ...prev, loading: false }))
      }
    }

    initAuth()

    // Subscribe to auth changes (login, logout, token refresh)
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setState({
        user: session?.user ?? null,
        session: session ?? null,
        loading: false,
      })
    })

    return () => listener.subscription.unsubscribe()
  }, [])

  const signIn = async (email: string, password: string): Promise<string | null> => {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    return error?.message ?? null
  }

  const signUp = async (
    email: string,
    password: string,
    name: string,
  ): Promise<string | null> => {
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { full_name: name } },
    })
    return error?.message ?? null
  }

  const signOut = async () => {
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
