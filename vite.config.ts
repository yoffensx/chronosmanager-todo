import { defineConfig, type Plugin } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import path from "node:path"
import fs from "node:fs"
import electron from "vite-plugin-electron"

// Packaged Electron читает миграции из dist/database (в dev — напрямую из
// src-tauri/database/migrations), поэтому SQL копируется в dist на билде.
function copyDatabaseMigrations(): Plugin {
  return {
    name: "chronos-copy-database-migrations",
    closeBundle() {
      const src = path.resolve(__dirname, "src-tauri/database/migrations")
      const out = path.resolve(__dirname, "dist/database")
      fs.mkdirSync(out, { recursive: true })
      for (const file of fs.readdirSync(src)) {
        if (file.endsWith(".sql")) fs.copyFileSync(path.join(src, file), path.join(out, file))
      }
    },
  }
}

// Прод-CSP для десктоп-сборок (Electron грузит file://, Tauri — свой протокол;
// dev-сервер не трогаем: vite-пreamble/HMR требуют inline-скриптов). Значение
// синхронно app.security.csp в src-tauri/tauri.conf.json — меняй оба места.
const DESKTOP_CSP = [
  "default-src 'self'",
  "script-src 'self' https://accounts.google.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.googleapis.com https://accounts.google.com",
  "frame-src https://accounts.google.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ")

// Injects the CSP meta tag only into the built dist/index.html.
function cspMeta(): Plugin {
  return {
    name: "chronos-csp-meta",
    apply: "build",
    transformIndexHtml() {
      return [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: DESKTOP_CSP },
          injectTo: "head-prepend",
        },
      ]
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // Shared app assets: only web-facing files (favicon/window icons) go into dist;
  // bundle icons for Tauri/Electron live in assets/icons.
  publicDir: "assets/public",
  plugins: [
    copyDatabaseMigrations(),
    cspMeta(),
    react(),
    tailwindcss(),
    electron([
      {
        entry: "electron/main.ts",
        vite: {
          build: {
            outDir: "dist-electron",
            rollupOptions: {
              external: ["better-sqlite3"],
            },
          },
        },
      },
      {
        entry: "electron/preload.ts",
        vite: {
          build: {
            outDir: "dist-electron",
            lib: {
              entry: "electron/preload.ts",
              formats: ["cjs"],
              fileName: () => "preload.js",
            },
            rollupOptions: {
              output: {
                format: "cjs",
                entryFileNames: "[name].js",
              },
            },
          },
        },
      },
    ]),
  ],
  // Supabase credentials are read from .env (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY)
  // via Vite's built-in import.meta.env support — no explicit define needed.
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./gui"),
    },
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
          markdown: ["react-markdown"],
          supabase: ["@supabase/supabase-js"],
        },
      },
    },
  },
})
