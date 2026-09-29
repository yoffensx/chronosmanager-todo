import { useEffect, useState } from "react"
import { motion, type Variants } from "motion/react"
import { Cloud, CloudLightning, CloudOff, Database, Loader2, RefreshCw, TriangleAlert, LogIn } from "lucide-react"
import { useAuth } from "@/features/auth/lib/auth"
import { useI18n } from "@/shared/lib/i18n"
import { supabaseConfigured } from "@/features/auth/lib/supabase"
import { Button } from "@/shared/ui/button"
import { getLocalSnapshot, type StorageSnapshot } from "@/shared/storage"
import { useStore } from "@/shared/lib/store"
import { clearUndoHistory } from "@/shared/lib/undo-history"
import { Dialog, DialogContent, DialogTrigger } from "@/shared/ui/dialog"
import { AuthPage } from "@/features/auth/pages/auth-page"

const item: Variants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { type: "spring", stiffness: 320, damping: 26 } },
}

export function CloudSyncSection() {
  const { t, locale } = useI18n()
  const { user, loading: authLoading, signOut } = useAuth()
  const storage = useStore((s) => s.storage)
  const [localSnapshot, setLocalSnapshot] = useState<StorageSnapshot | null>(null)
  const [checkingLocal, setCheckingLocal] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [syncSuccess, setSyncSuccess] = useState(false)
  const [authOpen, setAuthOpen] = useState(false)

  useEffect(() => {
    async function checkLocalData() {
      try {
        const snap = await getLocalSnapshot()
        if (snap && (snap.boards.length > 0 || snap.tasks.length > 0)) {
          setLocalSnapshot(snap)
        } else {
          setLocalSnapshot(null)
        }
      } catch (e) {
        console.error(e)
      } finally {
        setCheckingLocal(false)
      }
    }
    checkLocalData()
  }, [user])

  async function handleSyncLocalToCloud() {
    if (!localSnapshot || !storage) return
    setSyncError(null)
    setSyncSuccess(false)
    setSyncing(true)
    try {
      // replaceAll will overwrite the Supabase tables for the user with local snapshot
      await storage.replaceAll(localSnapshot)
      
      // Reload the state into useStore
      const freshSnapshot = await storage.load()
      // Датасет перезаписан целиком — прежняя история undo к нему неприменима.
      clearUndoHistory()
      useStore.setState({
        ...freshSnapshot,
        activeTasks: freshSnapshot.tasks.filter((t) => !t.archivedAt && !t.deletedAt),
      })
      
      setSyncSuccess(true)
      // Reset local snapshot state since it's now synced
      setLocalSnapshot(null)
    } catch (e) {
      setSyncError(String((e as Error).message ?? e))
    } finally {
      setSyncing(false)
    }
  }

  // 1. Supabase not configured in .env
  if (!supabaseConfigured) {
    return (
      <motion.section variants={item} className="flex flex-col gap-3">
        <SectionHeading />
        <div className="rounded-xl border border-border bg-surface p-4 text-sm text-muted-foreground flex gap-3 items-center">
          <CloudOff className="h-5 w-5 text-muted-foreground shrink-0" />
          <div>
            <div className="font-semibold text-foreground">{t("syncDisabledTitle")}</div>
            <div className="text-xs mt-0.5">{t("syncDisabledDesc")}</div>
          </div>
        </div>
      </motion.section>
    )
  }

  if (authLoading) {
    return (
      <motion.section variants={item} className="flex flex-col gap-3">
        <SectionHeading />
        <div className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}
        </div>
      </motion.section>
    )
  }

  // 2. Supabase configured but user is NOT signed in
  if (!user) {
    return (
      <motion.section variants={item} className="flex flex-col gap-3">
        <SectionHeading />
        <div className="rounded-xl border border-border bg-surface p-4 text-sm text-muted-foreground flex flex-col gap-4">
          <div className="flex gap-3 items-center">
            <CloudLightning className="h-5 w-5 text-amber-500 shrink-0" />
            <div>
              <div className="font-semibold text-foreground">{t("localModeActive")}</div>
              <div className="text-xs mt-0.5">{t("localModeDesc")}</div>
            </div>
          </div>
          
          <Dialog open={authOpen} onOpenChange={setAuthOpen}>
            <DialogTrigger asChild>
              <Button className="self-start press text-xs gap-1.5">
                <LogIn className="h-3.5 w-3.5" />
                {t("signIn")}
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-sm border-border bg-card p-6 shadow-2xl rounded-2xl">
              <AuthPage modal onSuccess={() => setAuthOpen(false)} />
            </DialogContent>
          </Dialog>
        </div>
      </motion.section>
    )
  }

  // 3. User is signed in and syncing to cloud
  const localBoardsCount = localSnapshot?.boards?.length ?? 0
  const localTasksCount = localSnapshot?.tasks?.length ?? 0
  const hasLocalData = localBoardsCount > 0 || localTasksCount > 0

  return (
    <motion.section variants={item} className="flex flex-col gap-3">
      <SectionHeading />

      <div className="rounded-xl border border-border bg-surface p-4 flex flex-col gap-4">
        {/* Status */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex gap-3 items-start">
            <Cloud className="h-5 w-5 text-primary shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-foreground">{t("cloudSyncActive")}</div>
              <div className="text-xs text-muted-foreground mt-0.5">
                {t("signedInAs")} <span className="font-medium text-foreground">{user.email}</span>
              </div>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => signOut()} className="shrink-0 press">
            {t("signOut")}
          </Button>
        </div>

        {/* Sync Local Data alert */}
        {hasLocalData && !checkingLocal && (
          <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 flex flex-col gap-3">
            <div className="flex gap-3 items-start">
              <Database className="h-5 w-5 text-primary shrink-0 mt-0.5" />
              <div className="text-sm">
                <div className="font-semibold text-foreground">
                  {t("localDataFound")}
                </div>
                <div className="text-xs text-muted-foreground mt-1">
                  {t("localDataFoundDesc")}{" "}
                  <span className="font-semibold text-foreground">
                    ({locale === "ru" 
                      ? `${localBoardsCount} досок, ${localTasksCount} задач`
                      : `${localBoardsCount} boards, ${localTasksCount} tasks`}
                    )
                  </span>
                </div>
                <div className="text-xs text-amber-500 font-medium mt-1">
                  {t("syncOverwriteWarning")}
                </div>
              </div>
            </div>

            <Button
              onClick={handleSyncLocalToCloud}
              disabled={syncing}
              className="self-start press text-xs"
            >
              {syncing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              )}
              {t("uploadLocalToCloud")}
            </Button>
          </div>
        )}

        {syncSuccess && (
          <div className="rounded-xl border border-green-500/20 bg-green-500/5 p-3 text-xs text-green-400">
            {t("syncSuccessMsg")}
          </div>
        )}

        {syncError && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{syncError}</span>
          </div>
        )}
      </div>
    </motion.section>
  )
}

function SectionHeading() {
  const { t } = useI18n()
  return (
    <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
      {t("cloudSyncHeading")}
    </h2>
  )
}
