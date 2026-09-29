import { lazy, Suspense, useEffect, useState } from "react"
import { Outlet, useLocation, useNavigate } from "react-router-dom"
import { Sidebar } from "@/shared/components/sidebar"
import { MobileNav } from "@/shared/components/mobile-nav"
import { WindowControls } from "@/shared/components/window-controls"
import { PomodoroWidget } from "@/features/pomodoro/components/pomodoro-widget"
import { useShallow } from "zustand/react/shallow"
import { useStore } from "@/shared/lib/store"
import { useI18n } from "@/shared/lib/i18n"
import { useHotkeys } from "@/shared/lib/hotkeys"
import { getStoredTrashRetentionDays } from "@/shared/lib/theme"
import { staleDeletedTaskIds } from "@/shared/lib/trash"
import { useDeadlineNotifications } from "@/shared/lib/notifications"
import { PomodoroProvider } from "@/features/pomodoro/lib/pomodoro"
import { UndoProvider } from "@/shared/lib/undo"
import { redoLatest, undoLatest } from "@/shared/lib/undo-actions"
import { AuthProvider, useAuth } from "@/features/auth/lib/auth"
import { AuthPage } from "@/features/auth/pages/auth-page"
import { supabaseConfigured } from "@/features/auth/lib/supabase"
import { useSupabaseRealtime } from "@/shared/hooks/use-supabase-realtime"
import { ErrorBoundary } from "@/app/error-boundary"
import { ErrorToaster } from "@/shared/components/error-toaster"

// Палитра команд и быстрое добавление — в динамических чанках: монтируются
// при первом открытии (потом остаются смонтированными ради анимации закрытия),
// в стартовый бандл не попадают.
const CommandPalette = lazy(() =>
  import("@/shared/components/command-palette").then((m) => ({ default: m.CommandPalette })),
)
const QuickAddDialog = lazy(() =>
  import("@/shared/components/quick-add-dialog").then((m) => ({ default: m.QuickAddDialog })),
)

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
  // Однажды открытые диалоги остаются смонтированными: повторное открытие
  // мгновенное, а чанк загружается только при первом использовании.
  const [paletteMounted, setPaletteMounted] = useState(false)
  const [quickAddMounted, setQuickAddMounted] = useState(false)
  const location = useLocation()

  useDeadlineNotifications()
  useSupabaseRealtime()

  useEffect(() => {
    if (paletteOpen) setPaletteMounted(true)
  }, [paletteOpen])

  useEffect(() => {
    if (quickAddOpen) setQuickAddMounted(true)
  }, [quickAddOpen])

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
        case "undo":
          undoLatest()
          break
        case "redo":
          redoLatest()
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

  // Кросс-компонентная навигация из мест без Router-контекста (кнопка «Архив»
  // на доске): Board рендерится в тестах без MemoryRouter, поэтому событие,
  // а не useNavigate (тот же приём, что у chronos:quick-add).
  useEffect(() => {
    const onNavigate = (e: Event) => {
      const path = (e as CustomEvent<{ path?: string }>).detail?.path
      if (path) navigate(path)
    }
    window.addEventListener("chronos:navigate", onNavigate)
    return () => window.removeEventListener("chronos:navigate", onNavigate)
  }, [navigate])

  // Корзина: безвозвратная очистка просроченных задач (срок — в Настройках).
  // Архив: Done сверх окна видимости (DONE_KEEP_VISIBLE на доску) уходят в архив.
  // Запускается при старте приложения и далее каждые полчаса.
  useEffect(() => {
    const sweepStale = () => {
      const { tasks, purgeTask, autoArchiveStaleDone } = useStore.getState()
      for (const id of staleDeletedTaskIds(tasks, getStoredTrashRetentionDays())) {
        purgeTask(id)
      }
      autoArchiveStaleDone()
    }
    sweepStale()
    const timer = setInterval(sweepStale, 30 * 60 * 1000)
    return () => clearInterval(timer)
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
        <WindowControls />
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {ready ? (
              // Ключ по первому сегменту маршрута: replay-анимация — при смене
              // раздела (доска ⇄ календарь ⇄ …), но не при переключении между
              // досками — раньше каждый /board/:id ремонтировал всю страницу
              // вместе с DndContext.
              <div key={location.pathname.split("/")[1] ?? ""} className="animate-in-up flex min-h-0 flex-1 flex-col">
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
            {paletteMounted && (
              <Suspense fallback={null}>
                <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
              </Suspense>
            )}
            {quickAddMounted && (
              <Suspense fallback={null}>
                <QuickAddDialog
                  open={quickAddOpen}
                  onOpenChange={setQuickAddOpen}
                  initialDue={quickAddDue}
                  initialTitle={quickAddTitle}
                />
              </Suspense>
            )}
            <PomodoroWidget />
          </>
        )}
      </div>
    </UndoProvider>
    </PomodoroProvider>
  )
}
