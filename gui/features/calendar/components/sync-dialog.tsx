import { useRef, useState } from "react"
import { format } from "date-fns"
import {
  CalendarPlus,
  Download,
  Globe,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react"
import { useShallow } from "zustand/react/shallow"
import { useStore } from "@/shared/lib/store"
import {
  disconnectGoogle,
  getGoogleClientId,
  googleSignIn,
  pushTasksToGoogle,
  setGoogleClientId,
} from "@/shared/lib/google"
import { downloadICS, tasksToICS } from "@/shared/lib/ics"
import { useI18n } from "@/shared/lib/i18n"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import type { ExternalCalendar } from "@/shared/lib/types"

function SourceIcon({ source }: { source: ExternalCalendar["source"] }) {
  if (source === "google") return <Globe className="h-3.5 w-3.5" />
  if (source === "ics-url") return <RefreshCw className="h-3.5 w-3.5" />
  return <Upload className="h-3.5 w-3.5" />
}

export function SyncDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const {
    tasks,
    calendars,
    importIcsText,
    addIcsUrlCalendar,
    connectGoogleCalendar,
    resyncCalendar,
    removeCalendar,
  } = useStore(
    useShallow((s) => ({
      tasks: s.tasks,
      calendars: s.calendars,
      importIcsText: s.importIcsText,
      addIcsUrlCalendar: s.addIcsUrlCalendar,
      connectGoogleCalendar: s.connectGoogleCalendar,
      resyncCalendar: s.resyncCalendar,
      removeCalendar: s.removeCalendar,
    }))
  )
  const { t } = useI18n()

  const fileRef = useRef<HTMLInputElement>(null)
  const [icsUrl, setIcsUrl] = useState("")
  const [clientId, setClientId] = useState(() => getGoogleClientId())
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = async (key: string, fn: () => Promise<string>) => {
    setBusy(key)
    setError(null)
    setMessage(null)
    try {
      setMessage(await fn())
    } catch (e) {
      setError(e instanceof Error ? e.message : t("unknownError"))
    } finally {
      setBusy(null)
    }
  }

  const handleFile = async (file: File) => {
    const text = await file.text()
    await run("file", async () => {
      const n = await importIcsText(file.name.replace(/\.ics$/i, ""), text)
      return `${t("eventsImported")} ${n}`
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("calSync")}</DialogTitle>
          <DialogDescription>
            {t("syncDesc")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-5">
          {/* Connected calendars */}
          {calendars.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t("connected")}
              </h3>
              {calendars.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center gap-2.5 rounded-lg border border-border bg-surface px-3 py-2"
                >
                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md"
                    style={{ backgroundColor: `${c.color}22`, color: c.color }}
                  >
                    <SourceIcon source={c.source} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{c.name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {c.lastSyncedAt
                        ? `${t("syncedAt")}: ${format(new Date(c.lastSyncedAt), "dd.MM.yyyy HH:mm")}`
                        : t("notSynced")}
                    </p>
                  </div>
                  {c.source !== "ics-file" && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("syncAction")}
                      disabled={busy !== null}
                      onClick={() =>
                        run(`sync-${c.id}`, async () => {
                          const n = await resyncCalendar(c.id)
                          return `${t("eventsUpdated")} ${n}`
                        })
                      }
                    >
                      {busy === `sync-${c.id}` ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <RefreshCw className="h-4 w-4" />
                      )}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("removeCalendar")}
                    onClick={() => {
                      removeCalendar(c.id)
                      if (c.source === "google") disconnectGoogle()
                    }}
                  >
                    <Trash2 className="h-4 w-4 text-muted-foreground" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          {/* Google */}
          <div className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t("googleCalendar")}
            </h3>
            <Input
              placeholder="OAuth Client ID (…apps.googleusercontent.com)"
              value={clientId}
              onChange={(e) => {
                setClientId(e.target.value)
                setGoogleClientId(e.target.value)
              }}
            />
            <Button
              disabled={!clientId.trim() || busy !== null}
              onClick={() =>
                run("google", async () => {
                  const n = await connectGoogleCalendar()
                  return `${t("connectedImported")} ${n}`
                })
              }
            >
              {busy === "google" ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Globe className="mr-2 h-4 w-4" />
              )}
              {t("connectGoogle")}
            </Button>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {t("googleHint")}
            </p>
          </div>

          {/* ICS URL */}
          <div className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t("icsSubscription")}
            </h3>
            <div className="flex gap-2">
              <Input
                placeholder="https://calendar.google.com/…/basic.ics"
                value={icsUrl}
                onChange={(e) => setIcsUrl(e.target.value)}
              />
              <Button
                variant="outline"
                disabled={!icsUrl.trim() || busy !== null}
                onClick={() =>
                  run("url", async () => {
                    const n = await addIcsUrlCalendar(t("icsSubscriptionName"), icsUrl.trim())
                    setIcsUrl("")
                    return `${t("eventsImported")} ${n}`
                  })
                }
              >
                {busy === "url" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CalendarPlus className="h-4 w-4" />
                )}
              </Button>
            </div>
          </div>

          {/* File import + export */}
          <div className="flex gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".ics,text/calendar"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) handleFile(f)
                e.target.value = ""
              }}
            />
            <Button
              variant="outline"
              className="flex-1"
              disabled={busy !== null}
              onClick={() => fileRef.current?.click()}
            >
              <Upload className="mr-2 h-4 w-4" />
              {t("importIcs")}
            </Button>
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => downloadICS(tasksToICS(tasks))}
            >
              <Download className="mr-2 h-4 w-4" />
              {t("exportTasks")}
            </Button>
          </div>

          {message && (
            <p className="rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-sm text-primary">
              {message}
            </p>
          )}
          {error && (
            <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
