---
id: 618a6d41-ba90-4fcc-b775-3f6c1f171623
board: chronosmanager-todo
title: '[feat] OAuth-токен в Credential Manager (Tauri secure-store)'
status: done
type: feat
priority: medium
---

# [feat] OAuth-токен в Credential Manager (Tauri secure-store)

## 🎯 Цель
Цель: Google OAuth-токен в Windows Credential Manager (keyring/DPAPI) вместо plaintext localStorage на Tauri; legacy-токен удаляется после миграции. Файлы: apps/desktop/src-tauri (Cargo.toml, commands/mod.rs, lib.rs), packages/store/src/lib/secure-store.ts, тесты. DoD: cargo clippy + typecheck + pnpm test зелёные.

## ✅ Чеклист (DoD)
- [x] Rust: keyring-команды secure_set/get/remove + регистрация
- [x] TS: Tauri-ветка secure-store + удаление legacy localStorage
- [x] Тесты token-storage + гейты + docs
