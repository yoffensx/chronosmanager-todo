import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Компонентные тесты (jsdom). Отдельно от прод-конфига vite.config.ts:
// electron-плагины, CSP-мета и копирование миграций здесь не нужны.
export default defineConfig({
	plugins: [react()],
	resolve: {
		// Порядок важен: специфичные префиксы до общего "@" (монорепо, ADR-0008).
		// Все find — строки: строковая семантика (=== или startsWith(find + "/"))
		// даёт консистентную сортировку алиасов в Vite; регэкспы — нет.
		alias: [
			{
				find: "@chronos/core",
				replacement: path.resolve(__dirname, "./packages/core/src"),
			},
			{
				find: "@/shared/lib/i18n",
				replacement: path.resolve(__dirname, "./packages/i18n/src/i18n.ts"),
			},
			{
				find: "@/shared/ui",
				replacement: path.resolve(__dirname, "./packages/ui/src/primitives"),
			},
			{
				find: "@/shared/components",
				replacement: path.resolve(__dirname, "./packages/ui/src/components"),
			},
			{
				find: "@/shared/hooks",
				replacement: path.resolve(__dirname, "./packages/ui/src/hooks"),
			},
			{
				find: "@/shared/store",
				replacement: path.resolve(__dirname, "./packages/store/src/store"),
			},
			{
				find: "@/shared/lib/store",
				replacement: path.resolve(__dirname, "./packages/store/src/index.tsx"),
			},
			{
				find: "@/shared/storage/web-fallback",
				replacement: path.resolve(
					__dirname,
					"./packages/storage/src/web-fallback.ts",
				),
			},
			{
				find: "@/shared/storage",
				replacement: path.resolve(__dirname, "./packages/storage/src/index.ts"),
			},
			{
				find: "@/features",
				replacement: path.resolve(__dirname, "./packages/features"),
			},
			{
				find: "@/app",
				replacement: path.resolve(__dirname, "./apps/desktop/src"),
			},
			{ find: "@", replacement: path.resolve(__dirname, "./gui") },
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
