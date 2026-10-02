import {
	getStoredLocale,
	type LocaleKey,
	onLocaleChange,
} from "@chronos/core/theme-prefs";
import type { ColumnKind, Priority, Recurrence } from "@chronos/core/types";
import { de, enUS, es, fr, type Locale, pl, ru } from "date-fns/locale";
import { useSyncExternalStore } from "react";
import { dict as dictEn } from "./i18n/en";

/**
 * Словари UI-переводов разбиты по локалям (packages/i18n/src/i18n/<локаль>.ts):
 * en — статическая база (дефолт локали, доступна мгновенно), остальные пять —
 * динамические чанки, которые грузятся при старте для сохранённой локали и при
 * переключении языка. Так ~5/6 словаря не попадает в стартовый бандл.
 *
 * До загрузки чанка translate() отдаёт английскую базу (фолбэк; словари полны
 * по ключам — контракт проверяет tests/domain.test.ts, поэтому фолбэк бывает
 * только в окне загрузки). Когда словарь готов, потребители useI18n
 * перерисовываются через useSyncExternalStore.
 */
export type TranslationKey = keyof typeof dictEn;

/** Тип функции перевода, возвращаемой useI18n(). */
export type TranslationFn = (key: TranslationKey) => string;

const DICTS: Partial<Record<LocaleKey, Record<TranslationKey, string>>> = {
	en: dictEn,
};
const pending = new Map<LocaleKey, Promise<void>>();
let version = 0;
const listeners = new Set<() => void>();

const LOADERS: Record<
	LocaleKey,
	() => Promise<{ dict: Record<TranslationKey, string> }>
> = {
	ru: () => import("./i18n/ru"),
	en: () => import("./i18n/en"),
	es: () => import("./i18n/es"),
	de: () => import("./i18n/de"),
	fr: () => import("./i18n/fr"),
	pl: () => import("./i18n/pl"),
};

function subscribeI18n(cb: () => void): () => void {
	listeners.add(cb);
	return () => {
		listeners.delete(cb);
	};
}

function getI18nVersion(): number {
	return version;
}

/** Догрузить словарь локали (идемпотентно, результат кэшируется). */
export function ensureLocale(locale: LocaleKey): Promise<void> {
	if (DICTS[locale]) return Promise.resolve();
	let p = pending.get(locale);
	if (!p) {
		p = LOADERS[locale]()
			.then((m) => {
				DICTS[locale] = m.dict;
				version++;
				listeners.forEach((l) => {
					l();
				});
			})
			.catch((err) => {
				console.error(
					"[i18n] Failed to load dictionary for locale:",
					locale,
					err,
				);
			});
		pending.set(locale, p);
	}
	return p;
}

// Словарь сохранённой локали начинает грузиться сразу при импорте модуля —
// раньше первого рендера; окно до загрузки показывает английскую базу.
void ensureLocale(getStoredLocale());

const DATE_LOCALES: Record<LocaleKey, Locale> = {
	ru,
	en: enUS,
	es,
	de,
	fr,
	pl,
};

const PRIORITY_KEY: Record<Priority, TranslationKey> = {
	high: "priorityHigh",
	medium: "priorityMedium",
	low: "priorityLow",
};

const RECURRENCE_KEY: Record<Recurrence, TranslationKey> = {
	none: "recNone",
	daily: "recDaily",
	weekly: "recWeekly",
	monthly: "recMonthly",
};

/** Перевести ключ в конкретной локали (фолбэк — английская база). */
export function translate(key: TranslationKey, locale: LocaleKey): string {
	const dict = DICTS[locale];
	return dict?.[key] ?? dictEn[key];
}

/**
 * Дефолтные колонки новой канбан-доски: канонические английские имена при любой
 * локали интерфейса — семантика закреплена в kind, отображаемое имя дефолтной
 * колонки всегда английское (ADR-0006). Используется в сторе при создании
 * доски — не хук, работает вне React.
 */
export function getDefaultColumns(): { name: string; kind: ColumnKind }[] {
	return [
		{ name: "To Do", kind: "todo" },
		{ name: "Ready", kind: "ready" },
		{ name: "In Progress", kind: "in_progress" },
		{ name: "Blocked", kind: "blocked" },
		{ name: "Done", kind: "done" },
	];
}

export function useI18n() {
	// Локаль — из theme-prefs (reactive через onLocaleChange), ADR-0012.
	const locale = useSyncExternalStore(onLocaleChange, getStoredLocale);
	// Перерисовать потребителей, когда словарь активной локали догрузится.
	useSyncExternalStore(subscribeI18n, getI18nVersion);
	const t = (key: TranslationKey) => translate(key, locale);
	const priorityLabel = (p: Priority) => translate(PRIORITY_KEY[p], locale);
	const recurrenceLabel = (r: Recurrence) =>
		translate(RECURRENCE_KEY[r], locale);
	return {
		t,
		locale,
		dateLocale: DATE_LOCALES[locale],
		priorityLabel,
		recurrenceLabel,
	};
}

/** Только датовая локаль (без реактивного словаря). */
export function useDateLocale(): Locale {
	const locale = useSyncExternalStore(onLocaleChange, getStoredLocale);
	return DATE_LOCALES[locale];
}
