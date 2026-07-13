import { useEffect, useState } from "react"
import { Outlet, useLocation, useNavigate } from "react-router-dom"
import { Sidebar } from "@/components/sidebar"
import { MobileNav } from "@/components/mobile-nav"
import { CommandPalette } from "@/components/command-palette"
import { QuickAddDialog } from "@/components/quick-add-dialog"
import { PomodoroWidget } from "@/components/pomodoro-widget"
import { useStore } from "@/lib/store"
import { useI18n } from "@/lib/i18n"
import { useHotkeys } from "@/lib/hotkeys"
import { useDeadlineNotifications } from "@/lib/notifications"
import { PomodoroProvider } from "@/lib/pomodoro"
import { UndoProvider } from "@/lib/undo"
import { AuthProvider, useAuth } from "@/lib/auth"
import { AuthPage } from "@/pages/auth-page"
import { supabaseConfigured } from "@/lib/supabase"
import { ErrorBoundary } from "@/components/error-boundary"
import { ErrorToaster } from "@/components/error-toaster"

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
  const { ready, createBoard } = useStore()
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

  // If Supabase is configured and no user — show auth page
  if (supabaseConfigured && !user) {
    return <AuthPage />
  }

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
