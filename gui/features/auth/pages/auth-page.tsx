import { useState } from "react"
import { motion, AnimatePresence } from "motion/react"
import { Eye, EyeOff, Loader2, LogIn, UserPlus, Github, Fingerprint } from "lucide-react"
import { useAuth } from "@/features/auth/lib/auth"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { cn } from "@/shared/lib/utils"
import { useI18n, type TranslationFn } from "@/shared/lib/i18n"
import { getSupabase } from "@/features/auth/lib/supabase"

export interface AuthPageProps {
  modal?: boolean
  onSuccess?: () => void
}

export function AuthPage({ modal = false, onSuccess }: AuthPageProps) {
  const { signIn, signUp } = useAuth()
  const { t } = useI18n()
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [name, setName] = useState("")
  const [showPw, setShowPw] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  const handleGitHubSignIn = async () => {
    setError(null)
    setLoading(true)
    try {
      const supabase = await getSupabase()
      const { error: err } = await supabase.auth.signInWithOAuth({
        provider: "github",
        options: {
          redirectTo: window.location.origin,
        },
      })
      if (err) {
        setError(err.message)
      } else {
        onSuccess?.()
      }
    } catch (e) {
      setError(String((e as Error).message ?? e))
    } finally {
      setLoading(false)
    }
  }

  const handleAnonymousSignIn = async () => {
    setError(null)
    setLoading(true)
    try {
      const supabase = await getSupabase()
      const { error: err } = await supabase.auth.signInAnonymously()
      if (err) {
        setError(err.message)
      } else {
        onSuccess?.()
      }
    } catch (e) {
      setError(String((e as Error).message ?? e))
    } finally {
      setLoading(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      if (mode === "sign-in") {
        const err = await signIn(email, password)
        if (err) {
          setError(err)
        } else {
          onSuccess?.()
        }
      } else {
        const err = await signUp(email, password, name)
        if (err) {
          setError(err)
        } else {
          setSuccess(true)
        }
      }
    } finally {
      setLoading(false)
    }
  }

  const toggle = () => {
    setMode((m) => (m === "sign-in" ? "sign-up" : "sign-in"))
    setError(null)
    setSuccess(false)
  }

  const formContent = (
    <div className={cn("w-full", !modal && "relative w-full max-w-sm rounded-2xl border border-border bg-card p-8 shadow-2xl")}>
      {/* Logo / title */}
      <div className="mb-8 text-center">
        <h1 className="font-serif text-3xl italic tracking-tight">
          Chronosmanager
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {mode === "sign-in" ? t("signInToAccount") : t("createAccount")}
        </p>
      </div>

        <AnimatePresence mode="wait">
          {success ? (
            <motion.div
              key="success"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="rounded-xl border border-green-500/30 bg-green-500/10 p-4 text-center text-sm text-green-400"
            >
              {t("confirmSentPrefix")}{" "}
              <span className="font-medium">{email}</span>{t("confirmSentSuffix")}
            </motion.div>
          ) : (
            <motion.form
              key={mode}
              initial={{ opacity: 0, x: mode === "sign-in" ? -20 : 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: mode === "sign-in" ? 20 : -20 }}
              transition={{ duration: 0.25 }}
              onSubmit={handleSubmit}
              className="space-y-4"
            >
              {mode === "sign-up" && (
                <div className="space-y-1.5">
                  <Label htmlFor="name">{t("nameLabel")}</Label>
                  <Input
                    id="name"
                    type="text"
                    placeholder={t("namePlaceholder")}
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="you@example.com"
                  autoComplete={mode === "sign-in" ? "username" : "email"}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="password">{t("passwordLabel")}</Label>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPw ? "text" : "password"}
                    placeholder="••••••••"
                    autoComplete={
                      mode === "sign-in" ? "current-password" : "new-password"
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((s) => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    tabIndex={-1}
                    aria-label={showPw ? t("hidePassword") : t("showPassword")}
                  >
                    {showPw ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <AnimatePresence>
                {error && (
                  <motion.p
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                  >
                    {translateError(error, t)}
                  </motion.p>
                )}
              </AnimatePresence>

              <Button
                type="submit"
                disabled={loading}
                className="w-full gap-2"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : mode === "sign-in" ? (
                  <LogIn className="h-4 w-4" />
                ) : (
                  <UserPlus className="h-4 w-4" />
                )}
                {mode === "sign-in" ? t("signIn") : t("signUp")}
              </Button>

              {mode === "sign-in" && (
                <>
                  <div className="relative flex py-1 items-center">
                    <div className="flex-grow border-t border-border/50"></div>
                    <span className="flex-shrink mx-3 text-[10px] text-muted-foreground uppercase">{t("dividerOr")}</span>
                    <div className="flex-grow border-t border-border/50"></div>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleGitHubSignIn}
                    disabled={loading}
                    className="w-full gap-2 press bg-muted/5 hover:bg-muted/10 border-border/50"
                  >
                    <Github className="h-4 w-4 text-foreground" />
                    {t("signInWithGithub")}
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleAnonymousSignIn}
                    disabled={loading}
                    className="w-full gap-2 press bg-muted/5 hover:bg-muted/10 border-border/50 mt-2"
                  >
                    <Fingerprint className="h-4 w-4 text-foreground" />
                    {t("signInAnonymously")}
                  </Button>
                </>
              )}
            </motion.form>
          )}
        </AnimatePresence>

        {!success && (
          <p className="mt-6 text-center text-sm text-muted-foreground">
            {mode === "sign-in" ? t("noAccountYet") : t("haveAccount")}{" "}
            <button
              onClick={toggle}
              className={cn(
                "font-medium text-primary underline-offset-4 hover:underline",
              )}
            >
              {mode === "sign-in" ? t("signUp") : t("signIn")}
            </button>
          </p>
        )}

        <p className="mt-4 text-center text-xs text-muted-foreground/50">
          {t("cloudSyncNote")}
        </p>
      </div>
    )

  if (modal) {
    return formContent
  }

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-background p-4">
      {/* Background glow */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="absolute left-1/2 top-1/3 h-[500px] w-[500px] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-20 blur-[120px]"
          style={{ background: "var(--accent-color, #4c9aff)" }}
        />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-sm"
      >
        {formContent}
      </motion.div>
    </div>
  )
}

/** Перевести типовые ошибки Supabase в текущую локаль. */
function translateError(msg: string, t: TranslationFn): string {
  if (msg.includes("Invalid login credentials")) return t("errInvalidCreds")
  if (msg.includes("Email not confirmed")) return t("errEmailNotConfirmed")
  if (msg.includes("User already registered")) return t("errUserExists")
  if (msg.includes("Password should be at least")) return t("errPasswordShort")
  if (msg.includes("rate limit")) return t("errRateLimit")
  return msg
}
