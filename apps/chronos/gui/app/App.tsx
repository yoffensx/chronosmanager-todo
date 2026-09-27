import { useEffect, useState } from "react"
import { Outlet, useLocation, useNavigate } from "react-router-dom"
import { Sidebar } from "@/shared/components/sidebar"
import { MobileNav } from "@/shared/components/mobile-nav"
import { CommandPalette } from "@/shared/components/command-palette"
import { QuickAddDialog } from "@/shared/components/quick-add-dialog"
import { PomodoroWidget } from "@/features/pomodoro/components/pomodoro-widget"
import { useShallow } from "zustand/react/shallow"
import { useStore } from "@/shared/lib/store"
import { useI18n } from "@/shared/lib/i18n"
import { useHotkeys } from "@/shared/lib/hotkeys"
import { useDeadlineNotifications } from "@/shared/lib/notifications"
import { PomodoroProvider } from "@/features/pomodoro/lib/pomodoro"
import { UndoProvider } from "@/shared/lib/undo"
import { AuthProvider, useAuth } from "@/features/auth/lib/auth"
import { AuthPage } from "@/features/auth/pages/auth-page"
import { supabaseConfigured } from "@/features/auth/lib/supabase"
import { useSupabaseRealtime } from "@/shared/hooks/use-supabase-realtime"
import { ErrorBoundary } from "@/app/error-boundary"
import { ErrorToaster } from "@/shared/components/error-toaster"

export function App() {
  return (
    <AuthProvider>
      <ErrorToaster />
      <AppInner />
    </AuthProvider>
  )
}

function AppInner() {
  const { user, loading: authLoading } = useAuth()
  const { ready, createBoard } = useStore(
    useShallow((s) => ({
      ready: s.ready,
      createBoard: s.createBoard,
    }))
  )
  const { t } = useI18n()
  const navigate = useNavigate()
  const { match } = useHotkeys()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [quickAddDue, setQuickAddDue] = useState<string | null>(null)
  const [quickAddTitle, setQuickAddTitle] = useState("")
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const location = useLocation()

  useDeadlineNotifications()
  useSupabaseRealtime()

  // Close the mobile drawer whenever the route changes.
  useEffect(() => {
    setSidebarOpen(false)
  }, [location.pathname])

  useEffect(() => {
    const todayISO = () => {
      const d = new Date()
      d.setHours(0, 0, 0, 0)
      return d.toISOString()
    }

    const onKeyDown = (e: KeyboardEvent) => {
      const action = match(e)
      if (!action) return
      e.preventDefault()

      switch (action) {
        case "commandPalette":
          setPaletteOpen((v) => !v)
          break
        case "quickAdd":
          setQuickAddTitle("")
          setQuickAddDue(null)
          setQuickAddOpen(true)
          break
        case "createToday":
          setQuickAddTitle("")
          setQuickAddDue(todayISO())
          setQuickAddOpen(true)
          break
        case "createBoard":
          void (async () => {
            const id = await createBoard(t("newBoardName"))
            navigate(`/board/${id}`)
          })()
          break
        case "toggleMenu":
          setSidebarOpen((v) => !v)
          break
        case "goBoard":
          navigate("/board")
          break
        case "goCalendar":
          navigate("/calendar")
          break
        case "goViews":
          navigate("/views")
          break
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [match, createBoard, navigate])

  // The command palette's "create task" action dispatches this event with the
  // typed text; open quick-add prefilled so the title isn't lost.
  useEffect(() => {
    const onQuickAdd = (e: Event) => {
      const title = (e as CustomEvent<{ title?: string }>).detail?.title ?? ""
      setQuickAddTitle(title)
      setQuickAddDue(null)
      setQuickAddOpen(true)
    }
    window.addEventListener("chronos:quick-add", onQuickAdd)
    return () => window.removeEventListener("chronos:quick-add", onQuickAdd)
  }, [])

  // Show spinner while Supabase resolves the session (only when configured)
  if (supabaseConfigured && authLoading) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-background text-sm text-muted-foreground">
        {t("loading")}
      </div>
    )
  }

  // We no longer force show AuthPage here. The user can use the app offline/locally by default.

  return (
    <PomodoroProvider>
    <UndoProvider>
      <div
        // No bg here: <body> paints var(--background) and hosts the animated
        // background layer (body::before), which must show through this root.
        className="fixed inset-0 flex h-[100dvh] w-full overflow-hidden text-foreground"
        style={{
          // Only inset the sides for rounded corners / landscape notch.
          // The top inset is handled by each page header (so its background
          // extends under the Dynamic Island) and the bottom by the sheet.
          paddingLeft: "env(safe-area-inset-left)",
          paddingRight: "env(safe-area-inset-right)",
        }}
      >
        <Sidebar open={sidebarOpen} onOpenChange={setSidebarOpen} />
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {ready ? (
              <div key={location.pathname} className="animate-in-up flex min-h-0 flex-1 flex-col">
                <ErrorBoundary resetKey={location.pathname}>
                  <Outlet />
                </ErrorBoundary>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                {t("loading")}
              </div>
            )}
          </main>
        </div>

        {ready && (
          <>
            <MobileNav open={sidebarOpen} onOpenChange={setSidebarOpen} />
            <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
            <QuickAddDialog
              open={quickAddOpen}
              onOpenChange={setQuickAddOpen}
              initialDue={quickAddDue}
              initialTitle={quickAddTitle}
            />
            <PomodoroWidget />
          </>
        )}
      </div>
    </UndoProvider>
    </PomodoroProvider>
  )
}
