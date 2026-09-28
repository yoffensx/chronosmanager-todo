import { defineConfig } from "vitest/config"
import react from "@vitejs/plugin-react"
import path from "node:path"

// Компонентные тесты (jsdom). Отдельно от прод-конфига vite.config.ts:
// electron-плагины, CSP-мета и копирование миграций здесь не нужны.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": path.resolve(__dirname, "./gui") },
  },
  test: {
    environment: "jsdom",
    include: ["tests/ui/**/*.test.{ts,tsx}"],
    setupFiles: ["./tests/ui/setup.ts"],
    // globals: @testing-library/react вешает auto-cleanup на глобальный afterEach.
    globals: true,
  },
})
