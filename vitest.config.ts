import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Компонентные тесты (jsdom). Отдельно от прод-конфига vite.config.ts:
// electron-плагины, CSP-мета и копирование миграций здесь не нужны.
export default defineConfig({
	plugins: [react()],
	resolve: {
		alias: {
			"@": path.resolve(__dirname, "./gui"),
			"@chronos/core": path.resolve(__dirname, "./packages/core/src"),
		},
	},
	test: {
		environment: "jsdom",
		include: ["tests/ui/**/*.test.{ts,tsx}"],
		setupFiles: ["./tests/ui/setup.ts"],
		// globals: @testing-library/react вешает auto-cleanup на глобальный afterEach.
		globals: true,
	},
});
