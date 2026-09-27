import { useEffect, useState } from "react"
import { motion, type Variants } from "motion/react"
import { Check, Copy, Key, Loader2, Plus, Trash2, TriangleAlert } from "lucide-react"
import {
  agentApiBaseUrl,
  createApiToken,
  listApiTokens,
  revokeApiToken,
  type ApiToken,
} from "@/shared/lib/api-tokens"
import { supabaseConfigured } from "@/features/auth/lib/supabase"
import { useAuth } from "@/features/auth/lib/auth"
import { useI18n } from "@/shared/lib/i18n"
import { formatDateTime } from "@/shared/lib/dates"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"

const item: Variants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { type: "spring", stiffness: 320, damping: 26 } },
}

export function ApiTokensSection() {
  const { t } = useI18n()
  const { user, loading: authLoading } = useAuth()
  const [tokens, setTokens] = useState<ApiToken[]>([])
  const [loading, setLoading] = useState(true)
  const [name, setName] = useState("")
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [freshSecret, setFreshSecret] = useState<string | null>(null)

  const baseUrl = agentApiBaseUrl()

  useEffect(() => {
    if (!user) {
      setLoading(false)
      return
    }
    listApiTokens()
      .then(setTokens)
      .catch((e) => setError(String(e.message ?? e)))
      .finally(() => setLoading(false))
  }, [user])

  async function handleCreate() {
    setError(null)
    setCreating(true)
    try {
      const { token, secret } = await createApiToken(name)
      setTokens((prev) => [token, ...prev])
      setFreshSecret(secret)
      setName("")
    } catch (e) {
      setError(String((e as Error).message ?? e))
    } finally {
      setCreating(false)
    }
  }

  async function handleRevoke(id: string) {
    setTokens((prev) => prev.filter((t) => t.id !== id))
    try {
      await revokeApiToken(id)
    } catch (e) {
      setError(String((e as Error).message ?? e))
      // Reload to reflect true state on failure.
      listApiTokens().then(setTokens).catch(() => {})
    }
  }

  // Not signed in / offline: the agent API needs a cloud account.
  if (!supabaseConfigured || (!user && !authLoading)) {
    return (
      <motion.section variants={item} className="flex flex-col gap-3">
        <SectionHeading />
        <div className="rounded-xl border border-border bg-surface p-4 text-sm text-muted-foreground">
          {t("apiSignInPrompt")}
        </div>
      </motion.section>
    )
  }

  return (
    <motion.section variants={item} className="flex flex-col gap-3">
      <SectionHeading />

      <p className="text-sm text-muted-foreground">
        {t("apiIntro")}
      </p>

      {/* Create */}
      <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4">
        <label htmlFor="token-name" className="text-xs font-medium text-muted-foreground">
          {t("tokenNameLabel")}
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="token-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("tokenNamePlaceholder")}
            className="min-w-0 flex-1"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                handleCreate()
              }
            }}
          />
          <Button onClick={handleCreate} disabled={creating} className="shrink-0">
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            {t("createToken")}
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* One-time secret reveal */}
      {freshSecret && (
        <div className="flex flex-col gap-2 rounded-xl border border-primary/50 bg-primary/10 p-4">
          <div className="flex items-center gap-2 text-sm font-medium text-foreground">
            <Key className="h-4 w-4 text-primary" />
            {t("copyTokenNow")}
          </div>
          <CopyRow value={freshSecret} mono />
          <button
            onClick={() => setFreshSecret(null)}
            className="self-start text-xs text-muted-foreground underline-offset-2 hover:underline"
          >
            {t("tokenSavedHide")}
          </button>
        </div>
      )}

      {/* Token list */}
      <div className="flex flex-col gap-2">
        {loading ? (
          <div className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}
          </div>
        ) : tokens.length === 0 ? (
          <p className="px-1 text-sm text-muted-foreground">{t("noTokensYet")}</p>
        ) : (
          tokens.map((tok) => (
            <div
              key={tok.id}
              className="flex items-center gap-3 rounded-xl border border-border bg-surface p-3"
            >
              <Key className="h-4 w-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{tok.name}</div>
                <div className="truncate font-mono text-xs text-muted-foreground">
                  {tok.tokenPrefix}…
                  {tok.lastUsedAt
                    ? ` · ${t("tokenUsedAt")} ${formatDateTime(tok.lastUsedAt)}`
                    : ` · ${t("tokenNotUsedYet")}`}
                </div>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleRevoke(tok.id)}
                className="shrink-0 text-destructive hover:bg-destructive/10"
                aria-label={`${t("revokeToken")} ${tok.name}`}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))
        )}
      </div>

      {/* Docs */}
      <details className="group rounded-xl border border-border bg-surface p-4">
        <summary className="cursor-pointer select-none list-none text-sm font-medium text-foreground">
          <span className="inline-flex items-center gap-2">
            <span className="text-muted-foreground transition-transform group-open:rotate-90">
              ›
            </span>
            {t("howToConnectAgent")}
          </span>
        </summary>

        <div className="mt-4 flex flex-col gap-4 text-sm">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">{t("baseUrlLabel")}</span>
            <CopyRow value={baseUrl || t("urlAfterSupabase")} mono />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">{t("authLabel")}</span>
            <CopyRow value={`Authorization: Bearer <${t("yourToken")}>`} mono />
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">{t("endpointsLabel")}</span>
            <ul className="flex flex-col gap-1.5 font-mono text-xs text-muted-foreground">
              <li><span className="text-primary">GET</span> / — {t("epDiscovery")}</li>
              <li><span className="text-primary">GET</span> /openapi.json — {t("epOpenapi")}</li>
              <li><span className="text-primary">GET</span> /whoami — {t("epWhoami")}</li>
              <li><span className="text-primary">GET</span> /boards — {t("epBoards")}</li>
              <li><span className="text-primary">POST</span> /boards — {t("newBoardName")}</li>
              <li><span className="text-primary">GET</span> {"/tasks?status=active&q=…&sort=due&cursor=…"} — {t("epTasksList")} ({t("epSearch")})</li>
              <li><span className="text-primary">GET</span> /tasks/&#123;id&#125; — {t("epOneTask")}</li>
              <li><span className="text-primary">POST</span> /tasks — {t("epCreateTask")}</li>
              <li><span className="text-primary">POST</span> /tasks/batch — {t("epBatch")}</li>
              <li><span className="text-primary">PATCH</span> /tasks/&#123;id&#125; — {t("epUpdateTask")}</li>
              <li><span className="text-primary">DELETE</span> /tasks/&#123;id&#125; — {t("epDeleteTask")}</li>
              <li><span className="text-primary">GET</span> /calendar/feed?token=… — {t("epCalendarFeed")}</li>
            </ul>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">{t("calendarFeedLabel")}</span>
            <CopyRow value={`${baseUrl || "<BASE_URL>"}/calendar/feed?token=<${t("yourToken")}>`} mono block />
            <p className="text-xs text-muted-foreground">{t("calendarFeedNote")}</p>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              {t("exampleCreateTask")}
            </span>
            <CopyRow
              value={`curl -X POST "${baseUrl || "<BASE_URL>"}/tasks" \\
  -H "Authorization: Bearer <${t("yourToken")}>" \\
  -H "Content-Type: application/json" \\
  -d '{"title":"...","due":"tomorrow","priority":"high","labels":["..."]}'`}
              mono
              block
            />
          </div>

          <p className="text-xs text-muted-foreground">
            {t("taskFieldsPrefix")} <code className="font-mono">title</code>,{" "}
            <code className="font-mono">description</code>,{" "}
            <code className="font-mono">priority</code> (low/medium/high),{" "}
            <code className="font-mono">dueDate</code>,{" "}
            <code className="font-mono">dueEnd</code>,{" "}
            <code className="font-mono">hasDueTime</code>,{" "}
            <code className="font-mono">recurrence</code>,{" "}
            <code className="font-mono">board</code>/<code className="font-mono">column</code>{" "}
            ({t("orWord")} <code className="font-mono">boardName</code>/<code className="font-mono">columnName</code>),{" "}
            <code className="font-mono">labels</code>, <code className="font-mono">subtasks</code>,{" "}
            <code className="font-mono">completed</code>. {t("taskFieldsNote")}
          </p>
          <p className="text-xs text-muted-foreground">{t("aiTipNote")}</p>
          <p className="text-xs text-muted-foreground">{t("apiV11Note")}</p>
        </div>
      </details>
    </motion.section>
  )
}

function SectionHeading() {
  const { t } = useI18n()
  return (
    <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
      {t("apiTokensHeading")}
    </h2>
  )
}

function CopyRow({
  value,
  mono,
  block,
}: {
  value: string
  mono?: boolean
  block?: boolean
}) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard may be unavailable; ignore.
    }
  }

  return (
    <div className="flex items-start gap-2 rounded-lg border border-border bg-background p-2.5">
      <code
        className={
          (mono ? "font-mono " : "") +
          (block ? "whitespace-pre-wrap " : "truncate ") +
          "min-w-0 flex-1 text-xs text-foreground"
        }
      >
        {value}
      </code>
      <button
        onClick={copy}
        className="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
        aria-label={t("copyAction")}
      >
        {copied ? <Check className="h-4 w-4 text-primary" /> : <Copy className="h-4 w-4" />}
      </button>
    </div>
  )
}
