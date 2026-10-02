import {
	ACCENTS,
	type AccentKey,
	type BackgroundKey,
	THEME_DEFAULTS as DEFAULTS,
	FONT_SIZE_PX,
	type FontSizeKey,
	THEME_STORAGE_KEY as KEY,
	type LocaleKey,
	loadSettings,
	notifyLocaleChanged,
	type Settings,
	type Theme,
} from "@chronos/core/theme-prefs";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";

export type {
	AccentKey,
	BackgroundKey,
	FontSizeKey,
	LocaleKey,
	Settings,
	Theme,
} from "@chronos/core/theme-prefs";
// Pure-часть — реэкспорт public API (совместимость с @/shared/lib/theme)
export {
	ACCENTS,
	BACKGROUND_KEYS,
	FONT_SIZE_KEYS,
	getStoredLocale,
	getStoredTrashRetentionDays,
	LOCALE_LABEL,
	loadSettings,
	THEME_DEFAULTS,
	THEME_KEYS,
	THEME_STORAGE_KEY,
} from "@chronos/core/theme-prefs";

interface SettingsContextValue extends Settings {
	setTheme: (t: Theme) => void;
	setAccent: (a: AccentKey) => void;
	setBackground: (b: BackgroundKey) => void;
	setFontSize: (f: FontSizeKey) => void;
	setLocale: (l: LocaleKey) => void;
	setTrashRetentionDays: (n: number) => void;
	setPerformanceMode: (on: boolean) => void;
	/** Применить пресет целиком. */
	applyPreset: (partial: Partial<Settings>) => void;
	reset: () => void;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

/**
 * Прочитать текущую локаль вне React-дерева (например, в сторе при
 * создании доски). Возвращает сохранённое значение или дефолт.
 */
function applySettings(s: Settings) {
	const root = document.documentElement;

	// Тема: glass наследует тёмную палитру + класс glass поверх.
	root.classList.remove("dark", "light", "glass");
	if (s.theme === "glass") root.classList.add("dark", "glass");
	else root.classList.add(s.theme);

	// Акцент через CSS-переменные.
	const accent = ACCENTS[s.accent];
	root.style.setProperty("--primary", accent.primary);
	root.style.setProperty("--primary-foreground", accent.foreground);
	root.style.setProperty("--ring", accent.primary);
	root.style.setProperty("--accent-color", accent.primary);

	// Фон и размер шрифта — data-атрибуты / базовый размер.
	root.setAttribute("data-bg", s.background);
	root.style.fontSize = FONT_SIZE_PX[s.fontSize];
	root.setAttribute("lang", s.locale);

	// Режим производительности: CSS-правила html[data-perf] глушат blur и
	// бесконечные анимации.
	if (s.performanceMode) root.setAttribute("data-perf", "true");
	else root.removeAttribute("data-perf");

	// Скрытое окно (трей/свёрнуто) — фон не виден: глушим анимации независимо
	// от настройки; при возврате видимости их восстановит visibilitychange
	// в ThemeProvider (или следующий applySettings).
	if (typeof document !== "undefined" && document.hidden)
		root.setAttribute("data-perf", "true");

	// Detect if we are inside Tauri on Linux
	const isTauri =
		typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
	const isLinux =
		typeof navigator !== "undefined" && /linux/i.test(navigator.userAgent);
	if (isTauri && isLinux) {
		root.classList.add("tauri-linux");
	} else {
		root.classList.remove("tauri-linux");
	}
}

export function ThemeProvider({ children }: { children: ReactNode }) {
	const [settings, setSettings] = useState<Settings>(loadSettings);

	useEffect(() => {
		applySettings(settings);
		try {
			localStorage.setItem(KEY, JSON.stringify(settings));
		} catch {
			/* ignore */
		}
	}, [settings]);

	// Авто-режим производительности в фоне: пока окно скрыто, data-perf включён
	// независимо от настройки (постоянные фоновые анимации и blur при скрытом
	// окне — чистая потеря GPU/батареи); при возврате видимости восстанавливается
	// ровно то, что выбрал пользователь.
	useEffect(() => {
		const apply = () => {
			const root = document.documentElement;
			if (document.hidden) root.setAttribute("data-perf", "true");
			else if (!settings.performanceMode) root.removeAttribute("data-perf");
		};
		apply();
		document.addEventListener("visibilitychange", apply);
		return () => document.removeEventListener("visibilitychange", apply);
	}, [settings.performanceMode]);

	const value = useMemo<SettingsContextValue>(
		() => ({
			...settings,
			setTheme: (theme) => setSettings((p) => ({ ...p, theme })),
			setAccent: (accent) => setSettings((p) => ({ ...p, accent })),
			setBackground: (background) => setSettings((p) => ({ ...p, background })),
			setFontSize: (fontSize) => setSettings((p) => ({ ...p, fontSize })),
			setLocale: (locale) => setSettings((p) => ({ ...p, locale })),
			setTrashRetentionDays: (n) =>
				setSettings((p) => ({
					...p,
					trashRetentionDays: Math.min(365, Math.max(1, Math.round(n))),
				})),
			setPerformanceMode: (performanceMode) =>
				setSettings((p) => ({ ...p, performanceMode })),
			applyPreset: (partial) => setSettings((p) => ({ ...p, ...partial })),
			reset: () => setSettings(DEFAULTS),
		}),
		[settings],
	);

	return (
		<SettingsContext.Provider value={value}>
			{children}
		</SettingsContext.Provider>
	);
}

export function useSettings(): SettingsContextValue {
	const ctx = useContext(SettingsContext);
	if (!ctx) throw new Error("useSettings must be used within ThemeProvider");
	return ctx;
}

/**
 * Обратная совместимость: короткий хук темы с переключателем.
 * toggle циклит между светлой и тёмной темами.
 */
export function useTheme(): { theme: Theme; toggle: () => void } {
	const { theme, setTheme } = useSettings();
	const toggle = useCallback(() => {
		setTheme(theme === "light" ? "dark" : "light");
	}, [theme, setTheme]);
	return { theme, toggle };
}
