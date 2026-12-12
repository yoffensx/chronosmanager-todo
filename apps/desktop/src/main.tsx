import { type ComponentType, lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
	createBrowserRouter,
	createHashRouter,
	Navigate,
	RouterProvider,
} from "react-router-dom";
import "./index.css";
import { translate } from "@chronos/i18n";
import { StoreProvider } from "@chronos/store/index.tsx";
import { reportError } from "@chronos/store/lib/errors";
import { hydrateGoogleToken } from "@chronos/store/lib/google";
import { HotkeysProvider } from "@chronos/ui/hooks/hotkeys";
import { getStoredLocale, ThemeProvider } from "@chronos/ui/theme";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { App } from "./App";
import { QuickCapture } from "./quick-capture";
import { ErrorBoundary } from "./error-boundary";

// Прогреваем гидрацию Google-токена из safeStorage параллельно с первым рендером.
void hydrateGoogleToken();

// Code-split each route so heavy deps (recharts on Stats, react-markdown on
// task detail, etc.) load on demand instead of blocking the first paint.
const BoardPage = lazy(() =>
	import("@chronos/features/kanban/pages/board-page").then((m) => ({
		default: m.BoardPage,
	})),
);
const CalendarPage = lazy(() =>
	import("@chronos/features/calendar/pages/calendar-page").then((m) => ({
		default: m.CalendarPage,
	})),
);
const StatsPage = lazy(() =>
	import("@chronos/features/stats/pages/stats-page").then((m) => ({
		default: m.StatsPage,
	})),
);
const ArchivePage = lazy(() =>
	import("@chronos/features/stats/pages/archive-page").then((m) => ({
		default: m.ArchivePage,
	})),
);
const SettingsPage = lazy(() =>
	import("@chronos/features/settings/pages/settings-page").then((m) => ({
		default: m.SettingsPage,
	})),
);
const SmartViewsPage = lazy(() =>
	import("@chronos/features/stats/pages/smart-views-page").then((m) => ({
		default: m.SmartViewsPage,
	})),
);

// Lightweight fallback while a route chunk is fetched.
function PageFallback() {
	return (
		<div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
			{translate("loading", getStoredLocale())}
		</div>
	);
}

function lazyRoute(Page: ComponentType) {
	return (
		<Suspense fallback={<PageFallback />}>
			<Page />
		</Suspense>
	);
}

// Hash routing is needed when the app loads from file:// (Tauri, Electron packaged build).
// BrowserRouter requires a real HTTP server and doesn't work with local file paths.
// file:// detection is the most reliable: Tauri custom protocol also uses file-like loading.
const isTauri =
	typeof window !== "undefined" &&
	("__TAURI_INTERNALS__" in window ||
		"__TAURI__" in window ||
		Boolean((window as unknown as { isTauri?: boolean }).isTauri));
const isElectron = typeof window !== "undefined" && "electronAPI" in window;
// Окно быстрого захвата (Win+Alt+N) — отдельный webview с минимальным UI.
const isQuickCaptureWindow = isTauri && getCurrentWindow().label === "quick-capture";
const isFileProtocol =
	typeof window !== "undefined" && window.location.protocol === "file:";
console.debug("ROUTING DETECTED:", {
	href: typeof window !== "undefined" ? window.location.href : "",
	protocol: typeof window !== "undefined" ? window.location.protocol : "",
	isTauri,
	isElectron,
	isFileProtocol,
	userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
});
const createRouter =
	isTauri || isElectron || isFileProtocol
		? createHashRouter
		: createBrowserRouter;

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
			{ path: "archive/:boardId", element: lazyRoute(ArchivePage) },
			{ path: "settings", element: lazyRoute(SettingsPage) },
			{ path: "views", element: lazyRoute(SmartViewsPage) },
		],
	},
]);

// Surface unexpected async failures instead of letting them vanish or crash.
if (typeof window !== "undefined") {
	window.addEventListener("unhandledrejection", (e) => {
		reportError(translate("asyncErrorMsg", getStoredLocale()), e.reason);
	});
}

// В десктопе (Tauri/WebView2) подавляем системное контекстное меню Back/Refresh/Print —
// в браузерном dev:vite нативное меню сохраняется.
if (isTauri) {
	document.addEventListener("contextmenu", (e) => e.preventDefault());
}

// Idle-prefetch чанков остальных роутов: после первого рендера доски они
// подтягиваются в фоне, и первый клик «Календарь/Статистика/Настройки» не ждёт
// загрузку чанка с диска.
const prefetchRoutes = () => {
	void import("@chronos/features/calendar/pages/calendar-page");
	void import("@chronos/features/stats/pages/stats-page");
	void import("@chronos/features/stats/pages/archive-page");
	void import("@chronos/features/stats/pages/smart-views-page");
	void import("@chronos/features/settings/pages/settings-page");
};
if (typeof window !== "undefined" && "requestIdleCallback" in window) {
	window.requestIdleCallback(prefetchRoutes, { timeout: 3000 });
} else {
	setTimeout(prefetchRoutes, 1500);
}

const appRoot = isQuickCaptureWindow ? (
	<StrictMode>
		<ErrorBoundary>
			<ThemeProvider>
				<QuickCapture />
			</ThemeProvider>
		</ErrorBoundary>
	</StrictMode>
) : (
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
	</StrictMode>
);

createRoot(document.getElementById("root")!).render(appRoot);
