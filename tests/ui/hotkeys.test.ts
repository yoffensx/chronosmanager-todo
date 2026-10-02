import {
	type BindingMap,
	findConflicts,
	loadBindings,
	matchAction,
} from "@chronos/ui/hooks/hotkeys";
import { beforeEach, expect, test } from "vitest";

function keyEvent(init: {
	code: string;
	ctrlKey?: boolean;
	shiftKey?: boolean;
	key?: string;
}) {
	return new KeyboardEvent("keydown", {
		key: init.key ?? init.code.replace("Key", "").toLowerCase(),
		code: init.code,
		ctrlKey: init.ctrlKey ?? false,
		shiftKey: init.shiftKey ?? false,
		bubbles: true,
	});
}

/** Событие «из поля ввода»: диспатчим на <input>, target становится элементом. */
function typingKeyEvent(init: Parameters<typeof keyEvent>[0]) {
	const input = document.createElement("input");
	const ev = keyEvent(init);
	input.dispatchEvent(ev);
	return ev;
}

beforeEach(() => {
	localStorage.removeItem("chronosmanager:hotkeys");
});

test("hotkeys: дефолты — Ctrl+Z для undo, Ctrl+Y и Ctrl+Shift+Z для redo", () => {
	const b = loadBindings();
	expect(b.undo).toEqual([{ code: "KeyZ", mod: true }]);
	expect(b.redo).toEqual([
		{ code: "KeyY", mod: true },
		{ code: "KeyZ", mod: true, shift: true },
	]);
});

test("hotkeys: matchAction — Ctrl+Y и Ctrl+Shift+Z дают redo, Ctrl+Z — undo", () => {
	const b = loadBindings();
	expect(matchAction(b, keyEvent({ code: "KeyY", ctrlKey: true }))).toBe(
		"redo",
	);
	expect(
		matchAction(b, keyEvent({ code: "KeyZ", ctrlKey: true, shiftKey: true })),
	).toBe("redo");
	expect(matchAction(b, keyEvent({ code: "KeyZ", ctrlKey: true }))).toBe(
		"undo",
	);
	// Без модификаторов — ни то, ни другое.
	expect(matchAction(b, keyEvent({ code: "KeyZ" }))).toBeNull();
	expect(matchAction(b, keyEvent({ code: "KeyY" }))).toBeNull();
});

test("hotkeys: в поле ввода undo/redo молчат, палитра команд — нет", () => {
	const b = loadBindings();
	expect(
		matchAction(b, typingKeyEvent({ code: "KeyZ", ctrlKey: true })),
	).toBeNull();
	expect(
		matchAction(b, typingKeyEvent({ code: "KeyY", ctrlKey: true })),
	).toBeNull();
	expect(matchAction(b, typingKeyEvent({ code: "KeyK", ctrlKey: true }))).toBe(
		"commandPalette",
	);
});

test("hotkeys: пустой список привязок отключает действие", () => {
	const b: BindingMap = { ...loadBindings(), redo: [] };
	expect(matchAction(b, keyEvent({ code: "KeyY", ctrlKey: true }))).toBeNull();
	// undo при этом продолжает работать.
	expect(matchAction(b, keyEvent({ code: "KeyZ", ctrlKey: true }))).toBe(
		"undo",
	);
});

test("hotkeys: миграция старого формата {action: Binding} → Binding[]", () => {
	localStorage.setItem(
		"chronosmanager:hotkeys",
		JSON.stringify({ quickAdd: { code: "KeyQ" } }),
	);
	const b = loadBindings();
	expect(b.quickAdd).toEqual([{ code: "KeyQ" }]);
	// Отсутствующие в сохранении действия берутся из дефолтов.
	expect(b.redo).toHaveLength(2);
	expect(b.undo).toEqual([{ code: "KeyZ", mod: true }]);
});

test("hotkeys: битое значение замещается дефолтом, новые списки читаются как есть", () => {
	localStorage.setItem(
		"chronosmanager:hotkeys",
		JSON.stringify({
			undo: [
				{ code: "KeyU", mod: true },
				{ code: "Backspace", ctrlKey: true },
			],
			redo: "мусор",
		}),
	);
	const b = loadBindings();
	expect(b.undo).toHaveLength(2);
	expect(b.redo).toEqual([
		{ code: "KeyY", mod: true },
		{ code: "KeyZ", mod: true, shift: true },
	]);
	expect(matchAction(b, keyEvent({ code: "KeyU", ctrlKey: true }))).toBe(
		"undo",
	);
});

test("hotkeys: findConflicts находит пересечение по любой из привязок", () => {
	const b = loadBindings();
	// Ctrl+Y занят redo — перепривязка другого действия на него конфликт.
	expect(findConflicts(b, "undo", { code: "KeyY", mod: true })).toEqual([
		"redo",
	]);
	// Собственные дубликаты и свободные комбинации — не конфликт.
	expect(findConflicts(b, "redo", { code: "KeyY", mod: true })).toEqual([]);
	expect(findConflicts(b, "undo", { code: "KeyJ", mod: true })).toEqual([]);
});
