---
id: a7e1bb3d-028f-4ad3-b268-5f43fc4a875a
board: chronosmanager-todo
title: '[chore] Удалить легаси Electron-мигратор и Electron-ветки рантаймов'
status: done
type: feat
priority: medium
---

# [chore] Удалить легаси Electron-мигратор и Electron-ветки рантаймов

## 🎯 Цель
Цель: убрать легаси Electron-контрактный раннер и Electron-ветки из рантаймов (Tauri — единственный десктопный рантайм по ADR-0001): apps/desktop/electron, electron-sql адаптер, electronAPI-ветки, schema-contract паритет Rust+Python. Файлы: apps/desktop, packages/storage, packages/store, packages/ui, tests. DoD: typecheck+pnpm test+clippy зелёные.

## ✅ Чеклист (DoD)
- [x] Удалить apps/desktop/electron и electron-sql адаптер, electronAPI-ветки
- [x] Обновить schema-contract паритет (Rust+Python) и token-storage тест
- [x] Доки/ROADMAP/AGENTS актуализировать; гейты зелёные
