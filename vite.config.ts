import fs from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// Дефолтный десктоп-рантайм — Tauri (`pnpm dev` = tauri dev, `pnpm build:win`).
// Electron выведен из пайплайна сборки: исходники electron/ сохранены в репо
// (контракт миграций tests/schema-contract.test.cjs читает electron/main.ts),
// но main/preload больше не бандлятся vite-плагином.

// Копия миграций в dist/database: Tauri вшивает их компиляцией из
// packages/db-schema/migrations (ADR-0008), копия оставлена для полной
// портативности dist (packaged electron-раннер).
function copyDatabaseMigrations(): Plugin {
	return {
		name: "chronos-copy-database-migrations",
		closeBundle() {
			const src = path.resolve(__dirname, "packages/db-schema/migrations");
			const out = path.resolve(__dirname, "dist/database");
			fs.mkdirSync(out, { recursive: true });
			for (const file of fs.readdirSync(src)) {
				if (file.endsWith(".sql"))
					fs.copyFileSync(path.join(src, file), path.join(out, file));
			}
		},
	};
}

// Прод-CSP для десктоп-сборок (Electron грузит file://, Tauri — свой протокол;
// dev-сервер не трогаем: vite-пreamble/HMR требуют inline-скриптов). Значение
// синхронно app.security.csp в src-tauri/tauri.conf.json — меняй оба места.
const DESKTOP_CSP = [
	"default-src 'self'",
	"script-src 'self' https://accounts.google.com",
	// Шрифты самохостятся (gui/app/fonts.css) — Google Fonts CDN из CSP убран.
	"style-src 'self' 'unsafe-inline'",
	"font-src 'self' data:",
	"img-src 'self' data: blob:",
	"connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.googleapis.com https://accounts.google.com",
	"frame-src https://accounts.google.com",
	"object-src 'none'",
	"base-uri 'self'",
	"form-action 'self'",
].join("; ");

// Injects the CSP meta tag only into the built dist/index.html.
function cspMeta(): Plugin {
	return {
		name: "chronos-csp-meta",
		apply: "build",
		transformIndexHtml() {
			return [
				{
					tag: "meta",
					attrs: {
						"http-equiv": "Content-Security-Policy",
						content: DESKTOP_CSP,
					},
					injectTo: "head-prepend",
				},
			];
		},
	};
}

// https://vite.dev/config/
export default defineConfig({
	// Shared app assets: only web-facing files (favicon/window icons) go into dist;
	// bundle icons for Tauri live in assets/icons (исходник) и src-tauri/icons (бандл).
	publicDir: "assets/public",
	plugins: [copyDatabaseMigrations(), cspMeta(), react(), tailwindcss()],
	// Supabase credentials are read from .env (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY)
	// via Vite's built-in import.meta.env support — no explicit define needed.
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
	// Tauri expects a fixed port and clear error output
	clearScreen: false,
	server: {
		port: 3000,
		strictPort: false,
		host: true,
		// Allow the app to be served through v0's proxied preview host.
		// Without this, Vite 6+ rejects external hosts with
		// "Blocked request. This host is not allowed." even though
		// localhost works fine.
		allowedHosts: true,
		watch: {
			// Rust-артефакты Tauri блокируются на Windows во время линковки —
			// fs.watch на них умирает с EBUSY и роняет dev-сервер.
			ignored: ["**/apps/desktop/src-tauri/target/**"],
		},
	},
	build: {
		target: "esnext",
		outDir: "dist",
		rollupOptions: {
			output: {
				// Split large, stable vendor libraries into their own long-term-cached
				// chunks so the main bundle stays small and app updates don't bust them.
				manualChunks: {
					react: ["react", "react-dom", "react-router-dom"],
					motion: ["motion"],
					// dnd-kit нужен и сайдбару (реордер досок), и канбану — отдельный
					// long-term-cached чанк, чтобы апдейты приложения его не инвалидировали.
					dnd: ["@dnd-kit/core", "@dnd-kit/sortable", "@dnd-kit/utilities"],
				},
				// markdown и supabase в manualChunks НЕ выделяются: object-form на
				// пакет из динамического графа делала чанк статической зависимостью
				// входной точки (modulepreload в index.html). Так react-markdown
				// (~156KB) и supabase-js (~225KB) грузились на старте даже в
				// офлайн/локальном режиме. Без ключей оба живут в динамических
				// чанках и подгружаются по требованию (диалог задачи / сессия).
			},
		},
	},
});
