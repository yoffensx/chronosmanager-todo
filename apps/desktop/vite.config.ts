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
			const src = path.resolve(
				__dirname,
				"../../packages/db-schema/migrations",
			);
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
	"connect-src 'self' ipc: http://ipc.localhost tauri: http://tauri.localhost https://*.supabase.co wss://*.supabase.co https://*.googleapis.com https://accounts.google.com",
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
	publicDir: "../../assets/public",
	plugins: [copyDatabaseMigrations(), cspMeta(), react(), tailwindcss()],
	// Supabase credentials are read from .env (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY)
	// via Vite's built-in import.meta.env support — no explicit define needed.
	resolve: {
		// Порядок важен: специфичные префиксы до общего "@" (монорепо, ADR-0008).
		// Все find — строки: строковая семантика (=== или startsWith(find + "/"))
		// даёт консистентную сортировку алиасов в Vite; регэкспы — нет.
		alias: [
			// Порядок важен: специфичные префиксы до общих (монорепо, ADR-0008/0012).
			// Все find — строки (консистентная сортировка алиасов в Vite).
			{
				find: "@chronos/core",
				replacement: path.resolve(__dirname, "../../packages/core/src"),
			},
			{
				find: "@chronos/i18n",
				replacement: path.resolve(__dirname, "../../packages/i18n/src/i18n.ts"),
			},
			{
				find: "@chronos/ui",
				replacement: path.resolve(__dirname, "../../packages/ui/src"),
			},
			{
				find: "@chronos/store/src",
				replacement: path.resolve(__dirname, "../../packages/store/src"),
			},
			{
				find: "@chronos/store",
				replacement: path.resolve(__dirname, "../../packages/store/src"),
			},
			{
				find: "@chronos/storage/src",
				replacement: path.resolve(__dirname, "../../packages/storage/src"),
			},
			{
				find: "@chronos/storage",
				replacement: path.resolve(__dirname, "../../packages/storage/src"),
			},
			{
				find: "@chronos/features",
				replacement: path.resolve(__dirname, "../../packages/features"),
			},
		],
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
