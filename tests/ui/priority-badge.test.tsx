import { PriorityBadge } from "@chronos/features/kanban/components/priority-badge";
import { ensureLocale, translate } from "@chronos/i18n";
import { screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { renderWithProviders } from "./helpers";

beforeEach(async () => {
	// Дефолт локали приложения — en (theme.tsx DEFAULTS); тесты словаря пинят ru явно.
	localStorage.setItem(
		"chronosmanager:settings",
		JSON.stringify({ locale: "ru" }),
	);
	// Словарь локали — динамический чанк: догружаем до рендера, иначе первый
	// рендер покажет en-фолбэк.
	await ensureLocale("ru");
});

test("priority badge: метка соответствует словарю текущей (ru) локали", () => {
	renderWithProviders(<PriorityBadge priority="high" showLabel />);
	expect(screen.getByText(translate("priorityHigh", "ru"))).not.toBeNull();
});

test("priority badge: без showLabel метки нет, только иконка", () => {
	renderWithProviders(<PriorityBadge priority="low" />);
	expect(screen.queryByText(translate("priorityLow", "ru"))).toBeNull();
	expect(document.querySelector("svg")).not.toBeNull();
});

test("priority badge: флаг залит только у high", () => {
	const { unmount } = renderWithProviders(<PriorityBadge priority="high" />);
	expect(document.querySelector("svg")!.getAttribute("fill")).toBe(
		"currentColor",
	);
	unmount();
	renderWithProviders(<PriorityBadge priority="low" />);
	expect(document.querySelector("svg")!.getAttribute("fill")).toBe("none");
});
