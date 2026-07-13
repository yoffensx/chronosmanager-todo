import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"

/* ------------------------------------------------------------------ *
 * Настройки внешнего вида приложения.
 * Тема, акцент, фон, размер шрифта и локаль — всё персистится в
 * localStorage и применяется к <html> через классы/CSS-переменные.
 * ------------------------------------------------------------------ */

export type Theme = "dark" | "light" | "glass"
export type AccentKey =
  | "orange"
  | "amber"
  | "blue"
  | "teal"
  | "green"
  | "pink"
  | "violet"
export type BackgroundKey = "solid" | "ambient" | "aurora" | "pulse" | "grid" | "orbs"
export type FontSizeKey = "sm" | "md" | "lg"
export type LocaleKey = "ru" | "en" | "es" | "de" | "fr" | "pl"

interface Accent {
  /** Основной цвет (oklch) */
  primary: string
  /** Цвет текста на акценте */
  foreground: string
}

export const ACCENTS: Record<AccentKey, Accent> = {
  orange: { primary: "oklch(0.72 0.21 45)", foreground: "oklch(0.13 0.01 60)" },
  amber: { primary: "oklch(0.8 0.16 75)", foreground: "oklch(0.16 0.01 60)" },
  blue: { primary: "oklch(0.62 0.19 250)", foreground: "oklch(0.99 0 0)" },
  teal: { primary: "oklch(0.72 0.13 195)", foreground: "oklch(0.14 0.02 200)" },
  green: { primary: "oklch(0.72 0.17 150)", foreground: "oklch(0.14 0.02 150)" },
  pink: { primary: "oklch(0.68 0.22 350)", foreground: "oklch(0.99 0 0)" },
  violet: { primary: "oklch(0.62 0.2 300)", foreground: "oklch(0.99 0 0)" },
}

/** Порядок отображения тем в настройках (метки берутся из i18n). */
export const THEME_KEYS: Theme[] = ["dark", "light", "glass"]

/** Порядок отображения фонов в настройках (метки берутся из i18n). */
export const BACKGROUND_KEYS: BackgroundKey[] = [
  "solid",
  "ambient",
  "aurora",
  "pulse",
  "grid",
  "orbs",
]

/** Порядок отображения размеров шрифта в настройках (метки берутся из i18n). */
export const FONT_SIZE_KEYS: FontSizeKey[] = ["sm", "md", "lg"]

const FONT_SIZE_PX: Record<FontSizeKey, string> = {
  sm: "15px",
  md: "16px",
  lg: "18px",
}

export const LOCALE_LABEL: Record<LocaleKey, string> = {
  ru: "Русский",
  en: "English",
  es: "Español",
  de: "Deutsch",
  fr: "Français",
  pl: "Polski",
}

interface Settings {
  theme: Theme
  accent: AccentKey
  background: BackgroundKey
  fontSize: FontSizeKey
  locale: LocaleKey
}

const DEFAULTS: Settings = {
  theme: "dark",
  accent: "orange",
  background: "ambient",
  fontSize: "md",
  locale: "ru",
}

const KEY = "chronosmanager:settings"

interface SettingsContextValue extends Settings {
  setTheme: (t: Theme) => void
  setAccent: (a: AccentKey) => void
  setBackground: (b: BackgroundKey) => void
  setFontSize: (f: FontSizeKey) => void
  setLocale: (l: LocaleKey) => void
  /** Применить пресет целиком. */
  applyPreset: (partial: Partial<Settings>) => void
  reset: () => void
}

const SettingsContext = createContext<SettingsContextValue | null>(null)

/**
 * Прочитать текущую локаль вне React-дерева (например, в сторе при
 * создании доски). Возвращает сохранённое значение или дефолт.
 */
export function getStoredLocale(): LocaleKey {
  return loadSettings().locale
}

function loadSettings(): Settings {
  if (typeof localStorage === "undefined") return DEFAULTS
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) {
      // Миграция со старого ключа темы.
      const legacy = localStorage.getItem("kanban-todo:theme")
      if (legacy === "light" || legacy === "dark") {
        return { ...DEFAULTS, theme: legacy }
      }
      return DEFAULTS
    }
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) }
  } catch {
    return DEFAULTS
  }
}

function applySettings(s: Settings) {
  const root = document.documentElement

  // Тема: glass наследует тёмную палитру + класс glass поверх.
  root.classList.remove("dark", "light", "glass")
  if (s.theme === "glass") root.classList.add("dark", "glass")
  else root.classList.add(s.theme)

  // Акцент через CSS-переменные.
  const accent = ACCENTS[s.accent]
  root.style.setProperty("--primary", accent.primary)
  root.style.setProperty("--primary-foreground", accent.foreground)
  root.style.setProperty("--ring", accent.primary)
  root.style.setProperty("--accent-color", accent.primary)

  // Фон и размер шрифта — data-атрибуты / базовый размер.
  root.setAttribute("data-bg", s.background)
  root.style.fontSize = FONT_SIZE_PX[s.fontSize]
  root.setAttribute("lang", s.locale)

  // Detect if we are inside Tauri on Linux
  const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
  const isLinux = typeof navigator !== "undefined" && /linux/i.test(navigator.userAgent)
  if (isTauri && isLinux) {
    root.classList.add("tauri-linux")
  } else {
    root.classList.remove("tauri-linux")
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(loadSettings)

  useEffect(() => {
    applySettings(settings)
    try {
      localStorage.setItem(KEY, JSON.stringify(settings))
    } catch {
      /* ignore */
    }
  }, [settings])

  const value = useMemo<SettingsContextValue>(
    () => ({
      ...settings,
      setTheme: (theme) => setSettings((p) => ({ ...p, theme })),
      setAccent: (accent) => setSettings((p) => ({ ...p, accent })),
      setBackground: (background) => setSettings((p) => ({ ...p, background })),
      setFontSize: (fontSize) => setSettings((p) => ({ ...p, fontSize })),
      setLocale: (locale) => setSettings((p) => ({ ...p, locale })),
      applyPreset: (partial) => setSettings((p) => ({ ...p, ...partial })),
      reset: () => setSettings(DEFAULTS),
    }),
    [settings],
  )

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext)
  if (!ctx) throw new Error("useSettings must be used within ThemeProvider")
  return ctx
}

/**
 * Обратная совместимость: короткий хук темы с переключателем.
 * toggle циклит между светлой и тёмной темами.
 */
export function useTheme(): { theme: Theme; toggle: () => void } {
  const { theme, setTheme } = useSettings()
  const toggle = useCallback(() => {
    setTheme(theme === "light" ? "dark" : "light")
  }, [theme, setTheme])
  return { theme, toggle }
}
