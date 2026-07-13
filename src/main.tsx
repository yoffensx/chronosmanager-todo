import { StrictMode, Suspense, lazy, type ComponentType } from "react"
import { createRoot } from "react-dom/client"
import {
  createBrowserRouter,
  createHashRouter,
  RouterProvider,
  Navigate,
} from "react-router-dom"
import "./index.css"
import { ThemeProvider } from "@/lib/theme"
import { HotkeysProvider } from "@/lib/hotkeys"
import { StoreProvider } from "@/lib/store"
import { ErrorBoundary } from "@/components/error-boundary"
import { reportError } from "@/lib/errors"
import { translate } from "@/lib/i18n"
import { getStoredLocale } from "@/lib/theme"
import { App } from "@/App"

// Code-split each route so heavy deps (recharts on Stats, react-markdown on
// task detail, etc.) load on demand instead of blocking the first paint.
const BoardPage = lazy(() => import("@/pages/board-page").then((m) => ({ default: m.BoardPage })))
const CalendarPage = lazy(() => import("@/pages/calendar-page").then((m) => ({ default: m.CalendarPage })))
const StatsPage = lazy(() => import("@/pages/stats-page").then((m) => ({ default: m.StatsPage })))
const ArchivePage = lazy(() => import("@/pages/archive-page").then((m) => ({ default: m.ArchivePage })))
const SettingsPage = lazy(() => import("@/pages/settings-page").then((m) => ({ default: m.SettingsPage })))
const SmartViewsPage = lazy(() => import("@/pages/smart-views-page").then((m) => ({ default: m.SmartViewsPage })))

// Lightweight fallback while a route chunk is fetched.
function PageFallback() {
  return (
    <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
      {translate("loading", getStoredLocale())}
    </div>
  )
}

function lazyRoute(Page: ComponentType) {
  return (
    <Suspense fallback={<PageFallback />}>
      <Page />
    </Suspense>
  )
}

// Hash routing is needed when the app loads from file:// (Tauri, Electron packaged build).
// BrowserRouter requires a real HTTP server and doesn't work with local file paths.
// file:// detection is the most reliable: Tauri custom protocol also uses file-like loading.
const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
const isElectron = typeof window !== "undefined" && "electronAPI" in window
const isFileProtocol = typeof window !== "undefined" && window.location.protocol === "file:"
console.log("ROUTING DETECTED:", {
  href: typeof window !== "undefined" ? window.location.href : "",
  protocol: typeof window !== "undefined" ? window.location.protocol : "",
  isTauri,
  isElectron,
  isFileProtocol,
  userAgent: typeof navigator !== "undefined" ? navigator.userAgent : ""
})
const createRouter = (isTauri || isElectron || isFileProtocol) ? createHashRouter : createBrowserRouter

const router = createRouter([
  {
    path: "/",
    element: <App />,
    children: [
      { index: true, element: <Navigate to="/board" replace /> },
      { path: "board", element: lazyRoute(BoardPage) },
      { path: "board/:boardId", element: lazyRoute(BoardPage) },
      { path: "calendar", element: lazyRoute(CalendarPage) },
      { path: "stats", element: lazyRoute(StatsPage) },
      { path: "archive", element: lazyRoute(ArchivePage) },
      { path: "settings", element: lazyRoute(SettingsPage) },
      { path: "views", element: lazyRoute(SmartViewsPage) },
    ],
  },
])

// Surface unexpected async failures instead of letting them vanish or crash.
if (typeof window !== "undefined") {
  window.addEventListener("unhandledrejection", (e) => {
    reportError(translate("asyncErrorMsg", getStoredLocale()), e.reason)
  })
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <ThemeProvider>
        <HotkeysProvider>
          <StoreProvider>
            <RouterProvider router={router} />
          </StoreProvider>
        </HotkeysProvider>
      </ThemeProvider>
    </ErrorBoundary>
  </StrictMode>,
)
