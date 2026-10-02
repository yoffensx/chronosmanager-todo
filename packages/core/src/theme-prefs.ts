/* ------------------------------------------------------------------ *
 * Настройки внешнего вида приложения (pure-часть, ADR-0012).
 * Типы, константы, дефолты и чтение localStorage вне React-дерева.
 * React-часть (ThemeProvider/useSettings) — packages/ui/src/theme.tsx.
 * ------------------------------------------------------------------ */

export type Theme = "dark" | "light" | "glass";
export type AccentKey =
	| "orange"
	| "amber"
	| "blue"
	| "teal"
	| "green"
	| "pink"
	| "violet";
export type BackgroundKey =
	| "solid"
	| "ambient"
	| "aurora"
	| "pulse"
	| "grid"
	| "orbs";
export type FontSizeKey = "sm" | "md" | "lg";
export type LocaleKey = "ru" | "en" | "es" | "de" | "fr" | "pl";

interface Accent {
	/** Основной цвет (oklch) */
	primary: string;
	/** Цвет текста на акценте */
	foreground: string;
}

export const ACCENTS: Record<AccentKey, Accent> = {
	orange: { primary: "oklch(0.72 0.21 45)", foreground: "oklch(0.13 0.01 60)" },
	amber: { primary: "oklch(0.8 0.16 75)", foreground: "oklch(0.16 0.01 60)" },
	blue: { primary: "oklch(0.62 0.19 250)", foreground: "oklch(0.99 0 0)" },
	teal: { primary: "oklch(0.72 0.13 195)", foreground: "oklch(0.14 0.02 200)" },
	green: {
		primary: "oklch(0.72 0.17 150)",
		foreground: "oklch(0.14 0.02 150)",
	},
	pink: { primary: "oklch(0.68 0.22 350)", foreground: "oklch(0.99 0 0)" },
	violet: { primary: "oklch(0.62 0.2 300)", foreground: "oklch(0.99 0 0)" },
};

/** Порядок отображения тем в настройках (метки берутся из i18n). */
export const THEME_KEYS: Theme[] = ["dark", "light", "glass"];

/** Порядок отображения фонов в настройках (метки берутся из i18n). */
export const BACKGROUND_KEYS: BackgroundKey[] = [
	"solid",
	"ambient",
	"aurora",
	"pulse",
	"grid",
	"orbs",
];

/** Порядок отображения размеров шрифта в настройках (метки берутся из i18n). */
export const FONT_SIZE_KEYS: FontSizeKey[] = ["sm", "md", "lg"];

export const FONT_SIZE_PX: Record<FontSizeKey, string> = {
	sm: "15px",
	md: "16px",
	lg: "18px",
};

export const LOCALE_LABEL: Record<LocaleKey, string> = {
	ru: "Русский",
	en: "English",
	es: "Español",
	de: "Deutsch",
	fr: "Français",
	pl: "Polski",
};

export interface Settings {
	theme: Theme;
	accent: AccentKey;
	background: BackgroundKey;
	fontSize: FontSizeKey;
	locale: LocaleKey;
	/** Сколько дней удалённые задачи лежат в корзине до безвозвратной очистки. */
	trashRetentionDays: number;
	/**
	 * Режим производительности: отключает backdrop-blur стеклянных поверхностей
	 * и бесконечные фоновые/декоративные анимации (постоянная GPU-нагрузка).
	 */
	performanceMode: boolean;
}

const DEFAULTS: Settings = {
	theme: "dark",
	accent: "orange",
	background: "ambient",
	fontSize: "md",
	locale: "en",
	trashRetentionDays: 7,
	performanceMode: false,
};

const KEY = "chronosmanager:settings";

export function getStoredLocale(): LocaleKey {
	return loadSettings().locale;
}

/** Срок хранения корзины вне React-дерева (для фоновой автоочистки). */
export function getStoredTrashRetentionDays(): number {
	return loadSettings().trashRetentionDays;
}

export function loadSettings(): Settings {
	if (typeof localStorage === "undefined") return DEFAULTS;
	try {
		const raw = localStorage.getItem(KEY);
		if (!raw) {
			// Миграция со старого ключа темы.
			const legacy = localStorage.getItem("kanban-todo:theme");
			if (legacy === "light" || legacy === "dark") {
				return { ...DEFAULTS, theme: legacy };
			}
			return DEFAULTS;
		}
		return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) };
	} catch {
		return DEFAULTS;
	}
}

// Алиасы для импортёров (DEFAULTS/KEY — внутренние имена)
export { DEFAULTS as THEME_DEFAULTS, KEY as THEME_STORAGE_KEY };

// Реактивная локаль: подписка для не-React-потребителей (i18n, ADR-0012)
type LocaleListener = () => void;
const localeListeners = new Set<LocaleListener>();
export function onLocaleChange(l: LocaleListener): () => void {
	localeListeners.add(l);
	return () => {
		localeListeners.delete(l);
	};
}
export function notifyLocaleChanged(): void {
	localeListeners.forEach((l) => {
		l();
	});
}
