import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	calculateSimilarity,
	parseMarkdownCheckboxes,
	syncMarkdownCheckboxes,
} from "../dist/core/text-utils.js";

describe("Text Utils — Deduplication and Checkbox Parsing", () => {
	it("calculates high similarity for similar task titles", () => {
		const s1 = "[ops] Рефакторинг API шлюза";
		const s2 = "Рефакторинг эндпоинтов API шлюза";
		const score = calculateSimilarity(s1, s2);
		assert.ok(score > 0.65, `Score ${score} should be > 0.65`);
	});

	it("calculates low similarity for unrelated task titles", () => {
		const s1 = "Рефакторинг API шлюза";
		const s2 = "Настройка сканера портов shodan";
		const score = calculateSimilarity(s1, s2);
		assert.ok(score < 0.3, `Score ${score} should be < 0.3`);
	});

	it("parses checkboxes from markdown text", () => {
		const md = `
# Задача

## Описание
Текст описания.

## Чеклист
- [ ] Шаг 1: Контекст
- [x] Шаг 2: Реализация
* [ ] Шаг 3: Тестирование
`;
		const items = parseMarkdownCheckboxes(md);
		assert.equal(items.length, 3);
		assert.equal(items[0].title, "Шаг 1: Контекст");
		assert.equal(items[0].done, false);
		assert.equal(items[1].title, "Шаг 2: Реализация");
		assert.equal(items[1].done, true);
		assert.equal(items[2].title, "Шаг 3: Тестирование");
		assert.equal(items[2].done, false);
	});

	it("synchronizes markdown checkboxes with updated subtask states", () => {
		const md = `
## Чеклист
- [ ] Шаг 1: Контекст
- [ ] Шаг 2: Реализация
`;
		const updated = syncMarkdownCheckboxes(md, [
			{ title: "Шаг 1: Контекст", done: true },
		]);
		assert.ok(updated.includes("- [x] Шаг 1: Контекст"));
		assert.ok(updated.includes("- [ ] Шаг 2: Реализация"));
	});

	it("detects forbidden phase-splitting task titles", () => {
		const phasePattern =
			/^(\[.*?\]\s*)?(фаза\s*\d+|phase\s*\d+|шаг\s*\d+|step\s*\d+)/i;
		assert.ok(phasePattern.test("Фаза 1: Анализ требований"));
		assert.ok(phasePattern.test("[argus-bot] Фаза 2 Реализация"));
		assert.ok(phasePattern.test("Phase 3 - Testing and gates"));
		assert.ok(phasePattern.test("[ops] Шаг 4: Развертывание"));
		assert.ok(
			!phasePattern.test("[argus-bot] Реализация единого реестра задач"),
		);
		assert.ok(!phasePattern.test("Рефакторинг API шлюза"));
	});
});
