import { getStoredLocale } from "@chronos/core/theme-prefs";
import { translate } from "@chronos/i18n";

export type PomodoroPhase = "focus" | "break";

export const FOCUS_SECONDS = 25 * 60;
export const BREAK_SECONDS = 5 * 60;

/** Format seconds as mm:ss. */
export function formatClock(totalSeconds: number): string {
	const m = Math.floor(totalSeconds / 60);
	const s = totalSeconds % 60;
	return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Human-readable focus duration, e.g. "1 ч 25 мин". */
export function formatFocus(totalSeconds: number): string {
	const loc = getStoredLocale();
	const h = Math.floor(totalSeconds / 3600);
	const m = Math.round((totalSeconds % 3600) / 60);
	const hShort = translate("hoursShort", loc);
	const mShort = translate("minutesShort", loc);
	if (h > 0) return `${h} ${hShort} ${m} ${mShort}`;
	if (m > 0) return `${m} ${mShort}`;
	return translate("lessThanMinute", loc);
}
