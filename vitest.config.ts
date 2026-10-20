import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Компонентные тесты (jsdom). Отдельно от прод-конфига vite.config.ts:
// electron-плагины, CSP-мета и копирование миграций здесь не нужны.
export default defineConfig({
	plugins: [react()],
	resolve: {
		// Порядок важен: специфичные префиксы до общих (монорепо, ADR-0008/0012).
		// Все find — строки: строковая семантика (=== или startsWith(find + "/"))
		// даёт консистентную сортировку алиасов в Vite; регэкспы — нет.
		alias: [
			{
				find: "@chronos/core",
				replacement: path.resolve(import.meta.dirname, "./packages/core/src"),
			},
			{
				find: "@chronos/i18n",
				replacement: path.resolve(
					import.meta.dirname,
					"./packages/i18n/src/i18n.ts",
				),
			},
			{
				find: "@chronos/ui",
				replacement: path.resolve(import.meta.dirname, "./packages/ui/src"),
			},
			{
				find: "@chronos/store/src",
				replacement: path.resolve(import.meta.dirname, "./packages/store/src"),
			},
			{
				find: "@chronos/store",
				replacement: path.resolve(import.meta.dirname, "./packages/store/src"),
			},
			{
				find: "@chronos/storage/src",
				replacement: path.resolve(
					import.meta.dirname,
					"./packages/storage/src",
				),
			},
			{
				find: "@chronos/storage",
				replacement: path.resolve(
					import.meta.dirname,
					"./packages/storage/src",
				),
			},
			{
				find: "@chronos/features",
				replacement: path.resolve(import.meta.dirname, "./packages/features"),
			},
		],
	},
	test: {
		environment: "jsdom",
		include: ["tests/ui/**/*.test.{ts,tsx}"],
		setupFiles: ["./tests/ui/setup.ts"],
		// globals: @testing-library/react вешает auto-cleanup на глобальный afterEach.
		globals: true,
	},
});
