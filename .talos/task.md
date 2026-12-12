---
id: 9e28c199-a050-4cd1-b50d-546835392527
board: chronosmanager-todo
title: '[feat] Quick Capture Win+Alt+N: глобальный хоткей и окно быстрого захвата'
status: done
type: feat
priority: medium
---

# [feat] Quick Capture Win+Alt+N: глобальный хоткей и окно быстрого захвата

## 🎯 Цель
Цель: глобальный хоткей Win+Alt+N открывает окно быстрого захвата задачи (Tauri global-shortcut + второе окно + трей-пункт). Файлы: apps/desktop/src-tauri (Cargo.toml, lib.rs, tray.rs, tauri.conf.json, capabilities), apps/desktop/src (main.tsx, quick-capture.tsx, quick-capture-target.ts), локали, тесты. DoD: cargo clippy + typecheck + pnpm test зелёные.

## ✅ Чеклист (DoD)
- [x] Rust: tauri-plugin-global-shortcut + окно quick-capture + пункт трея
- [x] Frontend: компонент захвата и ветка окна в main.tsx
- [x] Тесты таргета, локали, docs; гейты зелёные
