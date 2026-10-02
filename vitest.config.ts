import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Компонентные тесты (jsdom). Отдельно от прод-конфига vite.config.ts:
// electron-плагины, CSP-мета и копирование миграций здесь не нужны.
export default defineConfig({
	plugins: [react()],
	resolve: {
		// Порядок важен: специфичные префиксы до общего "@" (монорепо, ADR-0008)
		alias: [
			{
				find: "@chronos/core",
				replacement: path.resolve(__dirname, "./packages/core/src"),
			},
			{
				find: "@/shared/lib/i18n/",
				replacement: path.resolve(__dirname, "./packages/i18n/src/i18n/"),
			},
			{
				find: "@/shared/lib/i18n",
				replacement: path.resolve(__dirname, "./packages/i18n/src/i18n.ts"),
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
